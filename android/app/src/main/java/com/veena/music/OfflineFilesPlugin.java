package com.veena.music;

import android.util.Base64;
import android.util.Log;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

@CapacitorPlugin(name = "OfflineFiles")
public class OfflineFilesPlugin extends Plugin {
    private final ExecutorService files = Executors.newSingleThreadExecutor();

    @Override public void load() {
        // Retire the old separation pack, including interrupted installs.
        files.execute(() -> {
            File dir = new File(getContext().getNoBackupFilesDir(), "purevoice");
            File[] legacy = dir.listFiles();
            if (legacy == null) return;
            for (File file : legacy) {
                if (file.getName().matches(".+[.]onnx([.](part|download))?") && !file.delete())
                    Log.w("VeenaStorage", "Could not remove retired model");
            }
            if (!dir.delete()) Log.d("VeenaStorage", "Legacy directory retained");
        });
    }

    private static String hex(byte[] bytes) {
        StringBuilder value = new StringBuilder();
        for (byte b : bytes) value.append(String.format(java.util.Locale.ROOT, "%02x", b & 255));
        return value.toString();
    }

    private static String digest(File file) throws Exception {
        MessageDigest hash = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(file)) {
            byte[] buf = new byte[65536];
            int count;
            while ((count = in.read(buf)) != -1) hash.update(buf, 0, count);
        }
        return hex(hash.digest());
    }

    private File target(String key) throws Exception {return songFile(getContext(),key);}
    static File songFile(android.content.Context context,String key) throws Exception {
        File dir = new File(context.getNoBackupFilesDir(), "songs");
        if (!dir.isDirectory() && !dir.mkdirs() && !dir.isDirectory()) throw new IOException("Storage unavailable");
        if (key == null || !key.startsWith("song:")) throw new IOException("Invalid file key");
        return new File(dir, hex(MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8))) + ".audio");
    }

    private void publish(File part, File dest, long size, String hash) throws Exception {
        if (size <= 0 || part.length() != size || !digest(part).equals(hash)) {
            part.delete();
            throw new IOException("File verification failed");
        }
        android.system.Os.rename(part.getPath(), dest.getPath());
        Log.i("VeenaStorage", "Verified " + dest.getParentFile().getName() + " bytes=" + size);
    }

    @PluginMethod public void file(PluginCall call) {
        files.execute(() -> {
            try {
                String key = call.getString("key");
                File dest = target(key);
                File part = new File(dest + ".part");
                JSObject result = new JSObject();
                switch (call.getString("op", "")) {
                    case "stat":
                        if (dest.isFile() && dest.length() > 0) {
                            result.put("exists", true);
                            result.put("size", dest.length());
                        }
                        break;
                    case "read":
                        try (RandomAccessFile input = new RandomAccessFile(dest, "r")) {
                            long start = call.getData().optLong("offset", -1L);
                            if (start < 0 || start >= input.length()) throw new IOException("Invalid read");
                            input.seek(start);
                            byte[] chunk = new byte[(int)Math.min(384 * 1024, input.length() - start)];
                            input.readFully(chunk);
                            result.put("data", Base64.encodeToString(chunk, Base64.NO_WRAP));
                            if (input.getFilePointer() == input.length())
                                Log.i("VeenaStorage", "Read " + dest.getParentFile().getName() + " bytes=" + input.length());
                        }
                        break;
                    case "write":
                        long offset = call.getData().optLong("offset", -1L);
                        if (offset < 0 || (offset != 0 && offset != part.length())) throw new IOException("Invalid offset");
                        byte[] data = Base64.decode(call.getString("data"), Base64.DEFAULT);
                        try (FileOutputStream out = new FileOutputStream(part, offset > 0)) {
                            out.write(data);
                            if (call.getBoolean("last", false)) out.getFD().sync();
                        }
                        if (call.getBoolean("last", false)) {
                            publish(part, dest, call.getData().optLong("size", 0L),
                                call.getString("hash"));
                        }
                        break;
                    case "delete":
                        for (File f : new File[]{dest, part, new File(dest + ".download")})
                            if (f.exists() && !f.delete()) throw new IOException("Cannot remove file");
                        break;
                    default: throw new IOException("Invalid operation");
                }
                call.resolve(result);
            } catch (Exception e) { call.reject("Local storage: " + e.getMessage(), e); }
        });
    }

    @Override protected void handleOnDestroy() {
        files.shutdown();
        super.handleOnDestroy();
    }
}
