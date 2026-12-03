"""Bounded, read-only APKG inspection. Never run imported templates or extract paths."""
from __future__ import annotations
import hashlib, json, os, re, sqlite3, stat, subprocess, sys, time, zipfile
from pathlib import Path

MIB=1024*1024
ARCHIVE_LIMIT=64*MIB
TOTAL_LIMIT=512*MIB
MEMBER_LIMIT=64*MIB
MAX_FILES=10000
MAX_NOTES=20000
class InvalidPackage(Exception):
    pass
def fail(code='INVALID_ANKI_PACKAGE'):
    raise InvalidPackage(code)
def safe_name(name):
    if not isinstance(name,str) or not name or len(name)>255 or name in ('.','..') or any(c in name for c in '/\\:') or any(ord(c)<32 for c in name):fail('UNSAFE_ARCHIVE_PATH')
    return name
def strict_object(pairs):
    out={}
    for key,value in pairs:
        if key in out:fail('DUPLICATE_ARCHIVE_ENTRY')
        out[key]=value
    return out
def read_member(package,name,limit):
    info=package.getinfo(name)
    if info.file_size>limit:fail('ARCHIVE_LIMIT')
    with package.open(info) as stream:
        data=stream.read(limit+1)
    if len(data)>limit:fail('ARCHIVE_LIMIT')
    return data
def expand(data,limit,work):
    if not data.startswith(b'\x28\xb5\x2f\xfd'):return data
    path=work/'compressed.tmp';path.write_bytes(data)
    try:
        with subprocess.Popen(['zstd','-d','-q','-c','-M128MB',str(path)],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL) as child:
            chunks=[];size=0
            try:
                while True:
                    chunk=child.stdout.read(min(MIB,limit+1-size))
                    if not chunk:break
                    size+=len(chunk)
                    if size>limit:fail('ARCHIVE_LIMIT')
                    chunks.append(chunk)
                if child.wait(timeout=5)!=0:fail()
                return b''.join(chunks)
            except BaseException:
                child.kill();child.wait();raise
    except FileNotFoundError:fail('IMPORT_DEPENDENCY_UNAVAILABLE')
    finally:path.unlink(missing_ok=True)
def varint(data,offset):
    value=0
    for shift in range(0,70,7):
        if offset>=len(data):fail()
        byte=data[offset];offset+=1;value|=(byte&127)<<shift
        if not byte&128:return value,offset
    fail()
def protobuf(data):
    offset=0;count=0
    while offset<len(data):
        count+=1
        if count>100000:fail('ARCHIVE_LIMIT')
        tag,offset=varint(data,offset);number,wire=tag>>3,tag&7
        if not number:fail()
        if wire==0:value,offset=varint(data,offset)
        else:
            if wire==2:length,offset=varint(data,offset)
            elif wire==1:length=8
            elif wire==5:length=4
            else:fail()
            if length>len(data)-offset:fail()
            value=data[offset:offset+length];offset+=length
        yield number,wire,value
def media_entries(raw,work):
    modern=raw.startswith(b'\x28\xb5\x2f\xfd');raw=expand(raw,4*MIB,work)
    if not modern:
        mapping=json.loads(raw,object_pairs_hook=strict_object)
        if not isinstance(mapping,dict):fail()
        entries=[]
        for key,name in mapping.items():
            if not re.fullmatch(r'0|[1-9]\d{0,6}',key):fail()
            entries.append({'member':key,'name':safe_name(name),'size':None,'sha1':None})
        return entries
    entries=[]
    for number,wire,value in protobuf(raw):
        if number!=1 or wire!=2:continue
        entry={'member':str(len(entries)),'name':None,'size':None,'sha1':None}
        for number,wire,value in protobuf(value):
            if number==1 and wire==2:entry['name']=safe_name(value.decode('utf-8'))
            elif number==2 and wire==0:entry['size']=value
            elif number==3 and wire==2:entry['sha1']=value
            elif number==255 and wire==0:entry['member']=str(value)
        if not entry['name']:fail()
        entries.append(entry)
    return entries
def mime(data):
    if data.startswith(b'\x89PNG\r\n\x1a\n'):return 'image/png'
    if data.startswith(b'\xff\xd8\xff'):return 'image/jpeg'
    if data[:4]==b'RIFF' and data[8:12]==b'WEBP':return 'image/webp'
    if data[:6] in (b'GIF87a',b'GIF89a'):return 'image/gif'
    if data.startswith(b'OggS'):return 'audio/ogg'
    if data.startswith(b'fLaC'):return 'audio/flac'
    if data[:4]==b'RIFF' and data[8:12]==b'WAVE':return 'audio/wav'
    if data.startswith(b'ID3') or len(data)>1 and data[0]==255 and data[1]&224==224:return 'audio/mpeg'
    return None
