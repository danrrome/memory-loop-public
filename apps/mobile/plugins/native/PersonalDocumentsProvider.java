package io.memoryloop.documents;

import android.database.Cursor;
import android.database.MatrixCursor;
import android.database.sqlite.SQLiteDatabase;
import android.net.Uri;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract;
import android.provider.DocumentsProvider;
import java.io.File;
import java.io.FileNotFoundException;

/** A read-only Files view of the Personal collection. Android grants access
 * to selected documents, not the application's private files or credentials.
 * The database itself is never exposed: collection.json is a consistent read
 * transaction, so copying it cannot miss SQLite's still-uncheckpointed WAL. */
public final class PersonalDocumentsProvider extends DocumentsProvider {
    private static final String[] DOC = {"document_id", "display_name", "mime_type", "flags", "size", "last_modified"};
    private File directory() { return new File(getContext().getFilesDir(), "MemoryLoop"); }
    private SQLiteDatabase database() { return SQLiteDatabase.openDatabase(new File(directory(), "personal.sqlite").getPath(), null, SQLiteDatabase.OPEN_READONLY); }
    private Uri externalMedia(SQLiteDatabase db, String key) {
        try (Cursor media = db.rawQuery("SELECT file_name FROM media WHERE id=?", new String[]{key});
             Cursor folder = db.rawQuery("SELECT value FROM _library_private WHERE key='tree_uri'", null)) {
            if (!media.moveToFirst() || media.isNull(0) || !folder.moveToFirst()) return null;
            String name = media.getString(0); if (!name.equals(key + ".bin")) return null;
            Uri tree = Uri.parse(folder.getString(0));
            if (!"com.android.externalstorage.documents".equals(tree.getAuthority())) return null;
            return DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree) + "/media/" + name);
        } catch (android.database.sqlite.SQLiteException ignored) { return null; }
    }
    @Override public boolean onCreate() { return true; }
    @Override public Cursor queryRoots(String[] projection) {
        MatrixCursor c = new MatrixCursor(projection == null ? new String[]{"root_id", "document_id", "title", "flags", "mime_types", "icon"} : projection);
        addRow(c, new String[]{"root_id", "document_id", "title", "flags", "mime_types", "icon"}, new Object[]{"personal", "root", "Memory Loop Personal", DocumentsContract.Root.FLAG_LOCAL_ONLY, "application/json\nimage/*\naudio/*", getContext().getApplicationInfo().icon});
        return c;
    }
    private void document(MatrixCursor c, String id, String name, String mime, long size) {
        addRow(c, DOC, new Object[]{id, name, mime, 0, size < 0 ? null : size, null});
    }
    private long mediaSize(Cursor row, String key) {
        int column = row.getColumnIndex("byte_size");
        return column >= 0 && !row.isNull(column) ? row.getLong(column) : new File(new File(directory(), "media"), key).length();
    }
    private void addRow(MatrixCursor c, String[] names, Object[] values) {
        // Files clients request different column projections. Fill only the
        // requested columns rather than assuming Android always asks for all.
        MatrixCursor.RowBuilder row = c.newRow();
        for (int i = 0; i < names.length; i++) if (c.getColumnIndex(names[i]) >= 0) row.add(names[i], values[i]);
    }
    @Override public Cursor queryDocument(String id, String[] projection) throws FileNotFoundException {
        MatrixCursor c = new MatrixCursor(projection == null ? DOC : projection);
        if (id.equals("root")) document(c, id, "Memory Loop Personal", DocumentsContract.Document.MIME_TYPE_DIR, 0);
        else if (id.equals("collection")) document(c, id, "collection.json", "application/json", -1);
        else if (id.equals("media")) document(c, id, "media", DocumentsContract.Document.MIME_TYPE_DIR, 0);
        else {
            String key = mediaKey(id);
            try (SQLiteDatabase db = database(); Cursor row = db.rawQuery("SELECT * FROM media WHERE id=?", new String[]{key})) {
                if (!row.moveToFirst()) throw new FileNotFoundException();
                document(c, id, key, row.getString(row.getColumnIndexOrThrow("mime")), mediaSize(row, key));
            }
        }
        return c;
    }
    @Override public Cursor queryChildDocuments(String parent, String[] projection, String sort) throws FileNotFoundException {
        MatrixCursor c = new MatrixCursor(projection == null ? DOC : projection);
        if (parent.equals("root")) {
            if (new File(directory(), "personal.sqlite").isFile()) {
                document(c, "collection", "collection.json", "application/json", -1);
                document(c, "media", "media", DocumentsContract.Document.MIME_TYPE_DIR, 0);
            }
        } else if (parent.equals("media")) {
            try (SQLiteDatabase db = database(); Cursor rows = db.rawQuery("SELECT * FROM media ORDER BY id", null)) {
                while (rows.moveToNext()) {
                    String key = rows.getString(0);
                    document(c, "media/" + key, key, rows.getString(rows.getColumnIndexOrThrow("mime")), mediaSize(rows, key));
                }
            }
        } else throw new FileNotFoundException();
        return c;
    }
    private String mediaKey(String id) throws FileNotFoundException {
        if (!id.matches("media/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")) throw new FileNotFoundException();
        return id.substring(6);
    }
    @Override public String getDocumentType(String id) throws FileNotFoundException {
        try (Cursor c = queryDocument(id, null)) { c.moveToFirst(); return c.getString(c.getColumnIndexOrThrow("mime_type")); }
    }
    @Override public boolean isChildDocument(String parent, String child) {
        return parent.equals("root") && (child.equals("collection") || child.equals("media") || child.startsWith("media/")) || parent.equals("media") && child.startsWith("media/");
    }
    @Override public ParcelFileDescriptor openDocument(String id, String mode, CancellationSignal signal) throws FileNotFoundException {
        if (!mode.equals("r")) throw new FileNotFoundException("Read only");
        if (!id.equals("collection")) {
            String key = mediaKey(id);
            try (Cursor ignored = queryDocument(id, null); SQLiteDatabase db = database()) {
                Uri external = externalMedia(db, key);
                if (external != null) {
                    ParcelFileDescriptor descriptor = getContext().getContentResolver().openFileDescriptor(external, "r", signal);
                    if (descriptor == null) throw new FileNotFoundException();
                    return descriptor;
                }
                return ParcelFileDescriptor.open(new File(new File(directory(), "media"), key), ParcelFileDescriptor.MODE_READ_ONLY);
            }
        }
        return PersonalSnapshot.open(new File(directory(), "personal.sqlite"), signal);
    }
}
