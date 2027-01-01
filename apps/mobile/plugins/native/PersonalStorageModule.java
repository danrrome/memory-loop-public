package io.memoryloop.documents;

import android.net.Uri;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import java.io.ByteArrayOutputStream;
import android.database.Cursor;
import android.os.SystemClock;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.bridge.WritableArray;
import org.json.JSONObject;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.nio.channels.FileLock;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.LinkedHashMap;
import java.util.Map;

/** Small native storage primitive. Android's folder picker grants the content
 * URI; the module never requests broad storage access. Copying uses a bounded
 * buffer and fsync, so a whole collection never crosses the JavaScript bridge. */
public final class PersonalStorageModule extends ReactContextBaseJavaModule {
    // Process-local diagnostic counters contain durations and fixed operation
    // names only. No URI, filename, card text, key or answer is recorded.
    private static final Map<String, long[]> timings = new LinkedHashMap<>();
    private static String activeOperation = "";
    private static long activeSince;
    private static long begin(String name) {
        synchronized (timings) { activeOperation = name; activeSince = SystemClock.elapsedRealtime(); return activeSince; }
    }
    private static void end(String name, long since) {
        synchronized (timings) {
            long duration = SystemClock.elapsedRealtime() - since;
            recordDuration(name, duration);
            activeOperation = "";
        }
    }
    private static void recordDuration(String name, long duration) {
        synchronized (timings) {
            long[] values = timings.computeIfAbsent(name, ignored -> new long[4]);
            values[0]++; values[1] = duration; values[2] += duration; values[3] = Math.max(values[3], duration);
        }
    }
    public static JSONObject diagnostics() throws Exception {
        synchronized (timings) {
            JSONObject result = new JSONObject(), operations = new JSONObject();
            result.put("format", "memory-loop-storage-diagnostics"); result.put("version", 1);
            result.put("active", activeOperation);
            result.put("active_ms", activeOperation.isEmpty() ? 0 : SystemClock.elapsedRealtime() - activeSince);
            for (Map.Entry<String, long[]> entry : timings.entrySet()) {
                long[] values = entry.getValue(); JSONObject value = new JSONObject();
                value.put("calls", values[0]); value.put("last_ms", values[1]); value.put("total_ms", values[2]); value.put("max_ms", values[3]);
                operations.put(entry.getKey(), value);
            }
            result.put("operations", operations); return result;
        }
    }
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    // Disposable media reads cannot hold up the durable answer writer. Their
    // unique cache destinations are independent; the library remains immutable.
    private final ExecutorService mediaReads = Executors.newFixedThreadPool(3);
    private ParcelFileDescriptor.AutoCloseOutputStream leaseStream;
    private FileLock lease;
    private String leaseUri;
    public PersonalStorageModule(ReactApplicationContext context) { super(context); }
    @Override public String getName() { return "PersonalStorage"; }

    @ReactMethod public void recordTiming(String operation, double milliseconds) {
        // JavaScript reports complete operations, including queue/pending-store
        // time. This does not touch storage or alter the active native step.
        if (!operation.matches("media_lookup|media_read|media_prime|review_write|study_save|study_next|study_total|library_open|deck_list") ||
            !Double.isFinite(milliseconds) || milliseconds < 0 || milliseconds > 3600000) return;
        recordDuration(operation, (long) Math.ceil(milliseconds));
    }