ENGLISH={'Word':'word','Transcription':'transcription','MeaningEN':'meaning_en','MeaningRU':'meaning_ru','Sentence':'sentence','Audio':'audio','Image':'image','Source':'source','Extra':'extra','Synonyms':'synonyms','AudioInfo':'audio_meta','HintEN':'HintEN'}
JAPANESE=['Expression','ExpressionReading','ExpressionFurigana','ExpressionAudio','MainDefinition','Sentence','SentenceFurigana','SentenceTranslation','SentenceAudio','Picture','Notes','PitchAccent','PitchAccentNotes','Frequency','KanjiDetails','RelatedWords']
KAISHI={'Word':'Expression','Word Reading':'ExpressionReading','Word Furigana':'ExpressionFurigana','Word Audio':'ExpressionAudio','Word Meaning':'MainDefinition','Sentence':'Sentence','Sentence Meaning':'SentenceTranslation','Sentence Furigana':'SentenceFurigana','Sentence Audio':'SentenceAudio','Picture':'Picture','Notes':'Notes','Pitch Accent':'PitchAccent','Pitch Accent Notes':'PitchAccentNotes','Frequency':'Frequency'}
def convert(fields):
    names=set(fields)
    if {'Word','MeaningEN','MeaningRU','Sentence'}<=names:return 'english_context',{target:fields.get(source,'') for source,target in ENGLISH.items()}
    if {'Expression','ExpressionReading','MainDefinition'}<=names:return 'japanese_kiku',{name:fields.get(name,'') for name in JAPANESE}
    if {'Word','Word Reading','Word Meaning','Word Furigana'}<=names:return 'japanese_kiku',{target:fields.get(source,'') for source,target in KAISHI.items()}
    if {'Kana','Romaji'}<=names:return 'japanese_kana',{'word':fields['Kana'],'transcription':fields['Romaji'],'meaning_ru':fields.get('Meaning',''),'ScriptTitle':fields.get('ScriptTitle',''),'Category':fields.get('Category',''),'Question':fields.get('Question','Read the character')}
    if {'Word','Transcription','ScriptTitle','Question'}<=names:return 'japanese_kana',{'word':fields['Word'],'transcription':fields['Transcription'],**{key:fields.get(key,'') for key in ['ScriptTitle','Category','Question','AudioLabel','VoiceLabel']}}
    fail('UNSUPPORTED_NOTE_TYPE')
