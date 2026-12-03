package io.memoryloop.documents;

import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import org.json.JSONObject;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** Stream one consistent read transaction. Even a large collection does not
 * require a second whole-collection JSON object in the application's heap. */
public final class PersonalSnapshot {
    private static void text(OutputStream out, String value) throws Exception { out.write(value.getBytes(StandardCharsets.UTF_8)); }
    public static ParcelFileDescriptor open(File file, CancellationSignal signal) throws FileNotFoundException {
        try {
            final ParcelFileDescriptor[] pipe = ParcelFileDescriptor.createReliablePipe();
            new Thread(() -> {
                try (SQLiteDatabase db = SQLiteDatabase.openDatabase(file.getPath(), null, SQLiteDatabase.OPEN_READONLY);
                     OutputStream out = new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])) {
                    db.execSQL("BEGIN");
                    try {
                        text(out, "{\"format\":\"memory-loop-personal\",\"version\":2");
                        for (String table : new String[]{"metadata", "decks", "notes", "cards", "events", "media", "receipts"}) {
                            text(out, ",\"" + table + "\":["); boolean first = true;
                            try (Cursor rows = db.rawQuery("SELECT * FROM " + table, null)) {
                                while (rows.moveToNext()) {
                                    if (signal != null) signal.throwIfCanceled();
                                    JSONObject item = new JSONObject();
                                    for (int i = 0; i < rows.getColumnCount(); i++) {
                                        Object value = rows.isNull(i) ? JSONObject.NULL : rows.getType(i) == Cursor.FIELD_TYPE_INTEGER ? rows.getLong(i) : rows.getType(i) == Cursor.FIELD_TYPE_FLOAT ? rows.getDouble(i) : rows.getString(i);
                                        item.put(rows.getColumnName(i), value);
                                    }
                                    if (!first) text(out, ","); first = false; text(out, item.toString());
                                }
                            }
                            text(out, "]");
                        }
                        text(out, "}");
                    } finally { db.execSQL("ROLLBACK"); }
                } catch (Exception e) { try { pipe[1].closeWithError("Could not read Personal snapshot"); } catch (Exception ignored) { } }
            }, "memory-loop-personal-snapshot").start();
            return pipe[0];
        } catch (Exception e) { throw new FileNotFoundException("Could not open Personal snapshot"); }
    }
}