    private Uri checked(String value) throws Exception {
        Uri uri = Uri.parse(value);
        if ("content".equals(uri.getScheme()) && "com.android.externalstorage.documents".equals(uri.getAuthority())) return uri;
        if ("file".equals(uri.getScheme())) {
            String path = new File(uri.getPath()).getCanonicalPath();
            String files = getReactApplicationContext().getFilesDir().getCanonicalPath() + File.separator;
            String cache = getReactApplicationContext().getCacheDir().getCanonicalPath() + File.separator;
            if (path.startsWith(files) || path.startsWith(cache)) return uri;
        }
        throw new SecurityException("Unsupported Personal storage location");
    }
    private InputStream input(Uri uri) throws Exception {
        if ("file".equals(uri.getScheme())) return new FileInputStream(new File(uri.getPath()));
        InputStream stream = getReactApplicationContext().getContentResolver().openInputStream(uri);
        if (stream == null) throw new IllegalStateException("Document unavailable");
        return stream;
    }
    private WritableMap digest(Uri uri) throws Exception {
        MessageDigest hash = MessageDigest.getInstance("SHA-256"); long length = 0;
        try (InputStream in = input(uri)) {
            byte[] buffer = new byte[65536]; int n;
            while ((n = in.read(buffer)) != -1) { hash.update(buffer, 0, n); length += n; }
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : hash.digest()) hex.append(String.format(java.util.Locale.ROOT, "%02x", b & 255));
        WritableMap result = Arguments.createMap(); result.putString("sha256", hex.toString()); result.putDouble("bytes", length);
        return result;
    }
    @ReactMethod public void list(String value, String kind, Promise promise) {
        if (!kind.matches("root|media|commits|snapshots")) {
            promise.reject("PERSONAL_STORAGE_UNAVAILABLE", "Invalid Personal directory kind"); return;
        }
        io.execute(() -> {
            String operation = "index_" + kind; long started = begin(operation);
            try {
                Uri directory = checked(value);
                if (!"content".equals(directory.getScheme())) throw new SecurityException();
                String id = DocumentsContract.isDocumentUri(getReactApplicationContext(), directory)
                    ? DocumentsContract.getDocumentId(directory) : DocumentsContract.getTreeDocumentId(directory);
                Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(directory, id);
                // The old generic listing requested every column, including
                // expensive file capabilities and metadata for all 19k media.
                // Ask only for provider-issued opaque IDs and display names.
                String[] projection = { DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME };
                WritableArray result = Arguments.createArray();
                try (Cursor cursor = getReactApplicationContext().getContentResolver().query(children, projection, null, null, null)) {
                    if (cursor == null) throw new IllegalStateException();
                    int idColumn = cursor.getColumnIndexOrThrow(projection[0]), nameColumn = cursor.getColumnIndexOrThrow(projection[1]);
                    while (cursor.moveToNext()) {
                        if (result.size() >= 100000) throw new IllegalStateException();
                        WritableMap entry = Arguments.createMap();
                        entry.putString("name", cursor.getString(nameColumn));
                        entry.putString("uri", DocumentsContract.buildDocumentUriUsingTree(directory, cursor.getString(idColumn)).toString());
                        result.pushMap(entry);
                    }
                }
                promise.resolve(result);
            } catch (Exception e) { promise.reject("PERSONAL_STORAGE_UNAVAILABLE", "Could not index Personal directory"); }
            finally { end(operation, started); }
        });
    }
    // No provider calls here. Encode the original pixels on the storage
    // executor, reducing dimensions only when compression alone is inadequate.
    private static final int CARD_LIMIT = 100000;
    private static int luma(int pixel) {
        return (77 * ((pixel >>> 16) & 255) + 150 * ((pixel >>> 8) & 255) + 29 * (pixel & 255) + 128) >> 8;
    }
    // Compare the decoded candidate to the source in 8x8 luminance windows.
    // Resized candidates are measured at the original comparison resolution.
    private static double similarity(Bitmap source, Bitmap decoded) {
        int w=source.getWidth(), h=source.getHeight();
        Bitmap other=Bitmap.createScaledBitmap(decoded,w,h,true);
        int[] a=new int[w*8], b=new int[w*8];
        double sum=0;
        int blocks=0;
        try {
            for(int top=0;top<h;top+=8) {
                int height=Math.min(8,h-top);
                source.getPixels(a,0,w,0,top,w,height);
                other.getPixels(b,0,w,0,top,w,height);
                for(int left=0;left<w;left+=8) {
                    double x=0,y=0,xx=0,yy=0,xy=0;
                    int width=Math.min(8,w-left), n=width*height;
                    for(int j=0;j<height;j++) for(int i=0;i<width;i++) {
                        int pos=j*w+left+i, u=luma(a[pos]), v=luma(b[pos]);
                        x+=u; y+=v; xx+=u*u; yy+=v*v; xy+=u*v;
                    }
                    x/=n; y/=n;
                    sum+=((2*x*y+6.5025)*(2*(xy/n-x*y)+58.5225)) /
                         ((x*x+y*y+6.5025)*(xx/n+yy/n-x*x-y*y+58.5225));
                    blocks++;
                }
            }
            return sum/blocks;
        } finally { if(other!=decoded) other.recycle(); }
    }
    @SuppressWarnings("deprecation")
    private static byte[] encodePicture(Bitmap source) throws Exception {
        byte[] best=null;
        double bestScore=0;
        for(double scale=1;scale>=0.25;scale*=0.80) {
            Bitmap frame=Bitmap.createScaledBitmap(source, Math.max(1,(int)(source.getWidth()*scale)),
                    Math.max(1,(int)(source.getHeight()*scale)),true);
            try {
                for(int quality:new int[]{86,76,64,50,36,22,10}) {
                    ByteArrayOutputStream out=new ByteArrayOutputStream();
                    if(!frame.compress(Bitmap.CompressFormat.WEBP,quality,out)) throw new java.io.IOException();
                    if(out.size()>CARD_LIMIT) continue;
                    byte[] bytes=out.toByteArray();
                    Bitmap check=BitmapFactory.decodeByteArray(bytes,0,bytes.length);
                    if(check==null) throw new java.io.IOException();
                    double score;
                    try { score=similarity(source,check); } finally { check.recycle(); }
                    if(score>=0.90) return bytes;
                    if(score>=0.80 && score>bestScore) {best=bytes;bestScore=score;}
                    break;
                }
            } finally { if(frame!=source) frame.recycle(); }
            if(best!=null && scale<1) return best;
        }
        if(best==null) throw new java.io.IOException();
        return best;
    }
    @ReactMethod public void fitCardPicture(String input, Promise promise) {
        io.execute(() -> {
            Bitmap original=null;
            try {
                if(input.length()>12*1024*1024) throw new java.io.IOException();
                byte[] data=android.util.Base64.decode(input,android.util.Base64.NO_WRAP);
                BitmapFactory.Options options=new BitmapFactory.Options();
                options.inJustDecodeBounds=true;
                BitmapFactory.decodeByteArray(data,0,data.length,options);
                if(options.outWidth<=0 || options.outHeight<=0) throw new java.io.IOException();
                options.inJustDecodeBounds=false;
                options.inSampleSize=1;
                while(Math.max(options.outWidth,options.outHeight)/options.inSampleSize>2048) options.inSampleSize*=2;
                original=BitmapFactory.decodeByteArray(data,0,data.length,options);
                if(original==null) throw new java.io.IOException();
                byte[] result=encodePicture(original);
                promise.resolve(android.util.Base64.encodeToString(result,android.util.Base64.NO_WRAP));
            } catch(Exception error) {
                promise.reject("PERSONAL_IMAGE_LIMIT","Image could not be fitted to the card size");
            } finally { if(original!=null) original.recycle(); }
        });
    }