def collection_payload(path):
    connection=sqlite3.connect(path.as_uri()+'?mode=ro&immutable=1',uri=True)
    try:
        connection.execute('PRAGMA query_only=ON');connection.execute('PRAGMA trusted_schema=OFF')
        connection.setlimit(sqlite3.SQLITE_LIMIT_LENGTH,2*MIB);connection.setlimit(sqlite3.SQLITE_LIMIT_COLUMN,128)
        deadline=time.monotonic()+25;connection.set_progress_handler(lambda:int(time.monotonic()>deadline),1000)
        tables={row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if 'notes' not in tables:fail('UNSUPPORTED_ANKI_SCHEMA')
        models={}
        if {'notetypes','fields'}<=tables:
            for model,name in connection.execute('SELECT id,name FROM notetypes LIMIT 257'):
                fields=[row[0] for row in connection.execute('SELECT name FROM fields WHERE ntid=? ORDER BY ord',(model,))];models[str(model)]=fields
        elif 'col' in tables:
            row=connection.execute('SELECT models FROM col LIMIT 1').fetchone()
            if not row:fail()
            for model,value in json.loads(row[0],object_pairs_hook=strict_object).items():models[str(model)]=[f['name'] for f in sorted(value['flds'],key=lambda f:f['ord'])]
        else:fail('UNSUPPORTED_ANKI_SCHEMA')
        if len(models)>256:fail('ARCHIVE_LIMIT')
        for fields in models.values():
            if not fields or len(fields)>64 or len(set(fields))!=len(fields) or any(not isinstance(v,str) or len(v)>128 for v in fields):fail()
        notes=[];seen=set();total=0
        for original_id,guid,model,raw in connection.execute('SELECT id,guid,mid,flds FROM notes ORDER BY id LIMIT ?',(MAX_NOTES+1,)):
            if len(notes)>=MAX_NOTES:fail('ARCHIVE_LIMIT')
            if not isinstance(guid,str) or not guid or len(guid)>256 or '\0' in guid or guid in seen:fail('DUPLICATE_NOTE_GUID')
            seen.add(guid)
            if not isinstance(raw,str) or str(model) not in models:fail()
            values=raw.split('\x1f');names=models[str(model)]
            if len(values)!=len(names) or any(len(value)>16384 for value in values):fail('NOTE_FIELD_LIMIT')
            total+=len(raw.encode('utf-8'))
            if total>64*MIB:fail('ARCHIVE_LIMIT')
            original=dict(zip(names,values));kind,fields=convert(original)
            if not (fields.get('word') or fields.get('Expression') or '').strip():fail('INVALID_NOTE')
            notes.append({'source_guid':guid,'note_type':kind,'fields':fields,'original_fields':original,'original_id':str(original_id)})
        if not notes:fail('EMPTY_ANKI_PACKAGE')
        return notes
    finally:connection.close()
def extract(archive,work):
    if archive.stat().st_size>ARCHIVE_LIMIT:fail('ARCHIVE_LIMIT')
    work.mkdir(mode=0o700,parents=True,exist_ok=True);media=work/'media';media.mkdir(mode=0o700,exist_ok=True)
    total=0
    with zipfile.ZipFile(archive) as package:
        infos=package.infolist();seen=set()
        if len(infos)>MAX_FILES+8:fail('ARCHIVE_LIMIT')
        for info in infos:
            safe_name(info.filename)
            if info.filename in seen:fail('DUPLICATE_ARCHIVE_ENTRY')
            seen.add(info.filename)
            mode=(info.external_attr>>16)&0xffff
            if stat.S_ISLNK(mode) or info.is_dir() or info.flag_bits&1:fail('UNSAFE_ARCHIVE_PATH')
            if info.file_size>MEMBER_LIMIT or info.file_size>max(1,info.compress_size)*200:fail('ARCHIVE_LIMIT')
            if info.filename not in ['collection.anki2','collection.anki21','collection.anki21b','media','meta'] and not re.fullmatch(r'0|[1-9]\d{0,6}',info.filename):fail('UNSAFE_ARCHIVE_PATH')
        if sum(info.file_size for info in infos)>TOTAL_LIMIT:fail('ARCHIVE_LIMIT')
        collection=next((name for name in ['collection.anki21b','collection.anki21','collection.anki2'] if name in seen),None)
        if not collection or 'media' not in seen:fail('UNSUPPORTED_ANKI_SCHEMA')
        database=expand(read_member(package,collection,MEMBER_LIMIT),MEMBER_LIMIT,work);total+=len(database)
        if not database.startswith(b'SQLite format 3\0'):fail('UNSUPPORTED_ANKI_SCHEMA')
        database_path=work/'collection.sqlite';database_path.write_bytes(database);del database
        notes=collection_payload(database_path)
        entries=media_entries(read_member(package,'media',4*MIB),work);names=set();assets=[];skipped=0
        if len(entries)>MAX_FILES:fail('ARCHIVE_LIMIT')
        for index,entry in enumerate(entries):
            if entry['name'].casefold() in names:fail('DUPLICATE_ARCHIVE_ENTRY')
            names.add(entry['name'].casefold())
            if entry['size'] is not None and entry['size']>32*MIB:fail('ARCHIVE_LIMIT')
            data=expand(read_member(package,entry['member'],32*MIB),32*MIB,work);total+=len(data)
            if total>TOTAL_LIMIT:fail('ARCHIVE_LIMIT')
            if entry['size'] and len(data)!=entry['size']:fail()
            if entry['sha1'] and hashlib.sha1(data).digest()!=entry['sha1']:fail()
            content_type=mime(data)
            if not content_type:skipped+=1;continue
            if content_type.startswith('image/') and len(data)>8*MIB:fail('ARCHIVE_LIMIT')
            destination=media/f'{index}.bin';destination.write_bytes(data)
            assets.append({'name':entry['name'],'file':f'media/{index}.bin','mime_type':content_type,'byte_size':len(data),'sha256':hashlib.sha256(data).hexdigest()})
    payload={'notes':notes,'media':assets,'skipped_media':skipped,'scheduling':'fresh','source_format':'anki'}
    encoded=json.dumps(payload,ensure_ascii=False).encode('utf-8')
    if len(encoded)>96*MIB:fail('ARCHIVE_LIMIT')
    (work/'payload.json').write_bytes(encoded)
    return {'notes':len(notes),'media':len(assets),'skipped_media':skipped}
def main():
    try:
        if len(sys.argv)!=3:fail()
        try:
            import resource
            resource.setrlimit(resource.RLIMIT_AS,(1024*MIB,1024*MIB));resource.setrlimit(resource.RLIMIT_CPU,(30,30));resource.setrlimit(resource.RLIMIT_FSIZE,(TOTAL_LIMIT,TOTAL_LIMIT))
        except ImportError:pass
        result=extract(Path(sys.argv[1]).resolve(),Path(sys.argv[2]).resolve());print(json.dumps(result))
    except InvalidPackage as error:print(json.dumps({'error':str(error)}),file=sys.stderr);sys.exit(2)
    except Exception:print(json.dumps({'error':'INVALID_ANKI_PACKAGE'}),file=sys.stderr);sys.exit(2)
if __name__=='__main__':main()
