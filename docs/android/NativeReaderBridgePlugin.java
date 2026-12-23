package com.bookstery.app;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Base64;
import android.view.KeyEvent;
import android.webkit.MimeTypeMap;

import androidx.annotation.RequiresApi;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Single native bridge for the reader: directory scanning, binary file access, PDF thumbnails,
 * storage permissions and hardware volume keys. All heavy work runs on background threads so
 * the WebView main thread is never blocked and no file content crosses the bridge as Base64.
 */
@CapacitorPlugin(
    name = "NativeReaderBridge",
    permissions = {
        @Permission(strings = { Manifest.permission.READ_EXTERNAL_STORAGE }, alias = "legacyStorage"),
        @Permission(strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }, alias = "legacyWrite")
    }
)
public class NativeReaderBridgePlugin extends Plugin {

    private static final int DEFAULT_MAX_DEPTH = 24;
    private static final int DEFAULT_THUMBNAIL_WIDTH = 360;
    private static final long VOLUME_THROTTLE_MS = 200L;
    private static final int COPY_BUFFER_SIZE = 256 * 1024;
    // Multiple of 3 so Base64 chunks concatenate into exactly the same text as one full encoding.
    private static final int HASH_CHUNK_SIZE = 3 * 64 * 1024;
    private static final String STREAM_CACHE_DIR = "book_streams";
    private static final long STREAM_CACHE_MAX_BYTES = 512L * 1024 * 1024;
    // File systems allow 255 bytes per name; the rest is left for the hash prefix and ".part".
    private static final int MAX_FILE_NAME_BYTES = 180;
    private static final String COVERS_DIR = "covers";
    private static final String PUBLIC_FOLDER = "Bookstery";
    private static final String EXTERNAL_STORAGE_AUTHORITY = "com.android.externalstorage.documents";

    private static final Set<String> SKIPPED_DIRECTORIES = new HashSet<>(Arrays.asList(
        "android", "dcim", "pictures", "node_modules", ".thumbnails", "$recycle.bin"
    ));

    // PdfRenderer is not thread safe; thumbnails are rendered one at a time.
    private static final Object PDF_LOCK = new Object();
    // One lock per cached document: two threads must not write the same copy together.
    private static final ConcurrentHashMap<String, Object> STREAM_CACHE_LOCKS = new ConcurrentHashMap<>();

    private final ExecutorService io = Executors.newFixedThreadPool(3);
    private volatile boolean volumeInterceptionEnabled = false;
    private long lastVolumeEventAt = 0L;

    @Override
    protected void handleOnDestroy() {
        io.shutdownNow();
        super.handleOnDestroy();
    }

    // ---------------------------------------------------------------------------------------
    // 1. Directory scanner
    // ---------------------------------------------------------------------------------------

    @PluginMethod
    public void scanDirectory(final PluginCall call) {
        final String target = call.getString("uriOrPath");
        if (target == null || target.isEmpty()) {
            call.reject("uriOrPath is required");
            return;
        }
        final List<String> extensions = readExtensions(call.getArray("extensions"));
        if (extensions.isEmpty()) {
            call.reject("extensions must contain at least one entry");
            return;
        }
        final Integer requestedDepth = call.getInt("maxDepth", DEFAULT_MAX_DEPTH);
        final int maxDepth = requestedDepth == null ? DEFAULT_MAX_DEPTH : Math.max(0, requestedDepth);

        io.execute(() -> {
            try {
                JSArray files = new JSArray();
                if (target.startsWith("content://")) {
                    Uri uri = Uri.parse(target);
                    takePersistableReadPermission(uri);
                    String rootId = DocumentsContract.isDocumentUri(getContext(), uri)
                        ? DocumentsContract.getDocumentId(uri)
                        : DocumentsContract.getTreeDocumentId(uri);
                    try {
                        scanTree(uri, rootId, 0, maxDepth, extensions, files);
                    } catch (SecurityException revokedGrant) {
                        // The picker grant did not survive (e.g. app restart): with All files access the
                        // same folder can be walked through its real path instead.
                        String fallbackPath = documentIdToPath(uri, rootId);
                        if (fallbackPath.isEmpty() || !isAllFilesAccessGranted()) {
                            throw revokedGrant;
                        }
                        files = new JSArray();
                        scanFiles(new File(fallbackPath), 0, maxDepth, extensions, files);
                    }
                } else {
                    File targetDir = resolveTargetDirectory(target);
                    scanFiles(targetDir, 0, maxDepth, extensions, files);
                }
                JSObject result = new JSObject();
                result.put("files", files);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Directory scan failed: " + e.getMessage(), e);
            }
        });
    }