    // Read small immutable journal headers directly. No temporary disk copy
    // or durable flush is needed for bytes we only parse and validate.
    @ReactMethod public void readMetadata(String value, Promise promise) {
        mediaReads.execute(() -> {
            long since = SystemClock.elapsedRealtime();
            try {
                Uri uri = checked(value);
                if (!"content".equals(uri.getScheme())) throw new SecurityException();
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                try (InputStream stream = input(uri)) {
                    byte[] buffer = new byte[8192];
                    int n;
                    while ((n = stream.read(buffer)) != -1) {
                        if (bytes.size() + n > 2 * 1024 * 1024) throw new IllegalArgumentException();
                        bytes.write(buffer,0,n);
                    }
                }
                promise.resolve(bytes.toString("UTF-8"));
            } catch (Exception e) {
                promise.reject("PERSONAL_STORAGE_UNAVAILABLE", "Could not read Personal metadata");
            } finally { recordDuration("metadata_read",SystemClock.elapsedRealtime()-since); }
        });
    }

    @ReactMethod public void hash(String value, Promise promise) {
        io.execute(() -> { long started = begin("hash");
            try { promise.resolve(digest(checked(value))); }
            catch (Exception e) { promise.reject("PERSONAL_STORAGE_UNAVAILABLE", "Could not verify Personal file"); }
            finally { end("hash", started); }
        });
    }
    @ReactMethod public void lock(String value, Promise promise) {
        io.execute(() -> {
            ParcelFileDescriptor.AutoCloseOutputStream candidate = null;
            try {
                Uri uri = checked(value);
                if (value.equals(leaseUri) && lease != null && lease.isValid()) { promise.resolve(true); return; }
                if (lease != null) throw new IllegalStateException();
                ParcelFileDescriptor descriptor = getReactApplicationContext().getContentResolver().openFileDescriptor(uri, "rw");
                if (descriptor == null) throw new IllegalStateException();
                candidate = new ParcelFileDescriptor.AutoCloseOutputStream(descriptor);
                FileLock acquired = candidate.getChannel().tryLock();
                if (acquired == null) throw new IllegalStateException();
                leaseStream = candidate; lease = acquired; leaseUri = value; candidate = null;
                promise.resolve(true);
            } catch (Exception e) {
                if (candidate != null) try { candidate.close(); } catch (Exception ignored) { }
                promise.reject("PERSONAL_LIBRARY_BUSY", "This Personal folder is already open");
            }
        });
    }
    @ReactMethod public void unlock(String value, Promise promise) {
        io.execute(() -> {
            if (!value.equals(leaseUri)) { promise.resolve(false); return; }
            try { if (lease != null) lease.release(); } catch (Exception ignored) { }
            try { if (leaseStream != null) leaseStream.close(); } catch (Exception ignored) { }
            lease = null; leaseStream = null; leaseUri = null; promise.resolve(true);
        });
    }
    @ReactMethod public void copy(String from, String to, Promise promise) {
        io.execute(() -> {
            long started = begin("copy");
            try {
                promise.resolve(copyData(checked(from), checked(to), true));
            } catch (Exception e) { promise.reject("PERSONAL_STORAGE_UNAVAILABLE", "Could not save and verify Personal file"); }
            finally { end("copy", started); }
        });
    }
    @ReactMethod public void readCopy(String from, String to, Promise promise) {
        mediaReads.execute(() -> {
            long started = SystemClock.elapsedRealtime();
            try {
                Uri source = checked(from), destination = checked(to);
                if (!"content".equals(source.getScheme()) || !"file".equals(destination.getScheme())) throw new SecurityException();
                String target = new File(destination.getPath()).getCanonicalPath();
                String disposable = new File(getReactApplicationContext().getCacheDir(), "MemoryLoopLibrary").getCanonicalPath() + File.separator;
                if (!target.startsWith(disposable)) throw new SecurityException();
                // No fsync for an expendable read cache. The original remains
                // durable and the copied bytes are still hashed and verified.
                promise.resolve(copyData(source, destination, false));
            } catch (Exception e) { promise.reject("PERSONAL_STORAGE_UNAVAILABLE", "Could not read and verify Personal media"); }
            finally { recordDuration("media_copy", SystemClock.elapsedRealtime() - started); }
        });
    }
    private WritableMap copyData(Uri source, Uri destination, boolean syncPrivateFile) throws Exception {
        if (source.equals(destination)) throw new IllegalArgumentException();
        if ("file".equals(destination.getScheme())) {
            File file = new File(destination.getPath()), parent = file.getParentFile();
            if (!parent.isDirectory() && !parent.mkdirs()) throw new IllegalStateException();
            try (InputStream in = input(source); FileOutputStream out = new FileOutputStream(file)) {
                transfer(in, out); out.flush(); if (syncPrivateFile) out.getFD().sync();
            }
        } else {
            try (InputStream in = input(source)) {
                ParcelFileDescriptor descriptor = getReactApplicationContext().getContentResolver().openFileDescriptor(destination, "rwt");
                if (descriptor == null) throw new IllegalStateException();
                try (ParcelFileDescriptor.AutoCloseOutputStream out = new ParcelFileDescriptor.AutoCloseOutputStream(descriptor)) {
                    // Shared library writes, including journal records, always
                    // retain fsync. The cache-only option cannot disable it.
                    transfer(in, out); out.flush(); descriptor.getFileDescriptor().sync();
                }
            }
        }
        return digest(destination);
    }
    @ReactMethod public void publish(String value, String name, Promise promise) {
        io.execute(() -> {
            long started = begin("publish");
            try {
                Uri uri = checked(value);
                if (!"content".equals(uri.getScheme()) || !name.matches("[A-Za-z0-9_.-]{1,240}")) throw new IllegalArgumentException();
                // The selected local provider renames the fully written document.
                // Readers ignore pending names, so a partial record is never a commit.
                Uri published = DocumentsContract.renameDocument(getReactApplicationContext().getContentResolver(), uri, name);
                if (published == null) throw new IllegalStateException();
                WritableMap result = digest(published); result.putString("uri", published.toString()); promise.resolve(result);
            } catch (Exception e) { promise.reject("PERSONAL_STORAGE_UNAVAILABLE", "Could not publish Personal file"); }
            finally { end("publish", started); }
        });
    }
    @ReactMethod public void remove(String value, Promise promise) {
        io.execute(() -> {
            try {
                Uri uri = checked(value);
                boolean removed = "file".equals(uri.getScheme()) ? new File(uri.getPath()).delete() :
                    DocumentsContract.deleteDocument(getReactApplicationContext().getContentResolver(), uri);
                if (!removed) throw new IllegalStateException();
                promise.resolve(true);
            } catch (Exception e) { promise.reject("PERSONAL_STORAGE_UNAVAILABLE", "Could not retire Personal journal file"); }
        });
    }
    private void transfer(InputStream in, OutputStream out) throws Exception {
        byte[] buffer = new byte[65536]; int n;
        while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
    }
    @Override public void invalidate() {
        io.shutdown();
        mediaReads.shutdown();
        try { if (lease != null) lease.release(); } catch (Exception ignored) { }
        try { if (leaseStream != null) leaseStream.close(); } catch (Exception ignored) { }
        lease = null; leaseStream = null; leaseUri = null;
        super.invalidate();
    }
}
