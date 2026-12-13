package io.memoryloop.documents;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.net.Uri;
import android.os.Binder;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import org.json.JSONObject;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** Read-only operator inspection for the explicitly authorized one-time
 * transfer. DUMP is a signature permission and the UID check additionally
 * limits access to ADB shell/root/the app. No database write or import API is
 * exported, and provider keys are never read from secure preferences. */
public final class PersonalTransferProvider extends ContentProvider {
    @Override public boolean onCreate() { return true; }
    private void operator() {
        int uid = Binder.getCallingUid();
        if (uid != 2000 && uid != 0 && uid != Process.myUid()) throw new SecurityException("ADB operator required");
    }
    private File database() { return new File(getContext().getFilesDir(), "MemoryLoop/personal.sqlite"); }
    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        operator();
        if (!"r".equals(mode)) throw new FileNotFoundException("Read only");
        if ("/collection".equals(uri.getPath())) return PersonalSnapshot.open(database(), null);
        if (!"/status".equals(uri.getPath())) throw new FileNotFoundException();
        try {
            final ParcelFileDescriptor[] pipe = ParcelFileDescriptor.createReliablePipe();
            new Thread(() -> {
                try (OutputStream out = new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])) {
                    JSONObject status = new JSONObject(); status.put("format", "memory-loop-personal-transfer-status"); status.put("version", 1);
                    status.put("package", getContext().getPackageName()); status.put("database_exists", database().isFile());
                    // Read-only, bounded counters help diagnose cold file I/O.
                    // They never include collection contents or credentials.
                    status.put("storage_diagnostics", PersonalStorageModule.diagnostics());
                    if (database().isFile()) try (SQLiteDatabase db = SQLiteDatabase.openDatabase(database().getPath(), null, SQLiteDatabase.OPEN_READONLY)) {
                        db.execSQL("BEGIN");
                        try {
                            for (String table : new String[]{"decks", "notes", "cards", "events", "media"}) {
                                try (Cursor rows = db.rawQuery("SELECT count(*) FROM " + table, null)) { rows.moveToFirst(); status.put(table, rows.getLong(0)); }
                            }
                            try (Cursor rows = db.rawQuery("SELECT key,value FROM _library_private WHERE key IN ('state','tree_uri')", null)) {
                                while (rows.moveToNext()) status.put(rows.getString(0), rows.getString(1));
                            } catch (android.database.sqlite.SQLiteException ignored) { }
                        } finally { db.execSQL("ROLLBACK"); }
                    }
                    out.write(status.toString().getBytes(StandardCharsets.UTF_8));
                } catch (Exception e) { try { pipe[1].closeWithError("Could not inspect Personal status"); } catch (Exception ignored) { } }
            }, "memory-loop-transfer-status").start();
            return pipe[0];
        } catch (Exception e) { throw new FileNotFoundException("Could not inspect Personal status"); }
    }
    @Override public String getType(Uri uri) { operator(); return "application/json"; }
    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String sort) { operator(); throw new UnsupportedOperationException("Use read-only document stream"); }
    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException("Read only"); }
    @Override public int delete(Uri uri, String selection, String[] args) { throw new UnsupportedOperationException("Read only"); }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] args) { throw new UnsupportedOperationException("Read only"); }
}
