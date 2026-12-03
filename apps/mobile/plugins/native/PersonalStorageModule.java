package io.memoryloop.documents;

import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableMap;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.nio.channels.FileLock;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Small native storage primitive. Android's folder picker grants the content
 * URI; the module never requests broad storage access. Copying uses a bounded
 * buffer and fsync, so a whole collection never crosses the JavaScript bridge. */
public final class PersonalStorageModule extends ReactContextBaseJavaModule {
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private ParcelFileDescriptor.AutoCloseOutputStream leaseStream;
    private FileLock lease;
    private String leaseUri;
    public PersonalStorageModule(ReactApplicationContext context) { super(context); }
    @Override public String getName() { return "PersonalStorage"; }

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
    @ReactMethod public void hash(String value, Promise promise) {
        io.execute(() -> { try { promise.resolve(digest(checked(value))); } catch (Exception e) { promise.reject("PERSONAL_STORAGE_UNAVAILABLE", "Could not verify Personal file"); } });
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
            try {
                Uri source = checked(from), destination = checked(to);
                if (source.equals(destination)) throw new IllegalArgumentException();
                if ("file".equals(destination.getScheme())) {
                    File file = new File(destination.getPath());
                    File parent = file.getParentFile(); if (!parent.isDirectory() && !parent.mkdirs()) throw new IllegalStateException();
                    try (InputStream in = input(source); FileOutputStream out = new FileOutputStream(file)) {
                        transfer(in, out); out.flush(); out.getFD().sync();
                    }
                } else {
                    try (InputStream in = input(source)) {
                        ParcelFileDescriptor descriptor = getReactApplicationContext().getContentResolver().openFileDescriptor(destination, "rwt");
                        if (descriptor == null) throw new IllegalStateException();
                        try (ParcelFileDescriptor.AutoCloseOutputStream out = new ParcelFileDescriptor.AutoCloseOutputStream(descriptor)) {
                            transfer(in, out); out.flush(); descriptor.getFileDescriptor().sync();
                        }
                    }
                }
                promise.resolve(digest(destination));
            } catch (Exception e) { promise.reject("PERSONAL_STORAGE_UNAVAILABLE", "Could not save and verify Personal file"); }
        });
    }
    @ReactMethod public void publish(String value, String name, Promise promise) {
        io.execute(() -> {
            try {
                Uri uri = checked(value);
                if (!"content".equals(uri.getScheme()) || !name.matches("[A-Za-z0-9_.-]{1,240}")) throw new IllegalArgumentException();
                // The selected local provider renames the fully written document.
                // Readers ignore pending names, so a partial record is never a commit.
                Uri published = DocumentsContract.renameDocument(getReactApplicationContext().getContentResolver(), uri, name);
                if (published == null) throw new IllegalStateException();
                WritableMap result = digest(published); result.putString("uri", published.toString()); promise.resolve(result);
            } catch (Exception e) { promise.reject("PERSONAL_STORAGE_UNAVAILABLE", "Could not publish Personal file"); }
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
        try { if (lease != null) lease.release(); } catch (Exception ignored) { }
        try { if (leaseStream != null) leaseStream.close(); } catch (Exception ignored) { }
        lease = null; leaseStream = null; leaseUri = null;
        super.invalidate();
    }
}
