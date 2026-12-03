"""Synthetic APKGs only: no personal decks or copyrighted media."""
import io,json,sqlite3,subprocess,sys,tempfile,zipfile,stat
from pathlib import Path
mode=sys.argv[1];destination=Path(sys.argv[2])
with tempfile.TemporaryDirectory() as temporary:
    collection=Path(temporary)/'collection.sqlite';db=sqlite3.connect(collection)
    names=['Word','MeaningEN','MeaningRU','Sentence','Audio','Image','Source','Extra','Synonyms','Transcription','HintEN']
    db.execute('CREATE TABLE notes(id INTEGER, guid TEXT, mid INTEGER, flds TEXT)')
    if mode=='modern':
        db.execute('CREATE TABLE notetypes(id INTEGER,name TEXT,config BLOB)');db.execute("INSERT INTO notetypes VALUES(1,'Context Card',x'')");db.execute('CREATE TABLE fields(ntid INTEGER,ord INTEGER,name TEXT)');db.executemany('INSERT INTO fields VALUES(1,?,?)',enumerate(names))
    else:
        db.execute('CREATE TABLE col(models TEXT)');db.execute('INSERT INTO col VALUES(?)',(json.dumps({'1':{'name':'Context Card','flds':[{'ord':i,'name':name}for i,name in enumerate(names)]}}),))
    values=['appeal','A request','просьба','An appeal for help.','[sound:word.wav]','<img src="picture.png">','Synthetic source','Usage','request','/əˈpiːl/','A serious request']
    db.execute('INSERT INTO notes VALUES(1,?,?,?)',('synthetic-anki-guid',1,'\x1f'.join(values)));db.commit();db.close()
    # Valid1x1 PNG and small PCM WAV, all generated locally.
    import base64,struct
    png=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6phsAAAAASUVORK5CYII=')
    pcm=b'\0\0'*80;wav=b'RIFF'+struct.pack('<I',36+len(pcm))+b'WAVEfmt '+struct.pack('<IHHIIHH',16,1,1,8000,16000,2,16)+b'data'+struct.pack('<I',len(pcm))+pcm
    with zipfile.ZipFile(destination,'w',zipfile.ZIP_DEFLATED) as package:
        raw=collection.read_bytes()
        if mode=='modern':
            raw=subprocess.run(['zstd','-q','-c'],input=raw,capture_output=True,check=True).stdout;package.writestr('collection.anki21b',raw)
        else:package.writestr('collection.anki2',raw)
        mapping={'0':'picture.png','1':'word.wav'}
        if mode=='traversal':mapping['0']='../escape.png'
        if mode=='modern':
            import hashlib
            def vi(n):
                out=bytearray()
                while n>127:out.append((n&127)|128);n>>=7
                out.append(n);return bytes(out)
            def part(tag,value):return vi(tag<<3|2)+vi(len(value))+value
            def zstd(value):return subprocess.run(['zstd','-q','-c'],input=value,capture_output=True,check=True).stdout
            manifest=b''
            for name,data in [('picture.png',png),('word.wav',wav)]:
                entry=part(1,name.encode())+vi(2<<3)+vi(len(data))+part(3,hashlib.sha1(data).digest())
                manifest+=part(1,entry)
            package.writestr('meta',b'\x08\x03');package.writestr('media',zstd(manifest));package.writestr('0',zstd(png));package.writestr('1',zstd(wav))
        else:package.writestr('media',json.dumps(mapping));package.writestr('0',png);package.writestr('1',wav)
        if mode=='symlink':
            info=zipfile.ZipInfo('2');info.create_system=3;info.external_attr=(stat.S_IFLNK|0o777)<<16;package.writestr(info,'/etc/passwd')
        if mode=='bomb':package.writestr('2',b'A'*1024*1024)
        if mode=='duplicate':package.writestr('0',b'other')
