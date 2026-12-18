package com.veena.music;

import android.util.Base64;
import android.util.Log;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

@CapacitorPlugin(name = "OfflineFiles")
public class OfflineFilesPlugin extends Plugin {
    private static final String MODEL = "umxhq-vocals-v1";
    private static final long SIZE = 35623512L;
    private static final String HASH = "f27742bb52b24cb039614dc76d0764e279df3eb2a9d6daa82c6daee3369ec747";
    private final ExecutorService files = Executors.newSingleThreadExecutor();
    private final ExecutorService network = Executors.newSingleThreadExecutor();

    private boolean supportsPureVoice() {
        android.app.ActivityManager manager = getContext().getSystemService(android.app.ActivityManager.class);
        if (manager == null) return false;
        android.app.ActivityManager.MemoryInfo info = new android.app.ActivityManager.MemoryInfo();
        manager.getMemoryInfo(info);
        long marketed = android.os.Build.VERSION.SDK_INT >= 34 ? info.advertisedMem : 0L;
        return KaraokeMemory.supported(marketed, info.totalMem, manager.isLowRamDevice(), android.os.Process.is64Bit());
    }

    @PluginMethod public void karaokeCapability(PluginCall call) {
        JSObject result = new JSObject();
        boolean supported = supportsPureVoice();
        result.put("supported", supported);
        call.resolve(result);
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

    private File target(String key) throws Exception {
        boolean model = MODEL.equals(key);
        File dir = new File(getContext().getNoBackupFilesDir(), model ? "purevoice" : "songs");
        if (!dir.isDirectory() && !dir.mkdirs() && !dir.isDirectory()) throw new IOException("Storage unavailable");
        if (model) return new File(dir, MODEL + ".onnx");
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
                if (MODEL.equals(key) && !"delete".equals(call.getString("op")) && !supportsPureVoice())
                    throw new IOException("Unsupported device");
                File dest = target(key);
                File part = new File(dest + ".part");
                JSObject result = new JSObject();
                switch (call.getString("op", "")) {
                    case "stat":
                        if (dest.isFile() && dest.length() > 0 &&
                            (!MODEL.equals(key) || (dest.length() == SIZE && HASH.equals(digest(dest))))) {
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
                            publish(part, dest, MODEL.equals(key) ? SIZE : call.getData().optLong("size", 0L),
                                MODEL.equals(key) ? HASH : call.getString("hash"));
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

    @PluginMethod public void installModel(PluginCall call) {
        network.execute(() -> {
            try {
                if (!supportsPureVoice()) throw new IOException("Unsupported device");
                File dest = target(MODEL);
                File part = new File(dest + ".download");
                Exception failure = null;
                for (String host : new String[]{"huggingface.co", "hf-mirror.com"}) {
                    HttpURLConnection connection = null;
                    try {
                        if (part.length() >= SIZE) part.delete();
                        long offset = part.length();
                        connection = (HttpURLConnection) new URL("https://" + host + "/MixDirective/open-unmix-umxhq-vocals-onnx/resolve/main/model.onnx").openConnection();
                        connection.setConnectTimeout(15000);
                        connection.setReadTimeout(30000);
                        connection.setRequestProperty("Accept-Encoding", "identity");
                        if (offset > 0) connection.setRequestProperty("Range", "bytes=" + offset + "-");
                        int code = connection.getResponseCode();
                        if (code == 200) offset = 0;
                        else if (code != 206 || !String.valueOf(connection.getHeaderField("Content-Range")).startsWith("bytes " + offset + "-"))
                            throw new IOException("Model HTTP " + code);
                        try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(part, offset > 0)) {
                            byte[] buf = new byte[65536];
                            int count, last = -1;
                            while ((count = in.read(buf)) != -1) {
                                offset += count;
                                if (offset > SIZE) throw new IOException("Unexpected model size");
                                out.write(buf, 0, count);
                                int percent = (int)(offset * 99 / SIZE);
                                if (percent != last) {
                                    JSObject event = new JSObject();
                                    event.put("progress", percent);
                                    notifyListeners("modelProgress", event);
                                    last = percent;
                                }
                            }
                            out.getFD().sync();
                        }
                        if (offset < SIZE) throw new IOException("Incomplete model");
                        publish(part, dest, SIZE, HASH);
                        new File(dest.getParentFile(), "kim-vocal-2-v1.onnx").delete();
                        call.resolve();
                        return;
                    } catch (Exception e) { failure = e; }
                    finally { if (connection != null) connection.disconnect(); }
                }
                call.reject("PureVoice download failed: " + failure.getMessage(), failure);
            } catch (Exception e) { call.reject("Cannot install PureVoice", e); }
        });
    }

    @Override protected void handleOnDestroy() {
        files.shutdown();
        network.shutdownNow();
        super.handleOnDestroy();
    }
}