    @PluginMethod
    public void scanDownloads(final PluginCall call) {
        final List<String> extensions = readExtensions(call.getArray("extensions"));
        final List<String> resolvedExtensions = extensions.isEmpty()
            ? Arrays.asList(".pdf", ".epub", ".fb2", ".fb2.zip", ".mobi", ".azw", ".azw3", ".kf8", ".djvu", ".djv")
            : extensions;
        final Integer requestedDepth = call.getInt("maxDepth", DEFAULT_MAX_DEPTH);
        final int maxDepth = requestedDepth == null ? DEFAULT_MAX_DEPTH : Math.max(0, requestedDepth);

        io.execute(() -> {
            try {
                JSArray files = new JSArray();
                File downloadDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                if (downloadDir == null || !downloadDir.exists()) {
                    downloadDir = new File("/storage/emulated/0/Download");
                }
                scanFiles(downloadDir, 0, maxDepth, resolvedExtensions, files);
                JSObject result = new JSObject();
                result.put("files", files);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Downloads scan failed: " + e.getMessage(), e);
            }
        });
    }

    private void scanTree(
        Uri treeUri,
        String parentDocumentId,
        int depth,
        int maxDepth,
        List<String> extensions,
        JSArray out
    ) throws Exception {
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocumentId);
        String[] projection = {
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED
        };

        List<String> subDirectoryIds = new ArrayList<>();
        ContentResolver resolver = getContext().getContentResolver();
        try (Cursor cursor = resolver.query(childrenUri, projection, null, null, null)) {
            if (cursor == null) {
                return;
            }
            while (cursor.moveToNext()) {
                String documentId = cursor.getString(0);
                String name = cursor.getString(1);
                String mimeType = cursor.getString(2);
                if (documentId == null || name == null) {
                    continue;
                }

                if (DocumentsContract.Document.MIME_TYPE_DIR.equals(mimeType)) {
                    if (depth < maxDepth && !isSkippedDirectory(name)) {
                        subDirectoryIds.add(documentId);
                    }
                    continue;
                }

                String extension = matchExtension(name, extensions);
                if (extension == null) {
                    continue;
                }
                Uri documentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, documentId);
                long size = cursor.isNull(3) ? 0L : cursor.getLong(3);
                long lastModified = cursor.isNull(4) ? 0L : cursor.getLong(4);
                out.put(buildEntry(
                    documentUri.toString(),
                    documentIdToPath(treeUri, documentId),
                    name,
                    extension,
                    size,
                    lastModified
                ));
            }
        }

        // Recurse after the cursor is closed so only one cursor is open at a time.
        for (String subDirectoryId : subDirectoryIds) {
            if (Thread.currentThread().isInterrupted()) {
                return;
            }
            scanTree(treeUri, subDirectoryId, depth + 1, maxDepth, extensions, out);
        }
    }

    private void scanFiles(File directory, int depth, int maxDepth, List<String> extensions, JSArray out) {
        File[] children = directory.listFiles();
        if (children == null) {
            return;
        }
        for (File child : children) {
            if (Thread.currentThread().isInterrupted()) {
                return;
            }
            if (child.isDirectory()) {
                if (depth < maxDepth && !isSkippedDirectory(child.getName())) {
                    scanFiles(child, depth + 1, maxDepth, extensions, out);
                }
                continue;
            }
            String extension = matchExtension(child.getName(), extensions);
            if (extension == null) {
                continue;
            }
            String absolutePath = child.getAbsolutePath();
            out.put(buildEntry(
                "file://" + absolutePath,
                absolutePath,
                child.getName(),
                extension,
                child.length(),
                child.lastModified()
            ));
        }
    }

    public static String getMimeType(String fileName) {
        if (fileName == null) {
            return "application/octet-stream";
        }
        String lower = fileName.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".pdf")) {
            return "application/pdf";
        } else if (lower.endsWith(".epub")) {
            return "application/epub+zip";
        } else if (lower.endsWith(".fb2") || lower.endsWith(".fb2.zip")) {
            return "application/x-fictionbook+xml";
        } else if (lower.endsWith(".mobi")) {
            return "application/x-mobipocket-ebook";
        } else if (lower.endsWith(".azw") || lower.endsWith(".azw3") || lower.endsWith(".kf8")) {
            return "application/vnd.amazon.ebook";
        } else if (lower.endsWith(".djvu") || lower.endsWith(".djv")) {
            return "image/vnd.djvu";
        }
        return "application/octet-stream";
    }

    @PluginMethod
    public void getMimeType(final PluginCall call) {
        String fileName = call.getString("fileName");
        JSObject ret = new JSObject();
        ret.put("mimeType", getMimeType(fileName));
        call.resolve(ret);
    }

    private JSObject buildEntry(String uri, String path, String name, String extension, long size, long lastModified) {
        JSObject entry = new JSObject();
        entry.put("uri", uri);
        entry.put("path", path);
        entry.put("name", name);
        entry.put("extension", extension);
        entry.put("mimeType", getMimeType(name));
        entry.put("size", size);
        entry.put("lastModified", lastModified);
        return entry;
    }

    private static boolean isSkippedDirectory(String name) {
        return name.startsWith(".") || SKIPPED_DIRECTORIES.contains(name.toLowerCase(Locale.ROOT));
    }

    private static List<String> readExtensions(JSArray array) {
        List<String> result = new ArrayList<>();
        if (array == null) {
            return result;
        }
        for (int i = 0; i < array.length(); i++) {
            String raw = array.optString(i, "").trim().toLowerCase(Locale.ROOT);
            if (raw.isEmpty()) {
                continue;
            }
            result.add(raw.startsWith(".") ? raw : "." + raw);
        }
        // Longest first so ".fb2.zip" wins over ".zip".
        Collections.sort(result, (a, b) -> b.length() - a.length());
        return result;
    }

    /** Returns the matched extension without the leading dot, or null. */
    private static String matchExtension(String fileName, List<String> extensions) {
        String lower = fileName.toLowerCase(Locale.ROOT);
        for (String extension : extensions) {
            if (lower.endsWith(extension)) {
                return extension.substring(1);
            }
        }
        return null;
    }

    /** Best-effort filesystem path for documents on shared storage ("primary:Books/a.pdf"). */
    private static String documentIdToPath(Uri treeUri, String documentId) {
        if (!EXTERNAL_STORAGE_AUTHORITY.equals(treeUri.getAuthority())) {
            return "";
        }
        int separator = documentId.indexOf(':');
        if (separator < 0) {
            return "";
        }
        String volume = documentId.substring(0, separator);
        String relative = documentId.substring(separator + 1);
        String root = "primary".equals(volume) ? "/storage/emulated/0" : "/storage/" + volume;
        return relative.isEmpty() ? root : root + "/" + relative;
    }

    /**
     * Turns a path or a file:// URI into a file. The scanner builds "file://" + a raw path, other
     * sources percent-encode it, so a name with "%" is decoded only when the raw one is missing.
     */
    private static File toLocalFile(String value) {
        if (!value.startsWith("file://")) {
            return new File(value);
        }
        String raw = value.substring("file://".length());
        File file = new File(raw);
        return raw.indexOf('%') < 0 || file.exists() ? file : new File(Uri.decode(raw));
    }

    private File resolveTargetDirectory(String target) {
        if ("DOWNLOADS".equalsIgnoreCase(target) || "DOWNLOAD".equalsIgnoreCase(target)) {
            File pub = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
            return (pub != null && pub.exists()) ? pub : new File("/storage/emulated/0/Download");
        }
        String stripped = toLocalFile(target).getPath();
        if ("/storage/emulated/0/Download".equalsIgnoreCase(stripped) || "/storage/emulated/0/Downloads".equalsIgnoreCase(stripped)) {
            File pub = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
            return (pub != null && pub.exists()) ? pub : new File(stripped);
        }
        return new File(stripped);
    }

    // ---------------------------------------------------------------------------------------
    // 2. Binary file access (no Base64 over the bridge)
    // ---------------------------------------------------------------------------------------

    /**
     * Resolves a book to a local file path the WebView can fetch via Capacitor.convertFileSrc().
     * `content://` documents are streamed once into the cache directory and reused afterwards.
     */
    @PluginMethod
    public void resolveStreamableUrl(final PluginCall call) {
        final String target = call.getString("uriOrPath");
        if (target == null || target.isEmpty()) {
            call.reject("uriOrPath is required");
            return;
        }

        io.execute(() -> {
            try {
                JSObject result = new JSObject();
                if (target.startsWith("content://")) {
                    Uri uri = Uri.parse(target);
                    takePersistableReadPermission(uri);
                    boolean[] reused = new boolean[1];
                    File cached = cacheContentUri(uri, reused);
                    result.put("path", cached.getAbsolutePath());
                    result.put("size", cached.length());
                    result.put("cached", reused[0]);
                } else {
                    File file = toLocalFile(target);
                    if (!file.isFile()) {
                        call.reject("File not found: " + file.getAbsolutePath());
                        return;
                    }
                    result.put("path", file.getAbsolutePath());
                    result.put("size", file.length());
                    result.put("cached", false);
                }
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Unable to resolve file: " + e.getMessage(), e);
            }
        });
    }

    /**
     * Copies a book into the app sandbox as `<destDir>/<hash>_<fileName>` in a single streaming
     * pass. The returned hash is SHA-256 of the Base64 text of the file, which is the identity
     * scheme the JS layer has always used, so existing library ids stay valid.
     */
    @PluginMethod
    public void copyToAppStorage(final PluginCall call) {
        final String target = call.getString("uriOrPath");
        final String fileName = call.getString("fileName");
        final String destDir = call.getString("destDir", "books");
        if (target == null || target.isEmpty() || fileName == null || fileName.isEmpty()) {
            call.reject("uriOrPath and fileName are required");
            return;
        }

        io.execute(() -> {
            File tmp = null;
            try {
                File root = getContext().getFilesDir();
                File dir = new File(root, destDir == null ? "books" : destDir);
                ensureInside(root, dir);
                if (!dir.isDirectory() && !dir.mkdirs()) {
                    throw new IOException("Cannot create " + dir.getAbsolutePath());
                }

                tmp = new File(dir, ".import_" + System.nanoTime() + ".part");
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                long total = 0L;
                try (InputStream in = openInput(target); OutputStream out = new FileOutputStream(tmp)) {
                    byte[] buffer = new byte[HASH_CHUNK_SIZE];
                    int read;
                    while ((read = readFully(in, buffer)) > 0) {
                        out.write(buffer, 0, read);
                        digest.update(Base64.encode(buffer, 0, read, Base64.NO_WRAP));
                        total += read;
                    }
                }

                String hash = toHex(digest.digest());
                String safeName = sanitizeFileName(fileName);
                File dest = new File(dir, hash + "_" + safeName);
                if (dest.exists() && dest.length() == total) {
                    tmp.delete();
                } else if (!tmp.renameTo(dest)) {
                    throw new IOException("Cannot move file into " + dest.getAbsolutePath());
                }
                tmp = null;

                JSObject result = new JSObject();
                result.put("hash", hash);
                result.put("size", total);
                result.put("path", dest.getAbsolutePath());
                result.put("relativePath", (destDir == null ? "books" : destDir) + "/" + hash + "_" + safeName);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Copy failed: " + e.getMessage(), e);
            } finally {
                if (tmp != null) {
                    tmp.delete();
                }
            }
        });
    }

    /**
     * Copies a file from the app cache to where the user can find it: images go to the gallery
     * (Pictures/Bookstery), other files to Download/Bookstery. An existing file is never replaced.
     */
    @PluginMethod
    public void saveToPublicFolder(final PluginCall call) {
        // Android 10+ lets an app add its own files through MediaStore without any permission.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && !isLegacyWriteGranted()) {
            requestPermissionForAlias("legacyWrite", call, "legacyWritePermissionCallback");
            return;
        }
        copyToPublicFolder(call);
    }

    @PermissionCallback
    private void legacyWritePermissionCallback(PluginCall call) {
        if (isLegacyWriteGranted()) {
            copyToPublicFolder(call);
        } else {
            call.reject("Storage permission denied");
        }
    }

    private boolean isLegacyWriteGranted() {
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.WRITE_EXTERNAL_STORAGE)
            == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    private void copyToPublicFolder(final PluginCall call) {
        final String source = call.getString("path");
        final String fileName = call.getString("fileName");
        if (source == null || source.isEmpty() || fileName == null || fileName.isEmpty()) {
            call.reject("path and fileName are required");
            return;
        }

        io.execute(() -> {
            try {
                File file = toLocalFile(source);
                ensureInside(getContext().getCacheDir(), file);
                String name = sanitizeFileName(fileName);
                String extension = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
                String knownType = MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension);
                String mimeType = knownType == null ? "application/octet-stream" : knownType;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    addToMediaStore(file, name, mimeType);
                } else {
                    copyToLegacyFolder(file, name, mimeType);
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("Save failed: " + e.getMessage(), e);
            }
        });
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    private void addToMediaStore(File source, String name, String mimeType) throws IOException {
        boolean isImage = mimeType.startsWith("image/");
        ContentResolver resolver = getContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, publicDirectory(isImage) + "/" + PUBLIC_FOLDER);
        // Hidden from other apps until it is complete.
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri item = resolver.insert(
            isImage ? MediaStore.Images.Media.EXTERNAL_CONTENT_URI : MediaStore.Downloads.EXTERNAL_CONTENT_URI,
            values
        );
        if (item == null) {
            throw new IOException("MediaStore did not create " + name);
        }
        try {
            copyFile(source, resolver.openOutputStream(item));
            ContentValues done = new ContentValues();
            done.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(item, done, null, null);
        } catch (IOException | RuntimeException e) {
            resolver.delete(item, null, null);
            throw e;
        }
    }

    private void copyToLegacyFolder(File source, String name, String mimeType) throws IOException {
        File root = Environment.getExternalStoragePublicDirectory(publicDirectory(mimeType.startsWith("image/")));
        File dir = new File(root, PUBLIC_FOLDER);
        if (!dir.isDirectory() && !dir.mkdirs()) {
            throw new IOException("Cannot create " + dir.getAbsolutePath());
        }
        int dot = name.lastIndexOf('.');
        String base = dot > 0 ? name.substring(0, dot) : name;
        String extension = dot > 0 ? name.substring(dot) : "";
        File dest = new File(dir, name);
        for (int number = 1; dest.exists(); number++) {
            dest = new File(dir, base + " (" + number + ")" + extension);
        }
        try {
            copyFile(source, new FileOutputStream(dest));
        } catch (IOException e) {
            dest.delete();
            throw e;
        }
        MediaScannerConnection.scanFile(
            getContext(), new String[] { dest.getAbsolutePath() }, new String[] { mimeType }, null
        );
    }

    private static String publicDirectory(boolean isImage) {
        return isImage ? Environment.DIRECTORY_PICTURES : Environment.DIRECTORY_DOWNLOADS;
    }

    /** Copies the file and closes the output. */
    private static void copyFile(File source, OutputStream target) throws IOException {
        if (target == null) {
            throw new IOException("Cannot open the destination");
        }
        try (OutputStream out = target; InputStream in = new FileInputStream(source)) {
            byte[] buffer = new byte[COPY_BUFFER_SIZE];
            int read;
            while ((read = in.read(buffer)) > 0) {
                out.write(buffer, 0, read);
            }
        }
    }

    private File cacheContentUri(Uri uri, boolean[] reused) throws IOException {
        long size = -1L;
        long modified = 0L;
        String displayName = "book";
        String[] projection = {
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_SIZE,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED
        };
        try (Cursor cursor = getContext().getContentResolver().query(uri, projection, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                if (!cursor.isNull(0)) displayName = cursor.getString(0);
                if (!cursor.isNull(1)) size = cursor.getLong(1);
                if (!cursor.isNull(2)) modified = cursor.getLong(2);
            }
        } catch (RuntimeException ignored) {
            // Providers without document columns: fall back to always re-copying.
        }

        File dir = new File(getContext().getCacheDir(), STREAM_CACHE_DIR);
        if (!dir.isDirectory() && !dir.mkdirs()) {
            throw new IOException("Cannot create " + dir.getAbsolutePath());
        }
        File cached = new File(dir, sha1(uri.toString()) + "_" + sanitizeFileName(displayName));

        Object newLock = new Object();
        Object existingLock = STREAM_CACHE_LOCKS.putIfAbsent(cached.getName(), newLock);
        synchronized (existingLock != null ? existingLock : newLock) {
            boolean sizeMatches = size >= 0 && cached.length() == size;
            boolean timeMatches = modified <= 0 || cached.lastModified() == modified;
            reused[0] = cached.isFile() && sizeMatches && timeMatches;
            if (!reused[0]) {
                copyIntoCache(uri, cached);
                if (modified > 0) {
                    cached.setLastModified(modified);
                }
                trimStreamCache(dir, cached);
            }
            return cached;
        }
    }

    private void copyIntoCache(Uri uri, File cached) throws IOException {
        File tmp = new File(cached.getParentFile(), cached.getName() + ".part");
        try (InputStream in = getContext().getContentResolver().openInputStream(uri);
             OutputStream out = new FileOutputStream(tmp)) {
            if (in == null) {
                throw new IOException("Cannot open " + uri);
            }
            byte[] buffer = new byte[COPY_BUFFER_SIZE];
            int read;
            while ((read = in.read(buffer)) > 0) {
                out.write(buffer, 0, read);
            }
        } catch (IOException e) {
            tmp.delete();
            throw e;
        }
        if (cached.exists() && !cached.delete()) {
            tmp.delete();
            throw new IOException("Cannot replace " + cached.getAbsolutePath());
        }
        if (!tmp.renameTo(cached)) {
            tmp.delete();
            throw new IOException("Cannot finalize " + cached.getAbsolutePath());
        }
    }

    /** Removes the oldest copies once the cache is too large. Every copy can be made again. */
    private static void trimStreamCache(File dir, File keep) {
        File[] files = dir.listFiles((parent, name) -> !name.endsWith(".part"));
        if (files == null) {
            return;
        }
        long total = 0L;
        for (File file : files) {
            total += file.length();
        }
        Arrays.sort(files, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
        for (File file : files) {
            if (total <= STREAM_CACHE_MAX_BYTES) {
                return;
            }
            long length = file.length();
            if (!file.equals(keep) && file.delete()) {
                total -= length;
            }
        }
    }

    private InputStream openInput(String target) throws IOException {
        if (target.startsWith("content://")) {
            Uri uri = Uri.parse(target);
            takePersistableReadPermission(uri);
            InputStream stream = getContext().getContentResolver().openInputStream(uri);
            if (stream == null) {
                throw new IOException("Cannot open " + target);
            }
            return stream;
        }
        return new FileInputStream(toLocalFile(target));
    }

    private static int readFully(InputStream in, byte[] buffer) throws IOException {
        int total = 0;
        while (total < buffer.length) {
            int read = in.read(buffer, total, buffer.length - total);
            if (read < 0) {
                break;
            }
            total += read;
        }
        return total;
    }

    private static void ensureInside(File root, File candidate) throws IOException {
        String rootPath = root.getCanonicalPath();
        String candidatePath = candidate.getCanonicalPath();
        if (!candidatePath.equals(rootPath) && !candidatePath.startsWith(rootPath + File.separator)) {
            throw new IOException("Destination is outside the app storage");
        }
    }

    private static String sanitizeFileName(String name) {
        String cleaned = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_");
        return cleaned.isEmpty() ? "book" : limitFileName(cleaned);
    }

    /** Shortens a name to what file systems accept (a Cyrillic letter takes two bytes), keeping its extension. */
    private static String limitFileName(String name) {
        if (utf8Length(name) <= MAX_FILE_NAME_BYTES) {
            return name;
        }
        int dot = name.toLowerCase(Locale.ROOT).endsWith(".fb2.zip")
            ? name.length() - ".fb2.zip".length()
            : name.lastIndexOf('.');
        String extension = dot > 0 && name.length() - dot <= 10 ? name.substring(dot) : "";
        int end = name.length() - extension.length();
        while (end > 0 && utf8Length(name.substring(0, end)) + utf8Length(extension) > MAX_FILE_NAME_BYTES) {
            // Whole characters only: half of a surrogate pair is not a valid name.
            end = name.offsetByCodePoints(end, -1);
        }
        return name.substring(0, end) + extension;
    }

    private static int utf8Length(String value) {
        return value.getBytes(StandardCharsets.UTF_8).length;
    }

    private static String sha1(String value) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-1");
            return toHex(digest.digest(value.getBytes("UTF-8")));
        } catch (Exception e) {
            return Integer.toHexString(value.hashCode());
        }
    }

    private static String toHex(byte[] bytes) {
        StringBuilder builder = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            builder.append(String.format(Locale.ROOT, "%02x", b));
        }
        return builder.toString();
    }

    // ---------------------------------------------------------------------------------------
    // 3. PDF cover thumbnails
    // ---------------------------------------------------------------------------------------

    @PluginMethod
    public void generatePdfThumbnail(final PluginCall call) {
        final String target = call.getString("uriOrPath");
        final String bookId = call.getString("bookId");
        final Integer requestedWidth = call.getInt("maxWidth", DEFAULT_THUMBNAIL_WIDTH);
        final int maxWidth = requestedWidth == null || requestedWidth < 16 ? DEFAULT_THUMBNAIL_WIDTH : requestedWidth;
        if (target == null || target.isEmpty() || bookId == null || bookId.isEmpty()) {
            call.reject("uriOrPath and bookId are required");
            return;
        }

        io.execute(() -> {
            try {
                File coversDir = new File(getContext().getFilesDir(), COVERS_DIR);
                if (!coversDir.isDirectory() && !coversDir.mkdirs()) {
                    throw new IOException("Cannot create " + coversDir.getAbsolutePath());
                }
                File output = new File(coversDir, bookId.replaceAll("[^A-Za-z0-9_-]", "_") + ".webp");

                int[] size;
                try {
                    size = renderFirstPage(openPdfDescriptor(target, false), output, maxWidth);
                } catch (IOException | IllegalArgumentException notSeekable) {
                    if (!target.startsWith("content://")) {
                        throw notSeekable;
                    }
                    // Some providers hand out pipes that PdfRenderer cannot seek in: use a local copy.
                    size = renderFirstPage(openPdfDescriptor(target, true), output, maxWidth);
                }

                JSObject result = new JSObject();
                result.put("path", output.getAbsolutePath());
                result.put("width", size[0]);
                result.put("height", size[1]);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("PDF thumbnail failed: " + e.getMessage(), e);
            }
        });
    }

    private ParcelFileDescriptor openPdfDescriptor(String target, boolean forceLocalCopy) throws IOException {
        if (target.startsWith("content://")) {
            Uri uri = Uri.parse(target);
            takePersistableReadPermission(uri);
            if (!forceLocalCopy) {
                ParcelFileDescriptor pfd = getContext().getContentResolver().openFileDescriptor(uri, "r");
                if (pfd == null) {
                    throw new IOException("Cannot open " + target);
                }
                return pfd;
            }
            File cached = cacheContentUri(uri, new boolean[1]);
            return ParcelFileDescriptor.open(cached, ParcelFileDescriptor.MODE_READ_ONLY);
        }
        return ParcelFileDescriptor.open(toLocalFile(target), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    /** Renders page 0 and always releases page, renderer and descriptor. Returns {width, height}. */
    private int[] renderFirstPage(ParcelFileDescriptor pfd, File output, int maxWidth) throws IOException {
        PdfRenderer renderer = null;
        PdfRenderer.Page page = null;
        Bitmap bitmap = null;
        try {
            synchronized (PDF_LOCK) {
                renderer = new PdfRenderer(pfd);
                if (renderer.getPageCount() == 0) {
                    throw new IOException("PDF has no pages");
                }
                page = renderer.openPage(0);

                float scale = maxWidth / (float) Math.max(page.getWidth(), 1);
                int width = Math.max(1, Math.round(page.getWidth() * scale));
                int height = Math.max(1, Math.min(Math.round(page.getHeight() * scale), maxWidth * 4));

                bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
                // PdfRenderer leaves the page transparent; covers need a white paper background.
                bitmap.eraseColor(Color.WHITE);
                page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);

                Bitmap.CompressFormat format = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                    ? Bitmap.CompressFormat.WEBP_LOSSY
                    : Bitmap.CompressFormat.WEBP;
                try (OutputStream out = new FileOutputStream(output)) {
                    if (!bitmap.compress(format, 85, out)) {
                        throw new IOException("Bitmap compression failed");
                    }
                }
                return new int[] { width, height };
            }
        } finally {
            if (page != null) {
                try { page.close(); } catch (Exception ignored) { }
            }
            if (renderer != null) {
                try { renderer.close(); } catch (Exception ignored) { }
            }
            try { pfd.close(); } catch (Exception ignored) { }
            if (bitmap != null) {
                bitmap.recycle();
            }
        }
    }

    // ---------------------------------------------------------------------------------------
    // 4. Storage permissions
    // ---------------------------------------------------------------------------------------

    @PluginMethod
    public void checkStoragePermission(PluginCall call) {
        call.resolve(buildPermissionStatus(false));
    }

    @PluginMethod
    public void requestStoragePermission(PluginCall call) {
        String uriValue = call.getString("uri");
        if (uriValue != null && uriValue.startsWith("content://")) {
            takePersistableReadPermission(Uri.parse(uriValue));
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            if (Environment.isExternalStorageManager()) {
                call.resolve(buildPermissionStatus(false));
                return;
            }
            boolean opened = openAllFilesAccessSettings();
            call.resolve(buildPermissionStatus(opened));
            return;
        }

        if (isLegacyStorageGranted()) {
            call.resolve(buildPermissionStatus(false));
        } else {
            requestPermissionForAlias("legacyStorage", call, "legacyStoragePermissionCallback");
        }
    }

    @PermissionCallback
    private void legacyStoragePermissionCallback(PluginCall call) {
        call.resolve(buildPermissionStatus(true));
    }

    private JSObject buildPermissionStatus(boolean requested) {
        boolean allFilesRequired = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R;
        boolean granted = allFilesRequired ? Environment.isExternalStorageManager() : isLegacyStorageGranted();
        JSObject status = new JSObject();
        status.put("granted", granted);
        status.put("allFilesAccessRequired", allFilesRequired);
        status.put("requested", requested);
        status.put("sdkVersion", Build.VERSION.SDK_INT);
        return status;
    }

    private static boolean isAllFilesAccessGranted() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager();
    }

    private boolean isLegacyStorageGranted() {
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_EXTERNAL_STORAGE)
            == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    private boolean openAllFilesAccessSettings() {
        Context context = getContext();
        try {
            Intent intent = new Intent(
                Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                Uri.parse("package:" + context.getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            return true;
        } catch (Exception primary) {
            try {
                Intent fallback = new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(fallback);
                return true;
            } catch (Exception secondary) {
                return false;
            }
        }
    }

    private void takePersistableReadPermission(Uri uri) {
        try {
            getContext().getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (SecurityException | UnsupportedOperationException ignored) {
            // Not granted as persistable (e.g. the picker did not offer it): access may still work this session.
        }
    }

    // ---------------------------------------------------------------------------------------
    // 5. Hardware volume keys
    // ---------------------------------------------------------------------------------------

    @PluginMethod
    public void setVolumeInterception(PluginCall call) {
        Boolean enabled = call.getBoolean("enabled", false);
        volumeInterceptionEnabled = enabled != null && enabled;
        JSObject result = new JSObject();
        result.put("enabled", volumeInterceptionEnabled);
        call.resolve(result);
    }

    @PluginMethod
    public void isInterceptionEnabled(PluginCall call) {
        JSObject result = new JSObject();
        result.put("enabled", volumeInterceptionEnabled);
        call.resolve(result);
    }

    /** Called from MainActivity.dispatchKeyEvent. Returns true when the event was consumed. */
    public boolean handleVolumeKeyEvent(KeyEvent event) {
        if (!volumeInterceptionEnabled) {
            return false;
        }
        int keyCode = event.getKeyCode();
        if (keyCode != KeyEvent.KEYCODE_VOLUME_UP && keyCode != KeyEvent.KEYCODE_VOLUME_DOWN) {
            return false;
        }

        if (event.getAction() == KeyEvent.ACTION_DOWN) {
            long now = android.os.SystemClock.uptimeMillis();
            if (now - lastVolumeEventAt >= VOLUME_THROTTLE_MS) {
                lastVolumeEventAt = now;
                JSObject data = new JSObject();
                data.put("direction", keyCode == KeyEvent.KEYCODE_VOLUME_UP ? "up" : "down");
                notifyListeners("volumeKeyPressed", data);
            }
        }
        // Consumed (including key-up and repeats) so the system volume UI never appears.
        return true;
    }

    // ---------------------------------------------------------------------------------------
    // 6. Application lifecycle & navigation
    // ---------------------------------------------------------------------------------------

    @PluginMethod
    public void exitApp(final PluginCall call) {
        if (getActivity() == null) {
            call.reject("Activity is not available");
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().moveTaskToBack(true);
                getActivity().finish();
                call.resolve();
            } catch (Exception e) {
                call.reject("Failed to exit app: " + e.getMessage(), e);
            }
        });
    }

    // ---------------------------------------------------------------------------------------
    // Google Translate hand-off
    // ---------------------------------------------------------------------------------------

    private static final String GOOGLE_TRANSLATE_PACKAGE = "com.google.android.apps.translate";

    /**
     * Opens the Google Translate app with {@code text} already in its input box (share intent).
     * Falls back to translate.google.com in the browser when the app is not installed.
     * Resolves with {@code openedIn: "app" | "web"}.
     */
    @PluginMethod
    public void openGoogleTranslate(final PluginCall call) {
        final String text = call.getString("text", "");
        final String targetLang = call.getString("targetLang", "uk");
        if (getActivity() == null) {
            call.reject("Activity is not available");
            return;
        }
        getActivity().runOnUiThread(() -> {
            JSObject ret = new JSObject();
            try {
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_TEXT, text);
                send.setPackage(GOOGLE_TRANSLATE_PACKAGE);
                send.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getActivity().startActivity(send);
                ret.put("openedIn", "app");
                call.resolve(ret);
                return;
            } catch (ActivityNotFoundException notInstalled) {
                // Google Translate app is missing: use the website instead.
            } catch (Exception e) {
                // Any other failure: still try the website.
            }
            try {
                Uri uri = Uri.parse("https://translate.google.com/").buildUpon()
                    .appendQueryParameter("sl", "auto")
                    .appendQueryParameter("tl", targetLang)
                    .appendQueryParameter("text", text)
                    .appendQueryParameter("op", "translate")
                    .build();
                Intent view = new Intent(Intent.ACTION_VIEW, uri);
                view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getActivity().startActivity(view);
                ret.put("openedIn", "web");
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Failed to open Google Translate: " + e.getMessage(), e);
            }
        });
    }

    public void notifyBackButtonPressed() {
        notifyListeners("backButtonPressed", new JSObject(), true);
    }

    // ---------------------------------------------------------------------------------------
    // 7. "Open with" / "Share" intents
    // ---------------------------------------------------------------------------------------

    /** File delivered by an ACTION_VIEW / ACTION_SEND intent, waiting to be consumed by JS. */
    private JSObject pendingOpenFile = null;

    @Override
    public void load() {
        super.load();
        if (getActivity() != null) {
            captureOpenFileIntent(getActivity().getIntent());
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (captureOpenFileIntent(intent)) {
            // Payload is fetched through consumePendingOpenFile so a file is handled exactly once.
            notifyListeners("openFileRequested", new JSObject(), true);
        }
    }

    @PluginMethod
    public void consumePendingOpenFile(PluginCall call) {
        JSObject result = new JSObject();
        synchronized (this) {
            if (pendingOpenFile != null) {
                result.put("file", pendingOpenFile);
                pendingOpenFile = null;
            }
        }
        call.resolve(result);
    }

    private boolean captureOpenFileIntent(Intent intent) {
        if (intent == null) {
            return false;
        }
        Uri uri = null;
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action)) {
            uri = intent.getData();
        } else if (Intent.ACTION_SEND.equals(action)) {
            uri = readStreamExtra(intent);
        }
        if (uri == null) {
            return false;
        }

        JSObject file = describeIncomingUri(uri, intent.getType());
        synchronized (this) {
            pendingOpenFile = file;
        }
        // Prevent re-importing the same file when the activity is recreated (e.g. rotation).
        intent.setAction(Intent.ACTION_MAIN);
        intent.setData(null);
        intent.removeExtra(Intent.EXTRA_STREAM);
        return true;
    }

    @SuppressWarnings("deprecation")
    private static Uri readStreamExtra(Intent intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
        }
        Object extra = intent.getParcelableExtra(Intent.EXTRA_STREAM);
        return extra instanceof Uri ? (Uri) extra : null;
    }

    private JSObject describeIncomingUri(Uri uri, String intentMimeType) {
        String name = null;
        long size = -1L;
        if (ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) {
            String[] projection = { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
            try (Cursor cursor = getContext().getContentResolver().query(uri, projection, null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) {
                    if (!cursor.isNull(0)) name = cursor.getString(0);
                    if (!cursor.isNull(1)) size = cursor.getLong(1);
                }
            } catch (RuntimeException ignored) {
                // Provider without openable columns: fall back to the URI path below.
            }
        } else if (ContentResolver.SCHEME_FILE.equals(uri.getScheme()) && uri.getPath() != null) {
            File local = new File(uri.getPath());
            size = local.length();
        }
        if (name == null || name.isEmpty()) {
            name = uri.getLastPathSegment();
        }
        if (name == null || name.isEmpty()) {
            name = "book";
        }
        name = name.substring(name.lastIndexOf('/') + 1);

        String mimeType = intentMimeType;
        if (mimeType == null || mimeType.isEmpty() || "*/*".equals(mimeType)) {
            try {
                mimeType = getContext().getContentResolver().getType(uri);
            } catch (RuntimeException ignored) {
                mimeType = null;
            }
        }
        // Some providers return a display name without an extension; restore it from the MIME type.
        if (!name.contains(".") && mimeType != null) {
            String extension = extensionForMimeType(mimeType);
            if (extension != null) {
                name = name + "." + extension;
            }
        }

        JSObject file = new JSObject();
        file.put("uri", uri.toString());
        file.put("name", name);
        file.put("size", size);
        file.put("mimeType", mimeType == null ? "" : mimeType);
        return file;
    }

    private static String extensionForMimeType(String mimeType) {
        switch (mimeType.toLowerCase(Locale.ROOT)) {
            case "application/epub+zip":
                return "epub";
            case "application/pdf":
                return "pdf";
            case "image/vnd.djvu":
            case "image/x-djvu":
            case "image/djvu":
                return "djvu";
            case "application/x-mobipocket-ebook":
                return "mobi";
            case "application/vnd.amazon.ebook":
            case "application/vnd.amazon.mobi8-ebook":
                return "azw3";
            case "application/x-fictionbook+xml":
            case "application/x-fictionbook":
            case "text/fb2+xml":
                return "fb2";
            default:
                return MimeTypeMap.getSingleton().getExtensionFromMimeType(mimeType);
        }
    }
}
