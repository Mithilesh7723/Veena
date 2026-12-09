package com.veena.music;

import android.content.ContentUris;
import android.content.Context;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.util.Size;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SNIHostName;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * Embedded HTTP + RFC 6455 WebSocket Server for VEENA Party Mode.
 * Enables zero-setup, standalone Wi-Fi / Hotspot audio synchronization.
 * Serves static web player assets from assets/public and relays sync events.
 */
public class PartyServer {

    private static final String TAG = "VeenaPartyServer";
    public static final int DEFAULT_PORT = 8765;
    public static final int UDP_DISCOVERY_PORT = 8766;
    private static final String WS_MAGIC_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

    private final Context context;
    private ServerSocket serverSocket;
    private DatagramSocket udpSocket;
    private volatile boolean udpRunning = false;
    private ExecutorService threadPool;
    private ScheduledExecutorService barrierScheduler;
    private volatile boolean running = false;

    public interface DiscoveryCallback {
        void onResult(boolean found, String hostIp, String hostName);
    }

    // Room management: roomCode -> Room
    private final Map<String, Room> rooms = new ConcurrentHashMap<>();

    public static class Peer {
        public final String id;
        public final Socket socket;
        public final OutputStream out;
        public String name = "Peer";
        public boolean isHost = false;
        public long lagMs = 0;
        public volatile boolean closed = false;

        public Peer(String id, Socket socket, OutputStream out) {
            this.id = id;
            this.socket = socket;
            this.out = out;
        }

        public synchronized void sendWsText(String text) {
            if (closed || socket.isClosed()) return;
            try {
                byte[] payload = text.getBytes(StandardCharsets.UTF_8);
                ByteArrayOutputStream frame = new ByteArrayOutputStream();
                frame.write(0x81); // FIN + opcode 1 (text)
                if (payload.length <= 125) {
                    frame.write(payload.length);
                } else if (payload.length <= 65535) {
                    frame.write(126);
                    frame.write((payload.length >> 8) & 0xFF);
                    frame.write(payload.length & 0xFF);
                } else {
                    frame.write(127);
                    for (int i = 7; i >= 0; i--) {
                        frame.write((int) ((payload.length >> (8 * i)) & 0xFF));
                    }
                }
                frame.write(payload);
                out.write(frame.toByteArray());
                out.flush();
            } catch (Exception e) {
                close();
            }
        }

        public synchronized void sendWsPong(byte[] payload) {
            if (closed || socket.isClosed()) return;
            try {
                int len = payload != null ? Math.min(payload.length, 125) : 0;
                byte[] frame = new byte[2 + len];
                frame[0] = (byte) 0x8A; // FIN + opcode 0xA (Pong)
                frame[1] = (byte) len;
                if (len > 0) {
                    System.arraycopy(payload, 0, frame, 2, len);
                }
                out.write(frame);
                out.flush();
            } catch (Exception e) {
                close();
            }
        }

        public synchronized void sendWsPing() {
            if (closed || socket.isClosed()) return;
            try {
                out.write(new byte[]{(byte) 0x89, 0x00});
                out.flush();
            } catch (Exception e) {
                close();
            }
        }

        public synchronized void sendWsClose(int statusCode) {
            if (closed || socket.isClosed()) return;
            try {
                byte[] frame = new byte[]{
                        (byte) 0x88,
                        0x02,
                        (byte) ((statusCode >> 8) & 0xFF),
                        (byte) (statusCode & 0xFF)
                };
                out.write(frame);
                out.flush();
            } catch (Exception ignored) {
            } finally {
                close();
            }
        }

        public void close() {
            closed = true;
            try {
                socket.close();
            } catch (Exception ignored) {}
        }
    }

    public static class BarrierState {
        public final String id;
        public final JSONObject track;
        public final int queueIndex;
        public final double position;
        public final Set<String> readyPeers = new HashSet<>();
        public long maxLeadMs = 140L;
        public ScheduledFuture<?> timeoutFuture;

        public BarrierState(String id, JSONObject track, int queueIndex, double position) {
            this.id = id;
            this.track = track;
            this.queueIndex = queueIndex;
            this.position = position;
        }
    }

    public static class Room {
        public final Object lock = new Object();
        public final String code;
        public volatile Peer host;
        public final Map<String, Peer> peers = new ConcurrentHashMap<>();
        public volatile String currentPlaybackMsg = null;
        public volatile boolean djDemocracy = false;
        public volatile JSONArray queue = new JSONArray();
        public volatile int currentTrackIndex = 0;
        public volatile JSONObject currentTrack = null;
        public volatile boolean isPlaying = false;
        public volatile double position = 0;
        public volatile long anchorServerTime = 0;
        public volatile long generation = 1L;
        public volatile long lastActionTime = 0;
        public BarrierState activeBarrier = null;

        public Room(String code) {
            this.code = code;
        }

        public void broadcast(String text, Peer exclude) {
            List<Peer> snapshot = new ArrayList<>(peers.values());
            for (Peer p : snapshot) {
                if (p != exclude && !p.closed) {
                    p.sendWsText(text);
                }
            }
        }
    }

    public PartyServer(Context context) {
        this.context = context.getApplicationContext();
    }

    public synchronized boolean start(int port) {
        if (isRunning()) {
            Log.i(TAG, "Veena Party Server is already running on port " + port);
            return true;
        }
        try {
            if (serverSocket != null) {
                try {
                    serverSocket.close();
                } catch (Exception ignored) {}
                serverSocket = null;
            }
            serverSocket = new ServerSocket();
            serverSocket.setReuseAddress(true);
            serverSocket.bind(new java.net.InetSocketAddress("0.0.0.0", port), 50);
            if (threadPool == null || threadPool.isShutdown()) {
                threadPool = new ThreadPoolExecutor(
                        8,
                        96,
                        60L,
                        TimeUnit.SECONDS,
                        new SynchronousQueue<>(),
                        new ThreadPoolExecutor.AbortPolicy()
                );
            }
            if (barrierScheduler == null || barrierScheduler.isShutdown()) {
                barrierScheduler = Executors.newScheduledThreadPool(2);
            }
            running = true;

            threadPool.execute(this::acceptLoop);
            threadPool.execute(this::startUdpListener);
            Log.i(TAG, "Veena Party Server listening on 0.0.0.0:" + port);
            return true;
        } catch (Exception e) {
            Log.e(TAG, "Failed to start Party Server on port " + port, e);
            stop();
            return false;
        }
    }

    private void startUdpListener() {
        try {
            if (udpSocket != null) {
                try { udpSocket.close(); } catch (Exception ignored) {}
            }
            udpSocket = new DatagramSocket(null);
            udpSocket.setReuseAddress(true);
            udpSocket.bind(new InetSocketAddress("0.0.0.0", UDP_DISCOVERY_PORT));
            udpRunning = true;

            byte[] buf = new byte[1024];
            while (running && udpRunning && udpSocket != null && !udpSocket.isClosed()) {
                DatagramPacket packet = new DatagramPacket(buf, buf.length);
                udpSocket.receive(packet);
                String msg = new String(packet.getData(), 0, packet.getLength(), StandardCharsets.UTF_8).trim();
                if (msg.startsWith("VEENA_QUERY:")) {
                    String code = msg.substring("VEENA_QUERY:".length()).trim();
                    Room room = rooms.get(code);
                    if (room != null && room.host != null && !room.host.closed) {
                        String localIp = getLocalWifiIp();
                        String reply = "VEENA_REPLY:" + code + ":" + localIp + ":" + DEFAULT_PORT + ":" + (room.host.name != null ? room.host.name : "Host");
                        byte[] replyBytes = reply.getBytes(StandardCharsets.UTF_8);
                        DatagramPacket replyPacket = new DatagramPacket(replyBytes, replyBytes.length, packet.getAddress(), packet.getPort());
                        udpSocket.send(replyPacket);
                    }
                }
            }
        } catch (Exception ignored) {
        } finally {
            udpRunning = false;
            if (udpSocket != null) {
                try { udpSocket.close(); } catch (Exception ignored) {}
                udpSocket = null;
            }
        }
    }

    public synchronized void stop() {
        running = false;
        udpRunning = false;
        if (udpSocket != null) {
            try {
                udpSocket.close();
            } catch (Exception ignored) {}
            udpSocket = null;
        }
        if (serverSocket != null) {
            try {
                serverSocket.close();
            } catch (Exception ignored) {}
            serverSocket = null;
        }
        for (Room r : rooms.values()) {
            synchronized (r.lock) {
                if (r.activeBarrier != null && r.activeBarrier.timeoutFuture != null) {
                    r.activeBarrier.timeoutFuture.cancel(false);
                    r.activeBarrier = null;
                }
            }
            for (Peer p : r.peers.values()) {
                p.close();
            }
        }
        rooms.clear();
        if (barrierScheduler != null) {
            barrierScheduler.shutdownNow();
            barrierScheduler = null;
        }
        if (threadPool != null) {
            threadPool.shutdownNow();
            threadPool = null;
        }
        Log.i(TAG, "Veena Party Server stopped");
    }

    public boolean isRunning() {
        return running && serverSocket != null && !serverSocket.isClosed();
    }

    private void acceptLoop() {
        while (running && serverSocket != null && !serverSocket.isClosed()) {
            try {
                final Socket client = serverSocket.accept();
                client.setTcpNoDelay(true);
                if (threadPool != null && !threadPool.isShutdown()) {
                    try {
                        threadPool.execute(() -> handleConnection(client));
                    } catch (Exception rejected) {
                        try { client.close(); } catch (Exception ignored) {}
                    }
                } else {
                    try { client.close(); } catch (Exception ignored) {}
                }
            } catch (Exception e) {
                if (!running) break;
                Log.w(TAG, "Accept error: " + e.getMessage());
            }
        }
    }

    private void handleConnection(Socket client) {
        try {
            client.setSoTimeout(10000);
            InputStream in = new BufferedInputStream(client.getInputStream(), 8192);
            OutputStream out = client.getOutputStream();

            // Read raw HTTP headers until \r\n\r\n
            ByteArrayOutputStream headerBuf = new ByteArrayOutputStream();
            int b;
            int match = 0;
            byte[] endPattern = new byte[]{'\r', '\n', '\r', '\n'};
            boolean headerTooLarge = false;

            while ((b = in.read()) != -1) {
                headerBuf.write(b);
                if (b == endPattern[match]) {
                    match++;
                    if (match == endPattern.length) break;
                } else {
                    match = (b == endPattern[0]) ? 1 : 0;
                }
                if (headerBuf.size() > 16384) {
                    headerTooLarge = true;
                    break;
                }
            }

            if (headerTooLarge) {
                String resp = "HTTP/1.1 431 Request Header Fields Too Large\r\nConnection: close\r\n\r\n";
                out.write(resp.getBytes(StandardCharsets.UTF_8));
                out.flush();
                client.close();
                return;
            }

            if (headerBuf.size() == 0) {
                client.close();
                return;
            }

            String headerText = new String(headerBuf.toByteArray(), StandardCharsets.UTF_8);
            String[] lines = headerText.split("\r\n");
            if (lines.length == 0) {
                client.close();
                return;
            }

            String requestLine = lines[0];
            String[] reqParts = requestLine.split(" ");
            if (reqParts.length < 2) {
                String resp = "HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n";
                out.write(resp.getBytes(StandardCharsets.UTF_8));
                out.flush();
                client.close();
                return;
            }
            String method = reqParts[0];
            String path = reqParts[1];

            // Parse headers
            Map<String, String> headers = new ConcurrentHashMap<>();
            for (int i = 1; i < lines.length; i++) {
                int colon = lines[i].indexOf(':');
                if (colon != -1) {
                    headers.put(lines[i].substring(0, colon).trim().toLowerCase(),
                                lines[i].substring(colon + 1).trim());
                }
            }

            // Check for WebSocket upgrade
            String upgrade = headers.get("upgrade");
            String wsKey = headers.get("sec-websocket-key");

            if ("websocket".equalsIgnoreCase(upgrade) && wsKey != null && !wsKey.isEmpty()) {
                client.setSoTimeout(30000);
                handleWebSocket(client, in, out, wsKey);
            } else {
                handleHttpRequest(method, path, headers, out);
                client.close();
            }
        } catch (Exception e) {
            try { client.close(); } catch (Exception ignored) {}
        }
    }

    private void handleHttpRequest(String method, String url, Map<String, String> headers, OutputStream out) throws IOException {
        if ("OPTIONS".equalsIgnoreCase(method)) {
            String resp = "HTTP/1.1 204 No Content\r\n" +
                          "Access-Control-Allow-Origin: *\r\n" +
                          "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n" +
                          "Access-Control-Allow-Headers: Content-Type, Range\r\n\r\n";
            out.write(resp.getBytes(StandardCharsets.UTF_8));
            out.flush();
            return;
        }

        if (url.startsWith("/local-audio") || url.startsWith("/api/party/stream")) {
            String reqId = getQueryParam(url, "id");
            if (reqId == null || reqId.isEmpty()) reqId = getQueryParam(url, "trackId");
            if (!isTrackSharedInAnyRoom(reqId)) {
                sendForbidden(out);
                return;
            }
            serveLocalAudio(context, url, headers, out);
            return;
        }

        if (url.startsWith("/local-art")) {
            String reqId = getQueryParam(url, "id");
            if (!isTrackSharedInAnyRoom(reqId)) {
                sendForbidden(out);
                return;
            }
            serveLocalArt(context, url, out);
            return;
        }

        if (url.startsWith("/api/saavn")) {
            String langQuery = getQueryParam(url, "lang");
            String langHeader = headers.get("x-saavn-lang");
            String langVal = (langQuery != null && !langQuery.isEmpty())
                    ? langQuery
                    : (langHeader != null && !langHeader.isEmpty() ? langHeader : "english,hindi,punjabi");
            String qs = buildForwardedSaavnQuery(url);
            String cookieVal;
            try {
                cookieVal = "L=" + java.net.URLEncoder.encode(langVal, "UTF-8") + "; DL=english";
            } catch (Exception e) {
                cookieVal = "L=english%2Chindi%2Cpunjabi; DL=english";
            }
            proxyRemoteGet("https://www.jiosaavn.com/api.php" + qs, "https://www.jiosaavn.com/", cookieVal, out);
            return;
        }

        if (url.startsWith("/api/innertube/search")) {
            String qParam = getQueryParam(url, "q");
            handleInnerTubeSearchProxy(qParam, out);
            return;
        }

        if (url.startsWith("/api/innertube/stream")) {
            serveInnerTubeStream(url, headers, out);
            return;
        }

        if (url.startsWith("/api/import-playlist")) {
            serveImportPlaylist(url, out);
            return;
        }

        if (url.startsWith("/api/suggest")) {
            String qParam = getQueryParam(url, "q");
            String target = "https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&q="
                    + java.net.URLEncoder.encode(qParam != null ? qParam : "", "UTF-8");
            proxyRemoteGet(target, "https://www.youtube.com/", null, out);
            return;
        }

        if (url.startsWith("/ping")) {
            byte[] body = "{\"status\":\"ok\",\"server\":\"veena_party\"}".getBytes(StandardCharsets.UTF_8);
            String resp = "HTTP/1.1 200 OK\r\n" +
                          "Content-Type: application/json\r\n" +
                          "Access-Control-Allow-Origin: *\r\n" +
                          "Content-Length: " + body.length + "\r\n" +
                          "Connection: close\r\n\r\n";
            out.write(resp.getBytes(StandardCharsets.UTF_8));
            out.write(body);
            out.flush();
            return;
        }

        if (url.startsWith("/api/party/room")) {
            String code = "";
            int q = url.indexOf('?');
            if (q != -1) {
                String qs = url.substring(q + 1);
                for (String param : qs.split("&")) {
                    String[] kv = param.split("=");
                    if (kv.length == 2 && "code".equalsIgnoreCase(kv[0])) {
                        code = kv[1].trim();
                        break;
                    }
                }
            }

            Room room = rooms.get(code);
            boolean found = room != null && room.host != null && !room.host.closed;

            JSONObject res = new JSONObject();
            try {
                res.put("status", found ? "ok" : "error");
                res.put("found", found);
                res.put("code", code);
                if (found) {
                    res.put("hostName", room.host.name != null ? room.host.name : "Host");
                } else {
                    res.put("message", "Room not found or host inactive");
                }
            } catch (Exception ignored) {}

            byte[] body = res.toString().getBytes(StandardCharsets.UTF_8);
            String statusLine = found ? "HTTP/1.1 200 OK\r\n" : "HTTP/1.1 404 Not Found\r\n";
            String resp = statusLine +
                          "Content-Type: application/json\r\n" +
                          "Access-Control-Allow-Origin: *\r\n" +
                          "Content-Length: " + body.length + "\r\n" +
                          "Connection: close\r\n\r\n";
            out.write(resp.getBytes(StandardCharsets.UTF_8));
            out.write(body);
            out.flush();
            return;
        }

        // Clean query string & prevent asset path traversal
        String path = url;
        int q = path.indexOf('?');
        if (q != -1) {
            path = path.substring(0, q);
        }
        try {
            path = URLDecoder.decode(path, "UTF-8");
        } catch (Exception ignored) {}
        if (path.indexOf('\0') != -1 || path.contains("\\") || path.contains("..")) {
            send404(out);
            return;
        }
        if (path.isEmpty() || path.equals("/")) {
            path = "/index.html";
        }

        String assetPath = "public" + (path.startsWith("/") ? path : "/" + path);
        byte[] content = loadAsset(assetPath);
        if (content == null && !path.contains(".")) {
            // SPA fallback
            assetPath = "public/index.html";
            content = loadAsset(assetPath);
        }

        if (content != null) {
            String mime = getMimeType(assetPath);
            String resp = "HTTP/1.1 200 OK\r\n" +
                          "Content-Type: " + mime + "\r\n" +
                          "Content-Length: " + content.length + "\r\n" +
                          "Access-Control-Allow-Origin: *\r\n" +
                          (mime.startsWith("text/html") ? "Cache-Control: no-cache\r\n" : "Cache-Control: public, max-age=86400\r\n") +
                          "Connection: close\r\n\r\n";
            out.write(resp.getBytes(StandardCharsets.UTF_8));
            out.write(content);
            out.flush();
        } else {
            byte[] notFound = "Not Found".getBytes(StandardCharsets.UTF_8);
            String resp = "HTTP/1.1 404 Not Found\r\n" +
                          "Content-Type: text/plain\r\n" +
                          "Access-Control-Allow-Origin: *\r\n" +
                          "Content-Length: " + notFound.length + "\r\n" +
                          "Connection: close\r\n\r\n";
            out.write(resp.getBytes(StandardCharsets.UTF_8));
            out.write(notFound);
            out.flush();
        }
    }

    private byte[] loadAsset(String path) {
        try (InputStream is = context.getAssets().open(path)) {
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] data = new byte[8192];
            int nRead;
            while ((nRead = is.read(data, 0, data.length)) != -1) {
                buffer.write(data, 0, nRead);
            }
            return buffer.toByteArray();
        } catch (Exception e) {
            return null;
        }
    }

    private String getMimeType(String path) {
        String lower = path.toLowerCase();
        if (lower.endsWith(".html")) return "text/html; charset=utf-8";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".json")) return "application/json; charset=utf-8";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".ico")) return "image/x-icon";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".wasm")) return "application/wasm";
        return "application/octet-stream";
    }

    private void proxyRemoteGet(String targetUrl, String referer, String cookie, OutputStream out) throws IOException {
        HttpURLConnection conn = null;
        boolean headersSent = false;
        try {
            URL u = new URL(targetUrl);
            conn = (HttpURLConnection) u.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(8000);
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36");
            conn.setRequestProperty("Accept", "application/json, text/plain, */*");
            if (referer != null) conn.setRequestProperty("Referer", referer);
            if (cookie != null) conn.setRequestProperty("Cookie", cookie);

            int status = conn.getResponseCode();
            InputStream is = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            if (is != null) {
                try (InputStream src = is) {
                    byte[] buf = new byte[8192];
                    int n;
                    int total = 0;
                    final int maxProxyBytes = 4 * 1024 * 1024;
                    while ((n = src.read(buf)) != -1) {
                        total += n;
                        if (total > maxProxyBytes) break;
                        baos.write(buf, 0, n);
                    }
                }
            }
            byte[] body = baos.toByteArray();
            String cacheHeader = (status >= 200 && status < 300)
                    ? "Cache-Control: public, max-age=120\r\n"
                    : "Cache-Control: no-store\r\n";
            String statusText = status >= 400 ? "Upstream Error" : "OK";
            String resp = "HTTP/1.1 " + status + " " + statusText + "\r\n" +
                          "Content-Type: application/json; charset=utf-8\r\n" +
                          "Access-Control-Allow-Origin: *\r\n" +
                          cacheHeader +
                          "Content-Length: " + body.length + "\r\n" +
                          "Connection: close\r\n\r\n";
            out.write(resp.getBytes(StandardCharsets.UTF_8));
            headersSent = true;
            out.write(body);
            out.flush();
        } catch (Exception e) {
            if (!headersSent) {
                byte[] err = "{\"error\":\"proxy_failed\"}".getBytes(StandardCharsets.UTF_8);
                String resp = "HTTP/1.1 502 Bad Gateway\r\n" +
                              "Content-Type: application/json\r\n" +
                              "Access-Control-Allow-Origin: *\r\n" +
                              "Content-Length: " + err.length + "\r\n" +
                              "Connection: close\r\n\r\n";
                out.write(resp.getBytes(StandardCharsets.UTF_8));
                out.write(err);
                out.flush();
            }
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void releaseBarrier(Room room, String barrierId) {
        if (room == null) return;
        JSONObject payload = null;
        synchronized (room.lock) {
            if (room.activeBarrier == null || (barrierId != null && !barrierId.equals(room.activeBarrier.id))) {
                return;
            }
            BarrierState b = room.activeBarrier;
            room.activeBarrier = null;
            if (b.timeoutFuture != null) {
                b.timeoutFuture.cancel(false);
                b.timeoutFuture = null;
            }
            long now = System.currentTimeMillis();
            long leadMs = Math.min(750L, Math.max(550L, b.maxLeadMs));
            long scheduledAt = now + leadMs;

            room.isPlaying = true;
            room.position = b.position;
            room.anchorServerTime = scheduledAt;
            room.generation++;
            room.lastActionTime = now;

            try {
                payload = new JSONObject();
                payload.put("type", "sync_play");
                payload.put("barrierId", b.id);
                payload.put("track", b.track);
                payload.put("queueIndex", b.queueIndex);
                payload.put("position", b.position);
                payload.put("scheduledAt", scheduledAt);
                payload.put("serverTime", now);
                payload.put("generation", room.generation);
            } catch (Exception ignored) {
                payload = null;
            }
        }
        if (payload != null) {
            room.broadcast(payload.toString(), null);
        }
    }

    private void maybeReleaseBarrier(Room room) {
        String idToRelease = null;
        synchronized (room.lock) {
            BarrierState b = room.activeBarrier;
            if (b == null) return;
            for (Peer p : room.peers.values()) {
                if (!p.closed && !b.readyPeers.contains(p.id)) {
                    return;
                }
            }
            idToRelease = b.id;
        }
        releaseBarrier(room, idToRelease);
    }

    private void handleWebSocket(Socket client, InputStream in, OutputStream out, String wsKey) {
        Peer peer = null;
        Room currentRoom = null;
        try {
            client.setKeepAlive(true);
            client.setTcpNoDelay(true);
            // Handshake
            String acceptKey = Base64.encodeToString(
                    MessageDigest.getInstance("SHA-1").digest((wsKey + WS_MAGIC_GUID).getBytes(StandardCharsets.UTF_8)),
                    Base64.NO_WRAP
            );
            String response = "HTTP/1.1 101 Switching Protocols\r\n" +
                              "Upgrade: websocket\r\n" +
                              "Connection: Upgrade\r\n" +
                              "Sec-WebSocket-Accept: " + acceptKey + "\r\n\r\n";
            out.write(response.getBytes(StandardCharsets.UTF_8));
            out.flush();

            String peerId = UUID.randomUUID().toString().substring(0, 8);
            peer = new Peer(peerId, client, out);

            // RFC 6455 fragmented message reassembly buffer
            ByteArrayOutputStream fragmentBuf = null;
            int fragmentOpcode = 0;
            boolean awaitingPong = false;

            // Frame reading loop
            while (running && !peer.closed && !client.isClosed()) {
                int b0;
                try {
                    b0 = in.read();
                } catch (SocketTimeoutException timeoutEx) {
                    if (!awaitingPong) {
                        awaitingPong = true;
                        peer.sendWsPing();
                        continue;
                    }
                    Log.w(TAG, "Closing stale half-open peer " + peer.id);
                    break;
                }
                if (b0 == -1) break;
                awaitingPong = false;

                boolean fin = (b0 & 0x80) != 0;
                int opcode = b0 & 0x0F;

                int b1 = in.read();
                if (b1 == -1) break;
                boolean masked = (b1 & 0x80) != 0;
                long len = b1 & 0x7F;

                if (!masked) {
                    peer.sendWsClose(1002);
                    break;
                }

                if (len == 126) {
                    int h = in.read();
                    int l = in.read();
                    if (h == -1 || l == -1) break;
                    len = ((h & 0xFF) << 8) | (l & 0xFF);
                } else if (len == 127) {
                    byte[] lb = new byte[8];
                    readFully(in, lb);
                    len = 0;
                    for (int i = 0; i < 8; i++) {
                        len = (len << 8) | (lb[i] & 0xFF);
                    }
                }

                // Control frames MUST NOT be fragmented and payload MUST be <= 125 bytes per RFC 6455
                if (opcode >= 0x8 && (!fin || len < 0 || len > 125)) {
                    peer.sendWsClose(1002);
                    break;
                }

                if (len < 0 || len > 16L * 1024L * 1024L) {
                    Log.w(TAG, "Rejecting oversized WS frame: " + len);
                    peer.sendWsClose(1009);
                    break;
                }

                byte[] mask = new byte[4];
                readFully(in, mask);

                byte[] payload = new byte[(int) len];
                readFully(in, payload);

                for (int i = 0; i < payload.length; i++) {
                    payload[i] ^= mask[i % 4];
                }

                if (opcode == 0x8) {
                    // Close frame -> echo RFC 6455 close response cleanly
                    peer.sendWsClose(1000);
                    break;
                } else if (opcode == 0x9) {
                    // Ping -> echo payload in Pong
                    peer.sendWsPong(payload);
                } else if (opcode == 0xA) {
                    // Pong -> keepalive ack
                    continue;
                } else if (opcode == 0x2) {
                    // Binary frames unsupported -> reject without buffering
                    peer.sendWsClose(1003);
                    break;
                } else if (opcode == 0x0 || opcode == 0x1) {
                    byte[] completePayload = null;
                    int effectiveOpcode = opcode;

                    if (opcode == 0x0) {
                        if (fragmentBuf == null) {
                            peer.sendWsClose(1002);
                            break;
                        }
                        if ((long) fragmentBuf.size() + payload.length > 16L * 1024L * 1024L) {
                            fragmentBuf = null;
                            peer.sendWsClose(1009);
                            break;
                        }
                        fragmentBuf.write(payload);
                        if (!fin) continue;
                        completePayload = fragmentBuf.toByteArray();
                        effectiveOpcode = fragmentOpcode;
                        fragmentBuf = null;
                        fragmentOpcode = 0;
                    } else if (!fin) {
                        if (fragmentBuf != null) {
                            peer.sendWsClose(1002);
                            break;
                        }
                        fragmentBuf = new ByteArrayOutputStream();
                        fragmentBuf.write(payload);
                        fragmentOpcode = opcode;
                        continue;
                    } else {
                        if (fragmentBuf != null) {
                            peer.sendWsClose(1002);
                            break;
                        }
                        completePayload = payload;
                    }

                    if (effectiveOpcode != 0x1 || completePayload == null) {
                        continue;
                    }

                    // Text frame
                    String msgText = new String(completePayload, StandardCharsets.UTF_8);
                    try {
                        JSONObject msg = new JSONObject(msgText);
                        String type = msg.optString("type", "");

                        if ("join".equals(type)) {
                            String code = msg.optString("code", "").trim();
                            String role = msg.optString("role", "guest");
                            String name = msg.optString("name", "Listener");

                            // Remove peer from any prior room if re-joining on same WebSocket
                            if (currentRoom != null && !code.equals(currentRoom.code)) {
                                synchronized (currentRoom.lock) {
                                    currentRoom.peers.remove(peer.id);
                                    if (currentRoom.host == peer) {
                                        currentRoom.host = null;
                                    }
                                }
                            }

                            peer.name = name;
                            peer.isHost = "host".equalsIgnoreCase(role);

                            currentRoom = rooms.get(code);

                            if (!peer.isHost) {
                                // Strict Guest Check: Room must already exist and have an active host
                                if (currentRoom == null || currentRoom.host == null || currentRoom.host.closed) {
                                    JSONObject err = new JSONObject();
                                    err.put("type", "error");
                                    err.put("code", "ROOM_NOT_FOUND");
                                    err.put("message", "No active party found with code " + code + ". Make sure you are on the same Wi-Fi or Host's Hotspot.");
                                    peer.sendWsText(err.toString());
                                    break;
                                }
                            } else {
                                if (currentRoom == null) {
                                    currentRoom = new Room(code);
                                    Room existing = rooms.putIfAbsent(code, currentRoom);
                                    if (existing != null) currentRoom = existing;
                                }
                                synchronized (currentRoom.lock) {
                                    boolean preservingExisting = currentRoom.peers.size() > 0 && currentRoom.queue != null && currentRoom.queue.length() > 0;
                                    if (currentRoom.host != null && currentRoom.host != peer) {
                                        currentRoom.host.close();
                                    }
                                    currentRoom.host = peer;
                                    JSONArray q = msg.optJSONArray("queue");
                                    if (q != null && q.length() > 0) {
                                        currentRoom.queue = q;
                                        currentRoom.currentTrackIndex = Math.max(0, msg.optInt("currentTrackIndex", 0));
                                        if (currentRoom.currentTrackIndex < currentRoom.queue.length()) {
                                            currentRoom.currentTrack = currentRoom.queue.optJSONObject(currentRoom.currentTrackIndex);
                                        }
                                    } else if (!preservingExisting) {
                                        currentRoom.isPlaying = false;
                                        currentRoom.position = 0.0;
                                        currentRoom.anchorServerTime = 0L;
                                        currentRoom.queue = new JSONArray();
                                        currentRoom.currentTrackIndex = 0;
                                        currentRoom.currentTrack = null;
                                    }
                                }
                            }

                            JSONObject roomState = new JSONObject();
                            JSONObject joinedObj = new JSONObject();
                            synchronized (currentRoom.lock) {
                                currentRoom.peers.put(peer.id, peer);
                                long now = System.currentTimeMillis();
                                double livePos = currentRoom.position;
                                if (currentRoom.isPlaying && currentRoom.anchorServerTime > 0) {
                                    livePos += Math.max(0.0, (now - currentRoom.anchorServerTime) / 1000.0);
                                }

                                roomState.put("type", "room_state");
                                JSONObject rObj = new JSONObject();
                                rObj.put("code", currentRoom.code);
                                rObj.put("hostName", currentRoom.host != null ? currentRoom.host.name : "Host");
                                rObj.put("djDemocracy", currentRoom.djDemocracy);
                                rObj.put("queue", currentRoom.queue != null ? currentRoom.queue : new JSONArray());
                                rObj.put("currentTrackIndex", currentRoom.currentTrackIndex);
                                if (currentRoom.currentTrack != null) {
                                    rObj.put("currentTrack", currentRoom.currentTrack);
                                }
                                JSONObject playbackObj = new JSONObject();
                                playbackObj.put("isPlaying", currentRoom.isPlaying);
                                playbackObj.put("position", livePos);
                                playbackObj.put("anchorServerTime", now);
                                playbackObj.put("generation", currentRoom.generation);
                                rObj.put("playback", playbackObj);

                                JSONArray peersArr = new JSONArray();
                                for (Peer p : currentRoom.peers.values()) {
                                    JSONObject pObj = new JSONObject();
                                    pObj.put("id", p.id);
                                    pObj.put("name", p.name);
                                    pObj.put("isHost", p.isHost);
                                    pObj.put("lagMs", p.lagMs);
                                    pObj.put("driftMs", 0);
                                    pObj.put("connected", true);
                                    peersArr.put(pObj);
                                }
                                rObj.put("peers", peersArr);
                                roomState.put("room", rObj);

                                joinedObj.put("type", "peer_joined");
                                JSONObject pInfo = new JSONObject();
                                pInfo.put("id", peer.id);
                                pInfo.put("name", peer.name);
                                pInfo.put("isHost", peer.isHost);
                                pInfo.put("lagMs", peer.lagMs);
                                pInfo.put("driftMs", 0);
                                pInfo.put("connected", true);
                                joinedObj.put("peer", pInfo);
                            }
                            peer.sendWsText(roomState.toString());
                            currentRoom.broadcast(joinedObj.toString(), peer);

                        } else if (("set_dj_democracy".equals(type) || "toggle_dj_democracy".equals(type)) && currentRoom != null) {
                            if (peer.isHost) {
                                boolean enabled = msg.optBoolean("enabled", false);
                                currentRoom.djDemocracy = enabled;
                                JSONObject dObj = new JSONObject();
                                dObj.put("type", "dj_democracy_changed");
                                dObj.put("enabled", enabled);
                                currentRoom.broadcast(dObj.toString(), null);
                            }

                        } else if ("update_name".equals(type) && currentRoom != null) {
                            String newName = msg.optString("name", "").trim();
                            if (!newName.isEmpty()) {
                                peer.name = newName;
                                JSONObject updatedObj = new JSONObject();
                                updatedObj.put("type", "peer_updated");
                                JSONObject pInfo = new JSONObject();
                                pInfo.put("id", peer.id);
                                pInfo.put("name", peer.name);
                                pInfo.put("isHost", peer.isHost);
                                pInfo.put("lagMs", peer.lagMs);
                                pInfo.put("connected", true);
                                updatedObj.put("peer", pInfo);
                                currentRoom.broadcast(updatedObj.toString(), null);
                            }

                        } else if ("prepare_track".equals(type) && currentRoom != null) {
                            boolean isAuth = peer.isHost || currentRoom.djDemocracy;
                            if (!isAuth) {
                                JSONObject err = new JSONObject();
                                err.put("type", "error");
                                err.put("code", "DJ_DEMOCRACY_DISABLED");
                                err.put("message", "Only the host can prepare tracks.");
                                peer.sendWsText(err.toString());
                            } else {
                                JSONObject trk = msg.optJSONObject("track");
                                if (trk != null) {
                                    final Room targetRoom = currentRoom;
                                    final String barrierId = msg.optString("barrierId", UUID.randomUUID().toString().substring(0, 8));
                                    double pos = msg.optDouble("position", 0.0);
                                    JSONObject prepMsg = new JSONObject();
                                    synchronized (currentRoom.lock) {
                                        if (currentRoom.activeBarrier != null && currentRoom.activeBarrier.timeoutFuture != null) {
                                            currentRoom.activeBarrier.timeoutFuture.cancel(false);
                                        }
                                        currentRoom.currentTrack = trk;
                                        if (msg.has("queueIndex") && msg.optInt("queueIndex", -1) >= 0) {
                                            currentRoom.currentTrackIndex = msg.optInt("queueIndex");
                                        }
                                        currentRoom.isPlaying = false;
                                        currentRoom.position = pos;
                                        currentRoom.anchorServerTime = System.currentTimeMillis();
                                        currentRoom.generation++;

                                        BarrierState b = new BarrierState(barrierId, trk, currentRoom.currentTrackIndex, pos);
                                        if (barrierScheduler != null && !barrierScheduler.isShutdown()) {
                                            b.timeoutFuture = barrierScheduler.schedule(() -> releaseBarrier(targetRoom, barrierId), 3500, TimeUnit.MILLISECONDS);
                                        }
                                        currentRoom.activeBarrier = b;

                                        prepMsg.put("type", "prepare_track");
                                        prepMsg.put("barrierId", barrierId);
                                        prepMsg.put("track", trk);
                                        prepMsg.put("queueIndex", currentRoom.currentTrackIndex);
                                        prepMsg.put("position", pos);
                                        prepMsg.put("timeoutMs", 3500);
                                        prepMsg.put("generation", currentRoom.generation);
                                    }
                                    currentRoom.broadcast(prepMsg.toString(), null);
                                }
                            }

                        } else if ("ready_ack".equals(type) && currentRoom != null) {
                            String bId = msg.optString("barrierId", "");
                            long lead = Math.min(750L, Math.max(550L, msg.optLong("minLeadMs", 550L)));
                            synchronized (currentRoom.lock) {
                                if (currentRoom.activeBarrier != null && currentRoom.activeBarrier.id.equals(bId)) {
                                    currentRoom.activeBarrier.readyPeers.add(peer.id);
                                    if (lead > currentRoom.activeBarrier.maxLeadMs) {
                                        currentRoom.activeBarrier.maxLeadMs = lead;
                                    }
                                }
                            }
                            maybeReleaseBarrier(currentRoom);

                        } else if ("host_sync_state".equals(type) && currentRoom != null) {
                            if (peer.isHost) {
                                JSONObject beaconMsg = null;
                                boolean isBeacon = msg.optBoolean("beacon", false);
                                synchronized (currentRoom.lock) {
                                    JSONArray q = msg.optJSONArray("queue");
                                    if (q != null) {
                                        currentRoom.queue = q;
                                    }
                                    if (msg.has("currentTrackIndex")) {
                                        currentRoom.currentTrackIndex = msg.optInt("currentTrackIndex", 0);
                                    }
                                    JSONObject trk = msg.optJSONObject("track");
                                    if (trk != null) {
                                        currentRoom.currentTrack = trk;
                                    }
                                    if (!isBeacon) {
                                        currentRoom.isPlaying = msg.optBoolean("isPlaying", false);
                                        currentRoom.position = msg.optDouble("position", 0.0);
                                        currentRoom.anchorServerTime = msg.optLong("anchorServerTime", System.currentTimeMillis());
                                        currentRoom.generation++;
                                    } else if (currentRoom.activeBarrier == null && currentRoom.currentTrack != null) {
                                        // Recovery heartbeat: broadcast authoritative Server RoomAnchor (never Host jitter)
                                        long now = System.currentTimeMillis();
                                        double livePos = currentRoom.position;
                                        if (currentRoom.isPlaying && currentRoom.anchorServerTime > 0) {
                                            livePos += Math.max(0.0, (now - currentRoom.anchorServerTime) / 1000.0);
                                        }
                                        beaconMsg = new JSONObject();
                                        beaconMsg.put("type", "host_phase_beacon");
                                        beaconMsg.put("track", currentRoom.currentTrack);
                                        beaconMsg.put("currentTrackIndex", currentRoom.currentTrackIndex);
                                        beaconMsg.put("isPlaying", currentRoom.isPlaying);
                                        beaconMsg.put("position", livePos);
                                        beaconMsg.put("anchorServerTime", now);
                                        beaconMsg.put("generation", currentRoom.generation);
                                    }
                                }
                                if (beaconMsg != null) {
                                    currentRoom.broadcast(beaconMsg.toString(), peer);
                                }
                            }

                        } else if ("request_sync_state".equals(type) && currentRoom != null) {
                            JSONObject stateResp = new JSONObject();
                            synchronized (currentRoom.lock) {
                                long now = System.currentTimeMillis();
                                double livePos = currentRoom.position;
                                if (currentRoom.isPlaying && currentRoom.anchorServerTime > 0) {
                                    livePos += Math.max(0.0, (now - currentRoom.anchorServerTime) / 1000.0);
                                }
                                stateResp.put("type", "room_state");
                                JSONObject rObj = new JSONObject();
                                rObj.put("code", currentRoom.code);
                                rObj.put("hostName", currentRoom.host != null ? currentRoom.host.name : "Host");
                                rObj.put("djDemocracy", currentRoom.djDemocracy);
                                rObj.put("queue", currentRoom.queue != null ? currentRoom.queue : new JSONArray());
                                rObj.put("currentTrackIndex", currentRoom.currentTrackIndex);
                                if (currentRoom.currentTrack != null) {
                                    rObj.put("currentTrack", currentRoom.currentTrack);
                                }
                                JSONObject playbackObj = new JSONObject();
                                playbackObj.put("isPlaying", currentRoom.isPlaying);
                                playbackObj.put("position", livePos);
                                playbackObj.put("anchorServerTime", now);
                                playbackObj.put("generation", currentRoom.generation);
                                rObj.put("playback", playbackObj);
                                JSONArray peersArr = new JSONArray();
                                for (Peer p : currentRoom.peers.values()) {
                                    JSONObject pObj = new JSONObject();
                                    pObj.put("id", p.id);
                                    pObj.put("name", p.name);
                                    pObj.put("isHost", p.isHost);
                                    pObj.put("lagMs", p.lagMs);
                                    pObj.put("driftMs", 0);
                                    pObj.put("connected", true);
                                    peersArr.put(pObj);
                                }
                                rObj.put("peers", peersArr);
                                stateResp.put("room", rObj);
                            }
                            peer.sendWsText(stateResp.toString());

                        } else if ("request_add_queue".equals(type) && currentRoom != null) {
                            JSONObject trk = msg.optJSONObject("track");
                            if (trk != null) {
                                String reqBy = msg.optString("requestedBy", peer.name != null ? peer.name : "Guest");
                                JSONObject qUpdate = new JSONObject();
                                synchronized (currentRoom.lock) {
                                    if (currentRoom.queue == null) currentRoom.queue = new JSONArray();
                                    currentRoom.queue.put(trk);
                                    qUpdate.put("type", "queue_update");
                                    qUpdate.put("track", trk);
                                    qUpdate.put("requestedBy", reqBy);
                                }
                                currentRoom.broadcast(qUpdate.toString(), null);
                            }

                        } else if (("request_acoustic_chirp".equals(type) || "acoustic_ping".equals(type)) && currentRoom != null) {
                            currentRoom.broadcast(msgText, peer);

                        } else if ("sync_queue".equals(type) && currentRoom != null) {
                            boolean isAuth = peer.isHost || currentRoom.djDemocracy;
                            if (!isAuth) {
                                JSONObject err = new JSONObject();
                                err.put("type", "error");
                                err.put("code", "DJ_DEMOCRACY_DISABLED");
                                err.put("message", "Only the host can modify the queue.");
                                peer.sendWsText(err.toString());
                            } else {
                                JSONArray q = msg.optJSONArray("queue");
                                if (q != null) {
                                    JSONObject syncQ = new JSONObject();
                                    synchronized (currentRoom.lock) {
                                        currentRoom.queue = q;
                                        currentRoom.currentTrackIndex = Math.max(0, msg.optInt("currentTrackIndex", 0));
                                        if (currentRoom.currentTrackIndex < currentRoom.queue.length()) {
                                            currentRoom.currentTrack = currentRoom.queue.optJSONObject(currentRoom.currentTrackIndex);
                                        }
                                        syncQ.put("type", "queue_synced");
                                        syncQ.put("queue", currentRoom.queue);
                                        syncQ.put("currentTrackIndex", currentRoom.currentTrackIndex);
                                        if (currentRoom.currentTrack != null) {
                                            syncQ.put("currentTrack", currentRoom.currentTrack);
                                        }
                                    }
                                    currentRoom.broadcast(syncQ.toString(), null);
                                }
                            }

                        } else if ("request_next".equals(type) && currentRoom != null) {
                            boolean isAuth = peer.isHost || currentRoom.djDemocracy;
                            if (!isAuth) {
                                JSONObject err = new JSONObject();
                                err.put("type", "error");
                                err.put("code", "DJ_DEMOCRACY_DISABLED");
                                err.put("message", "Only the host can change tracks.");
                                peer.sendWsText(err.toString());
                            } else {
                                JSONObject change = null;
                                synchronized (currentRoom.lock) {
                                    long now = System.currentTimeMillis();
                                    if (now - currentRoom.lastActionTime >= 400 && currentRoom.queue != null && currentRoom.queue.length() > 0) {
                                        currentRoom.lastActionTime = now;
                                        currentRoom.currentTrackIndex = (currentRoom.currentTrackIndex + 1) % currentRoom.queue.length();
                                        currentRoom.currentTrack = currentRoom.queue.optJSONObject(currentRoom.currentTrackIndex);
                                        currentRoom.isPlaying = true;
                                        currentRoom.position = 0;
                                        currentRoom.anchorServerTime = now + 550;
                                        currentRoom.generation++;

                                        change = new JSONObject();
                                        change.put("type", "track_changed");
                                        change.put("track", currentRoom.currentTrack);
                                        change.put("queueIndex", currentRoom.currentTrackIndex);
                                        change.put("position", 0);
                                        change.put("scheduledAt", currentRoom.anchorServerTime);
                                        change.put("generation", currentRoom.generation);
                                    }
                                }
                                if (change != null) {
                                    currentRoom.broadcast(change.toString(), null);
                                }
                            }

                        } else if ("request_prev".equals(type) && currentRoom != null) {
                            boolean isAuth = peer.isHost || currentRoom.djDemocracy;
                            if (!isAuth) {
                                JSONObject err = new JSONObject();
                                err.put("type", "error");
                                err.put("code", "DJ_DEMOCRACY_DISABLED");
                                err.put("message", "Only the host can change tracks.");
                                peer.sendWsText(err.toString());
                            } else {
                                JSONObject change = null;
                                synchronized (currentRoom.lock) {
                                    long now = System.currentTimeMillis();
                                    if (now - currentRoom.lastActionTime >= 400 && currentRoom.queue != null && currentRoom.queue.length() > 0) {
                                        currentRoom.lastActionTime = now;
                                        currentRoom.currentTrackIndex = Math.max(0, currentRoom.currentTrackIndex - 1);
                                        currentRoom.currentTrack = currentRoom.queue.optJSONObject(currentRoom.currentTrackIndex);
                                        currentRoom.isPlaying = true;
                                        currentRoom.position = 0;
                                        currentRoom.anchorServerTime = now + 550;
                                        currentRoom.generation++;

                                        change = new JSONObject();
                                        change.put("type", "track_changed");
                                        change.put("track", currentRoom.currentTrack);
                                        change.put("queueIndex", currentRoom.currentTrackIndex);
                                        change.put("position", 0);
                                        change.put("scheduledAt", currentRoom.anchorServerTime);
                                        change.put("generation", currentRoom.generation);
                                    }
                                }
                                if (change != null) {
                                    currentRoom.broadcast(change.toString(), null);
                                }
                            }

                        } else if ("ntp_ping".equals(type)) {
                            double t0 = msg.optDouble("t0", 0.0);
                            long now = System.currentTimeMillis();
                            JSONObject ntpResp = new JSONObject();
                            ntpResp.put("type", "ntp_response");
                            ntpResp.put("t0", t0);
                            ntpResp.put("t1", now);
                            ntpResp.put("t2", now);
                            peer.sendWsText(ntpResp.toString());

                        } else if ("latency_report".equals(type) && currentRoom != null) {
                            long reportedLag = Math.max(0L, Math.min(5000L, Math.round(msg.optDouble("lagMs", 0.0))));
                            if (Math.abs(reportedLag - peer.lagMs) >= 2) {
                                peer.lagMs = reportedLag;
                                JSONObject updatedObj = new JSONObject();
                                updatedObj.put("type", "peer_updated");
                                JSONObject pInfo = new JSONObject();
                                pInfo.put("id", peer.id);
                                pInfo.put("name", peer.name);
                                pInfo.put("isHost", peer.isHost);
                                pInfo.put("lagMs", peer.lagMs);
                                pInfo.put("connected", true);
                                updatedObj.put("peer", pInfo);
                                currentRoom.broadcast(updatedObj.toString(), null);
                            }

                        } else if (currentRoom != null) {
                            // Check arbitration
                            if (!peer.isHost && !currentRoom.djDemocracy &&
                                ("broadcast_play".equals(type) || "broadcast_pause".equals(type) || "broadcast_seek".equals(type))) {
                                JSONObject err = new JSONObject();
                                err.put("type", "error");
                                err.put("code", "DJ_DEMOCRACY_DISABLED");
                                err.put("message", "Only the host can control room playback.");
                                peer.sendWsText(err.toString());
                            } else {
                                synchronized (currentRoom.lock) {
                                    long now = System.currentTimeMillis();
                                    if ("broadcast_play".equals(type)) {
                                        JSONObject trk = msg.optJSONObject("track");
                                        if (trk != null) currentRoom.currentTrack = trk;
                                        currentRoom.isPlaying = true;
                                        currentRoom.position = msg.optDouble("position", 0.0);
                                        currentRoom.anchorServerTime = msg.optLong("scheduledAt", now + 550);
                                        currentRoom.generation++;
                                    } else if ("broadcast_pause".equals(type)) {
                                        currentRoom.isPlaying = false;
                                        if (msg.has("position")) {
                                            currentRoom.position = msg.optDouble("position", currentRoom.position);
                                        }
                                        currentRoom.anchorServerTime = msg.optLong("serverTime", now);
                                        currentRoom.generation++;
                                    } else if ("broadcast_seek".equals(type)) {
                                        currentRoom.position = msg.optDouble("position", 0.0);
                                        currentRoom.anchorServerTime = msg.optLong("serverTime", now);
                                        currentRoom.generation++;
                                    }
                                }
                                currentRoom.broadcast(msgText, peer);
                            }
                        }
                    } catch (Exception parseErr) {
                        Log.w(TAG, "Error parsing WS message: " + parseErr.getMessage());
                    }
                }
            }
        } catch (Exception e) {
            Log.d(TAG, "WebSocket closed: " + e.getMessage());
        } finally {
            if (peer != null) {
                peer.close();
                if (currentRoom != null) {
                    boolean hostLeft = false;
                    synchronized (currentRoom.lock) {
                        currentRoom.peers.remove(peer.id);
                        if (currentRoom.host == peer) {
                            currentRoom.host = null;
                            hostLeft = true;
                            if (currentRoom.activeBarrier != null) {
                                if (currentRoom.activeBarrier.timeoutFuture != null) {
                                    currentRoom.activeBarrier.timeoutFuture.cancel(false);
                                }
                                currentRoom.activeBarrier = null;
                            }
                        }
                    }
                    try {
                        JSONObject leftObj = new JSONObject();
                        leftObj.put("type", "peer_left");
                        leftObj.put("peerId", peer.id);
                        currentRoom.broadcast(leftObj.toString(), null);
                        if (hostLeft) {
                            JSONObject hostLost = new JSONObject();
                            hostLost.put("type", "error");
                            hostLost.put("code", "HOST_DISCONNECTED");
                            hostLost.put("message", "Host disconnected from room.");
                            currentRoom.broadcast(hostLost.toString(), null);
                        }
                    } catch (Exception ignored) {}

                    if (currentRoom.peers.isEmpty() && currentRoom.host == null) {
                        synchronized (currentRoom.lock) {
                            if (currentRoom.activeBarrier != null && currentRoom.activeBarrier.timeoutFuture != null) {
                                currentRoom.activeBarrier.timeoutFuture.cancel(false);
                                currentRoom.activeBarrier = null;
                            }
                        }
                        rooms.remove(currentRoom.code);
                    } else if (!hostLeft) {
                        maybeReleaseBarrier(currentRoom);
                    }
                }
            }
        }
    }

    private static void readFully(InputStream in, byte[] b) throws IOException {
        int offset = 0;
        while (offset < b.length) {
            int read = in.read(b, offset, b.length - offset);
            if (read < 0) throw new EOFException("Stream closed prematurely");
            offset += read;
        }
    }

    private boolean isTrackSharedInAnyRoom(String idStr) {
        if (idStr == null || idStr.isEmpty()) return false;
        String bare = idStr.startsWith("local_") ? idStr.substring(6) : idStr;
        for (Room r : rooms.values()) {
            if (r.host == null || r.host.closed) continue;
            JSONObject cur = r.currentTrack;
            if (cur != null) {
                String cid = cur.optString("id", "");
                String cMedia = cur.optString("mediaStoreId", "");
                if (cid.equals(idStr) || cid.equals("local_" + bare) || cMedia.equals(bare)) return true;
            }
            JSONArray q = r.queue;
            if (q != null) {
                for (int i = 0; i < q.length(); i++) {
                    JSONObject item = q.optJSONObject(i);
                    if (item == null) continue;
                    String iid = item.optString("id", "");
                    String iMedia = item.optString("mediaStoreId", "");
                    if (iid.equals(idStr) || iid.equals("local_" + bare) || iMedia.equals(bare)) return true;
                }
            }
        }
        return false;
    }

    private void sendForbidden(OutputStream out) {
        try {
            byte[] body = "Forbidden".getBytes(StandardCharsets.UTF_8);
            String resp = "HTTP/1.1 403 Forbidden\r\n" +
                          "Content-Type: text/plain\r\n" +
                          "Access-Control-Allow-Origin: *\r\n" +
                          "Content-Length: " + body.length + "\r\n" +
                          "Connection: close\r\n\r\n";
            out.write(resp.getBytes(StandardCharsets.UTF_8));
            out.write(body);
            out.flush();
        } catch (Exception ignored) {}
    }

    private String buildForwardedSaavnQuery(String url) {
        int qIdx = url.indexOf('?');
        if (qIdx == -1 || qIdx == url.length() - 1) {
            return "?_format=json&_marker=0&api_version=4&ctx=web6dot0";
        }
        String raw = url.substring(qIdx + 1);
        StringBuilder sb = new StringBuilder();
        boolean hasFormat = false, hasMarker = false, hasApiVer = false, hasCtx = false;
        for (String pair : raw.split("&")) {
            if (pair.isEmpty()) continue;
            int eq = pair.indexOf('=');
            String k = eq == -1 ? pair : pair.substring(0, eq);
            if ("lang".equalsIgnoreCase(k)) continue;
            if ("_format".equalsIgnoreCase(k)) hasFormat = true;
            if ("_marker".equalsIgnoreCase(k)) hasMarker = true;
            if ("api_version".equalsIgnoreCase(k)) hasApiVer = true;
            if ("ctx".equalsIgnoreCase(k)) hasCtx = true;
            if (sb.length() > 0) sb.append('&');
            sb.append(pair);
        }
        if (!hasFormat) sb.append(sb.length() > 0 ? "&" : "").append("_format=json");
        if (!hasMarker) sb.append("&_marker=0");
        if (!hasApiVer) sb.append("&api_version=4");
        if (!hasCtx) sb.append("&ctx=web6dot0");
        return "?" + sb.toString();
    }

    private void handleInnerTubeSearchProxy(String query, OutputStream out) {
        if (query == null || query.trim().isEmpty()) {
            sendJsonResponse(out, 400, "{\"error\":\"Missing query\",\"results\":[]}");
            return;
        }
        HttpURLConnection conn = null;
        try {
            URL u = new URL("https://www.youtube.com/youtubei/v1/search?prettyPrint=false");
            conn = (HttpURLConnection) u.openConnection();
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setConnectTimeout(4500);
            conn.setReadTimeout(6000);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36");

            JSONObject client = new JSONObject();
            client.put("clientName", "WEB");
            client.put("clientVersion", "2.20241101.00.00");
            client.put("hl", "en");
            client.put("gl", "IN");
            JSONObject ctx = new JSONObject();
            ctx.put("client", client);
            JSONObject payload = new JSONObject();
            payload.put("query", query.trim() + " song");
            payload.put("params", "EgWKAQIIAWoMEAMQBBAJEAoQBRAV");
            payload.put("context", ctx);

            try (OutputStream os = conn.getOutputStream()) {
                os.write(payload.toString().getBytes(StandardCharsets.UTF_8));
            }
            int status = conn.getResponseCode();
            if (status < 200 || status >= 400) {
                sendJsonResponse(out, 502, "{\"results\":[]}");
                return;
            }
            String rawJson = readStreamUtf8(conn.getInputStream(), 2 * 1024 * 1024);
            JSONObject data = new JSONObject(rawJson);
            JSONArray contents = data.optJSONObject("contents") != null
                    ? data.getJSONObject("contents")
                        .optJSONObject("twoColumnSearchResultsRenderer") != null
                            ? data.getJSONObject("contents").getJSONObject("twoColumnSearchResultsRenderer")
                                .optJSONObject("primaryContents") != null
                                ? data.getJSONObject("contents").getJSONObject("twoColumnSearchResultsRenderer")
                                    .getJSONObject("primaryContents").optJSONObject("sectionListRenderer") != null
                                    ? data.getJSONObject("contents").getJSONObject("twoColumnSearchResultsRenderer")
                                        .getJSONObject("primaryContents").getJSONObject("sectionListRenderer")
                                        .optJSONArray("contents")
                                    : null
                                : null
                            : null
                    : null;

            JSONArray results = new JSONArray();
            if (contents != null && contents.length() > 0) {
                JSONObject firstSection = contents.optJSONObject(0);
                JSONObject itemSec = firstSection != null ? firstSection.optJSONObject("itemSectionRenderer") : null;
                JSONArray items = itemSec != null ? itemSec.optJSONArray("contents") : null;
                if (items != null) {
                    for (int i = 0; i < items.length() && results.length() < 15; i++) {
                        JSONObject vr = items.optJSONObject(i) != null ? items.getJSONObject(i).optJSONObject("videoRenderer") : null;
                        if (vr == null) continue;
                        String vid = vr.optString("videoId", "");
                        if (vid.isEmpty()) continue;
                        JSONObject item = new JSONObject();
                        item.put("id", vid);
                        item.put("video_id", vid);
                        String title = "Unknown Track";
                        JSONObject titleObj = vr.optJSONObject("title");
                        if (titleObj != null && titleObj.optJSONArray("runs") != null && titleObj.getJSONArray("runs").length() > 0) {
                            title = titleObj.getJSONArray("runs").getJSONObject(0).optString("text", title);
                        }
                        item.put("title", title);
                        String artist = "YouTube Audio";
                        JSONObject ownerObj = vr.optJSONObject("ownerText");
                        if (ownerObj != null && ownerObj.optJSONArray("runs") != null && ownerObj.getJSONArray("runs").length() > 0) {
                            artist = ownerObj.getJSONArray("runs").getJSONObject(0).optString("text", artist);
                        }
                        JSONObject authorObj = new JSONObject();
                        authorObj.put("name", artist);
                        item.put("author", authorObj);

                        JSONArray thumbsOut = new JSONArray();
                        JSONObject thumbWrap = vr.optJSONObject("thumbnail");
                        JSONArray thumbsIn = thumbWrap != null ? thumbWrap.optJSONArray("thumbnails") : null;
                        if (thumbsIn != null && thumbsIn.length() > 0) {
                            thumbsOut.put(thumbsIn.getJSONObject(thumbsIn.length() - 1));
                        }
                        item.put("thumbnails", thumbsOut);

                        JSONObject lenObj = vr.optJSONObject("lengthText");
                        if (lenObj != null) {
                            item.put("length_text", lenObj);
                        }
                        results.put(item);
                    }
                }
            }
            JSONObject resp = new JSONObject();
            resp.put("results", results);
            sendJsonResponse(out, 200, resp.toString());
        } catch (Exception e) {
            sendJsonResponse(out, 500, "{\"results\":[]}");
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static final class FastHttpResponse implements AutoCloseable {
        final int status;
        final Map<String, String> headers;
        final InputStream body;
        final Socket socket;

        FastHttpResponse(int status, Map<String, String> headers, InputStream body, Socket socket) {
            this.status = status;
            this.headers = headers;
            this.body = body;
            this.socket = socket;
        }

        String header(String key) {
            return headers.get(key.toLowerCase());
        }

        @Override
        public void close() {
            try { if (body != null) body.close(); } catch (Exception ignored) {}
            try { if (socket != null) socket.close(); } catch (Exception ignored) {}
        }
    }

    private static final class ChunkedBodyInputStream extends InputStream {
        private final InputStream in;
        private long remainingInChunk = 0;
        private boolean eof = false;

        ChunkedBodyInputStream(InputStream in) {
            this.in = in;
        }

        private String readAsciiLine() throws IOException {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            int prev = -1;
            int b;
            while ((b = in.read()) != -1) {
                if (b == '\n') {
                    if (prev == '\r' && bos.size() > 0) {
                        byte[] arr = bos.toByteArray();
                        return new String(arr, 0, arr.length - 1, StandardCharsets.US_ASCII);
                    }
                    return new String(bos.toByteArray(), StandardCharsets.US_ASCII);
                }
                bos.write(b);
                prev = b;
            }
            return null;
        }

        @Override
        public int read() throws IOException {
            byte[] one = new byte[1];
            int n = read(one, 0, 1);
            return n == -1 ? -1 : (one[0] & 0xFF);
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            if (eof) return -1;
            while (remainingInChunk == 0) {
                String sizeLine = readAsciiLine();
                if (sizeLine == null) { eof = true; return -1; }
                int semi = sizeLine.indexOf(';');
                if (semi != -1) sizeLine = sizeLine.substring(0, semi);
                sizeLine = sizeLine.trim();
                if (sizeLine.isEmpty()) continue;
                remainingInChunk = Long.parseLong(sizeLine, 16);
                if (remainingInChunk == 0) {
                    String trailer;
                    while ((trailer = readAsciiLine()) != null && !trailer.isEmpty()) {}
                    eof = true;
                    return -1;
                }
            }
            int toRead = (int) Math.min(len, remainingInChunk);
            int n = in.read(b, off, toRead);
            if (n == -1) { eof = true; return -1; }
            remainingInChunk -= n;
            if (remainingInChunk == 0) {
                readAsciiLine();
            }
            return n;
        }
    }

    private static Socket connectHappyEyeballsSocket(URL u, int connectTimeoutMs, int readTimeoutMs) throws IOException {
        String host = u.getHost();
        int port = u.getPort() > 0 ? u.getPort() : ("https".equalsIgnoreCase(u.getProtocol()) ? 443 : 80);
        InetAddress[] all = InetAddress.getAllByName(host);
        List<InetAddress> ordered = new ArrayList<>();
        for (InetAddress a : all) {
            if (a instanceof Inet4Address) ordered.add(a);
        }
        for (InetAddress a : all) {
            if (!(a instanceof Inet4Address)) ordered.add(a);
        }
        IOException lastErr = null;
        for (InetAddress addr : ordered) {
            Socket tcp = new Socket();
            try {
                int stepTimeout = (addr instanceof Inet4Address) ? connectTimeoutMs : Math.min(connectTimeoutMs, 2500);
                tcp.connect(new InetSocketAddress(addr, port), stepTimeout);
                tcp.setSoTimeout(Math.min(Math.max(connectTimeoutMs, 2500), 4000));
                if ("https".equalsIgnoreCase(u.getProtocol())) {
                    SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
                    SSLSocket ssl = (SSLSocket) factory.createSocket(tcp, host, port, true);
                    if (Build.VERSION.SDK_INT >= 24) {
                        SSLParameters params = ssl.getSSLParameters();
                        params.setServerNames(Collections.singletonList(new SNIHostName(host)));
                        ssl.setSSLParameters(params);
                    }
                    ssl.startHandshake();
                    if (!HttpsURLConnection.getDefaultHostnameVerifier().verify(host, ssl.getSession())) {
                        ssl.close();
                        throw new IOException("Hostname verification failed for " + host);
                    }
                    ssl.setSoTimeout(readTimeoutMs);
                    return ssl;
                }
                tcp.setSoTimeout(readTimeoutMs);
                return tcp;
            } catch (IOException ex) {
                lastErr = ex;
                try { tcp.close(); } catch (Exception ignored) {}
            }
        }
        throw (lastErr != null ? lastErr : new IOException("Unable to reach " + host));
    }

    private static FastHttpResponse executeHttpFast(
        URL u, String method, Map<String, String> reqHeaders, byte[] body, int connectTimeoutMs, int readTimeoutMs
    ) throws IOException {
        Socket sock = connectHappyEyeballsSocket(u, connectTimeoutMs, readTimeoutMs);
        try {
            String path = u.getFile();
            if (path == null || path.isEmpty()) path = "/";
            String hostHeader = u.getPort() > 0 ? (u.getHost() + ":" + u.getPort()) : u.getHost();
            StringBuilder req = new StringBuilder();
            req.append(method).append(" ").append(path).append(" HTTP/1.1\r\n");
            req.append("Host: ").append(hostHeader).append("\r\n");
            req.append("Connection: close\r\n");
            if (reqHeaders != null) {
                for (Map.Entry<String, String> e : reqHeaders.entrySet()) {
                    req.append(e.getKey()).append(": ").append(e.getValue()).append("\r\n");
                }
            }
            if (body != null) {
                req.append("Content-Length: ").append(body.length).append("\r\n");
            }
            req.append("\r\n");
            OutputStream sos = sock.getOutputStream();
            sos.write(req.toString().getBytes(StandardCharsets.US_ASCII));
            if (body != null && body.length > 0) sos.write(body);
            sos.flush();

            BufferedInputStream bis = new BufferedInputStream(sock.getInputStream(), 16384);
            ByteArrayOutputStream hdrBuf = new ByteArrayOutputStream();
            int b;
            int tail = 0;
            while ((b = bis.read()) != -1) {
                hdrBuf.write(b);
                tail = (tail << 8) | (b & 0xFF);
                if (tail == 0x0D0A0D0A || hdrBuf.size() > 32768) break;
            }
            String hdrText = new String(hdrBuf.toByteArray(), StandardCharsets.ISO_8859_1);
            String[] lines = hdrText.split("\r\n");
            if (lines.length == 0) throw new IOException("Empty HTTP response");
            String[] statusParts = lines[0].split(" ");
            int status = statusParts.length >= 2 ? Integer.parseInt(statusParts[1].trim()) : 502;
            Map<String, String> respHeaders = new ConcurrentHashMap<>();
            for (int i = 1; i < lines.length; i++) {
                int c = lines[i].indexOf(':');
                if (c != -1) {
                    respHeaders.put(lines[i].substring(0, c).trim().toLowerCase(), lines[i].substring(c + 1).trim());
                }
            }
            String te = respHeaders.get("transfer-encoding");
            InputStream bodyStream = (te != null && te.toLowerCase().contains("chunked"))
                ? new ChunkedBodyInputStream(bis)
                : bis;
            return new FastHttpResponse(status, respHeaders, bodyStream, sock);
        } catch (Exception ex) {
            try { sock.close(); } catch (Exception ignored) {}
            throw (ex instanceof IOException ? (IOException) ex : new IOException(ex));
        }
    }

    private static FastHttpResponse openInnerTubeStreamConn(String targetUrl, String ua, String rangeHeader) throws IOException {
        return openInnerTubeStreamConn(targetUrl, ua, rangeHeader, 3);
    }

    private static FastHttpResponse openInnerTubeStreamConn(String targetUrl, String ua, String rangeHeader, int maxMnTries) throws IOException {
        java.util.Set<String> triedHosts = new java.util.HashSet<>();
        String current = targetUrl;
        IOException lastIoError = null;
        int mnTries = Math.max(1, maxMnTries);

        for (int attempt = 0; attempt < mnTries; attempt++) {
            String urlToTry = current;
            try {
                for (int hops = 0; hops < 4; hops++) {
                    URL u = new URL(urlToTry);
                    triedHosts.add(u.getHost());
                    Map<String, String> hdrs = new ConcurrentHashMap<>();
                    hdrs.put("User-Agent", ua);
                    if (rangeHeader != null && !rangeHeader.isEmpty()) {
                        hdrs.put("Range", rangeHeader);
                    }
                    FastHttpResponse resp = executeHttpFast(u, "GET", hdrs, null, 3500, 9000);
                    int code = resp.status;
                    if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                        String loc = resp.header("location");
                        resp.close();
                        if (loc == null || loc.isEmpty()) throw new IOException("Empty redirect");
                        urlToTry = new URL(u, loc).toString();
                        continue;
                    }
                    if (code == 403 || code >= 500) {
                        String altUrl = swapNextMnHost(urlToTry, triedHosts);
                        if (altUrl != null && attempt < mnTries - 1) {
                            resp.close();
                            current = altUrl;
                            break;
                        }
                    }
                    return resp;
                }
                if (current.equals(urlToTry)) {
                    throw new IOException("Too many redirects");
                }
            } catch (IOException ioEx) {
                lastIoError = ioEx;
                String altUrl = swapNextMnHost(urlToTry, triedHosts);
                if (altUrl != null) {
                    current = altUrl;
                    continue;
                }
                throw ioEx;
            }
        }
        throw (lastIoError != null ? lastIoError : new IOException("InnerTube stream unreachable"));
    }

    private static String swapNextMnHost(String rawUrl, java.util.Set<String> triedHosts) {
        try {
            URL u = new URL(rawUrl);
            String host = u.getHost();
            String query = u.getQuery();
            if (host == null || query == null) return null;
            for (String param : query.split("&")) {
                if (param.startsWith("mn=")) {
                    String val = java.net.URLDecoder.decode(param.substring(3), "UTF-8");
                    for (String mn : val.split(",")) {
                        String clean = mn.trim();
                        if (clean.isEmpty()) continue;
                        String swappedHost = host.replaceFirst("sn-[^.]+", clean);
                        if (!swappedHost.equals(host) && !triedHosts.contains(swappedHost)) {
                            return rawUrl.replace("://" + host, "://" + swappedHost);
                        }
                    }
                    break;
                }
            }
        } catch (Exception ignored) {}
        return null;
    }

    private static final class CachedInnerTubeStream {
        final String url;
        final String mime;
        final String ua;
        final long clenHint;
        final byte[] patchedPrefix;
        final long expiresAt;
        CachedInnerTubeStream(String url, String mime, String ua, long clenHint, byte[] patchedPrefix, long expiresAt) {
            this.url = url;
            this.mime = mime;
            this.ua = ua;
            this.clenHint = clenHint;
            this.patchedPrefix = patchedPrefix;
            this.expiresAt = expiresAt;
        }
    }

    private static final ConcurrentHashMap<String, CachedInnerTubeStream> INNERTUBE_STREAM_CACHE = new ConcurrentHashMap<>();
    private static final ConcurrentHashMap<String, Object> INNERTUBE_RESOLVE_LOCKS = new ConcurrentHashMap<>();
    private static final ConcurrentHashMap<String, Long> CAPPED_CLIENTS_UNTIL = new ConcurrentHashMap<>();
    private static final ExecutorService INNERTUBE_CLIENT_POOL = Executors.newCachedThreadPool();
    private static volatile String sInnerTubeVisitorData = "";
    private static volatile long sVisitorFetchedAt = 0L;

    private static String getOrFetchVisitorData() {
        long now = System.currentTimeMillis();
        if (!sInnerTubeVisitorData.isEmpty() && now - sVisitorFetchedAt < 6 * 3600_000L) {
            return sInnerTubeVisitorData;
        }
        try {
            URL u = new URL("https://www.youtube.com/youtubei/v1/visitor_id?prettyPrint=false");
            Map<String, String> hdrs = new ConcurrentHashMap<>();
            hdrs.put("Content-Type", "application/json");
            hdrs.put("User-Agent", "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)");
            byte[] bodyBytes = "{\"context\":{\"client\":{\"clientName\":\"IOS\",\"clientVersion\":\"20.10.4\",\"hl\":\"en\",\"gl\":\"IN\"}}}".getBytes(StandardCharsets.UTF_8);
            try (FastHttpResponse resp = executeHttpFast(u, "POST", hdrs, bodyBytes, 3000, 3500)) {
                if (resp.status == 200) {
                    String raw = readStreamUtf8(resp.body, 65536);
                    JSONObject j = new JSONObject(raw);
                    String vd = j.optJSONObject("responseContext") != null ? j.optJSONObject("responseContext").optString("visitorData", "") : "";
                    if (!vd.isEmpty()) {
                        sInnerTubeVisitorData = vd;
                        sVisitorFetchedAt = now;
                    }
                }
            }
        } catch (Exception ignored) {}
        return sInnerTubeVisitorData;
    }

    public static void serveInnerTubeStream(String url, Map<String, String> headers, OutputStream out) {
        String videoId = getQueryParam(url, "id");
        String playParam = getQueryParam(url, "play");
        boolean playMode = !"0".equals(playParam) && !"false".equalsIgnoreCase(playParam);
        boolean warmOnly = "1".equals(getQueryParam(url, "warm"));
        String quality = getQueryParam(url, "quality");
        boolean nocache = "1".equals(getQueryParam(url, "nocache"));
        handleInnerTubeStreamProxy(videoId, playMode, warmOnly, quality != null ? quality : "high", nocache, headers, out);
    }

    private static long parseContentLengthHint(JSONObject fmt) {
        String s = fmt != null ? fmt.optString("contentLength", "") : "";
        if (s != null && !s.isEmpty()) {
            try { return Long.parseLong(s.trim()); } catch (NumberFormatException ignored) {}
        }
        return -1L;
    }

    private static boolean probeStreamBeyond1MiB(String resolvedUrl, String ua, long declaredClen) {
        // Probe ~70% into the stream (at least 1.5 MiB when large enough) with single host try so PoToken 1 MiB caps fail in 1 round trip
        long probeOffset = declaredClen > 0
            ? Math.min(Math.max(1572864L, (declaredClen * 70L) / 100L), Math.max(0L, declaredClen - 2048L))
            : 1572864L;
        if (declaredClen > 0 && declaredClen <= 1048576L) {
            probeOffset = Math.max(0L, declaredClen - 1024L);
        }
        try (FastHttpResponse probeConn = openInnerTubeStreamConn(resolvedUrl, ua, "bytes=" + probeOffset + "-" + (probeOffset + 1023L), 1)) {
            return probeConn.status == 206 || probeConn.status == 200;
        } catch (Exception ignored) {
            return false;
        }
    }

    private static long parseTotalSizeFromContentRange(String crange, long rangeStart, String clenHeader) {
        if (crange != null) {
            int slash = crange.lastIndexOf('/');
            if (slash != -1) {
                String totStr = crange.substring(slash + 1).trim();
                if (!"*".equals(totStr)) {
                    try { return Long.parseLong(totStr); } catch (NumberFormatException ignored) {}
                }
            }
        }
        if (clenHeader != null) {
            try { return rangeStart + Long.parseLong(clenHeader.trim()); } catch (NumberFormatException ignored) {}
        }
        return -1L;
    }

    private static int readMp4Int32BE(byte[] b, int off) {
        return ((b[off] & 0xFF) << 24) | ((b[off + 1] & 0xFF) << 16) | ((b[off + 2] & 0xFF) << 8) | (b[off + 3] & 0xFF);
    }

    private static boolean boxTypeEquals(byte[] b, int off, String type) {
        return off + 4 <= b.length &&
               b[off] == (byte) type.charAt(0) &&
               b[off + 1] == (byte) type.charAt(1) &&
               b[off + 2] == (byte) type.charAt(2) &&
               b[off + 3] == (byte) type.charAt(3);
    }

    private static long readMp4BoxSize(byte[] b, int off, int limit, int[] headerLenOut) {
        if (off + 8 > limit) return -1L;
        long sz = readMp4Int32BE(b, off) & 0xFFFFFFFFL;
        headerLenOut[0] = 8;
        if (sz == 1L) {
            if (off + 16 > limit) return -1L;
            long hi = readMp4Int32BE(b, off + 8) & 0xFFFFFFFFL;
            long lo = readMp4Int32BE(b, off + 12) & 0xFFFFFFFFL;
            sz = (hi << 32) | lo;
            headerLenOut[0] = 16;
        } else if (sz == 0L) {
            sz = limit - off;
        }
        return sz >= headerLenOut[0] ? sz : -1L;
    }

    private static String extractTrakHandler(byte[] b, int trakStart, int trakEnd) {
        int[] hl = new int[1];
        long trakSz = readMp4BoxSize(b, trakStart, trakEnd, hl);
        if (trakSz < 8) return "";
        int pos = trakStart + hl[0];
        while (pos + 8 <= trakEnd) {
            long sz = readMp4BoxSize(b, pos, trakEnd, hl);
            if (sz < 8 || pos + sz > trakEnd) break;
            if (boxTypeEquals(b, pos + 4, "mdia")) {
                int mPos = pos + hl[0];
                int mEnd = pos + (int) sz;
                while (mPos + 8 <= mEnd) {
                    long msz = readMp4BoxSize(b, mPos, mEnd, hl);
                    if (msz < 8 || mPos + msz > mEnd) break;
                    if (boxTypeEquals(b, mPos + 4, "hdlr") && mPos + 20 <= mEnd) {
                        return new String(b, mPos + 16, 4, StandardCharsets.US_ASCII);
                    }
                    mPos += (int) msz;
                }
            }
            pos += (int) sz;
        }
        return "";
    }

    /**
     * Converts a muxed progressive MP4 (e.g. YouTube itag=18 video+audio) into pure audio-only
     * in-place at fixed byte offsets by rewriting any 'vide' trak atom header to 'free'.
     * Preserves every stco/mdat byte offset 100% while preventing Chromium from treating <audio>
     * as a video player that pauses when minimized or buffering H.264 video packets.
     */
    private static int findMoovBounds(byte[] buf, int len, int[] outBounds) {
        int[] hl = new int[1];
        int off = 0;
        while (off + 8 <= len) {
            long sz = readMp4BoxSize(buf, off, len, hl);
            if (sz < 8) return 0; // wait for header / box
            if (boxTypeEquals(buf, off + 4, "moov")) {
                if (sz > 1024 * 1024L || off + sz > 1024 * 1024L) return -1;
                int needEnd = off + (int) sz;
                if (len < needEnd) {
                    outBounds[0] = off;
                    outBounds[1] = needEnd;
                    return 1; // moov started, waiting for completion
                }
                outBounds[0] = off;
                outBounds[1] = needEnd;
                return 2; // complete moov in buffer
            }
            if (off + sz > len) return 0;
            off += (int) sz;
        }
        return 0;
    }

    private static boolean patchMoovVideToFreeInPlace(byte[] buf, int moovStart, int moovEnd) {
        int[] hl = new int[1];
        boolean patchedVideo = false;
        int c = moovStart + 8;
        while (c + 8 <= moovEnd) {
            long csz = readMp4BoxSize(buf, c, moovEnd, hl);
            if (csz < 8 || c + csz > moovEnd) break;
            int cEnd = c + (int) csz;
            if (boxTypeEquals(buf, c + 4, "trak")) {
                String handler = extractTrakHandler(buf, c, cEnd);
                if ("vide".equals(handler)) {
                    buf[c + 4] = 'f';
                    buf[c + 5] = 'r';
                    buf[c + 6] = 'e';
                    buf[c + 7] = 'e';
                    patchedVideo = true;
                }
            }
            c = cEnd;
        }
        return patchedVideo;
    }

    /**
     * Fetches up to 128 KB (plus tail if moov > 128 KB) for warm pre-caching or mid-file starts,
     * keeping all fetched bytes in RAM with 'vide' trak patched to 'free'.
     */
    private static byte[] patchProgressiveMp4ToAudioOnly(String resolvedUrl, String ua, long[] totalSizeOut) {
        final int INITIAL_FETCH = 131072;
        try (FastHttpResponse headConn = openInnerTubeStreamConn(resolvedUrl, ua, "bytes=0-" + (INITIAL_FETCH - 1), 2)) {
            if (headConn.status >= 400 || headConn.body == null) return null;
            long total = parseTotalSizeFromContentRange(headConn.header("content-range"), 0L, headConn.header("content-length"));
            if (total > 0) totalSizeOut[0] = total;

            ByteArrayOutputStream rawOut = new ByteArrayOutputStream(INITIAL_FETCH);
            byte[] tmp = new byte[16384];
            int n;
            while ((n = headConn.body.read(tmp)) != -1) {
                rawOut.write(tmp, 0, n);
            }
            byte[] buf = rawOut.toByteArray();
            if (buf.length < 32) return null;

            int[] bounds = new int[2];
            int state = findMoovBounds(buf, buf.length, bounds);
            if (state == 1) {
                int needEnd = bounds[1];
                try (FastHttpResponse tailConn = openInnerTubeStreamConn(resolvedUrl, ua, "bytes=" + buf.length + "-" + (needEnd - 1), 1)) {
                    if (tailConn.status < 400 && tailConn.body != null) {
                        while ((n = tailConn.body.read(tmp)) != -1) {
                            rawOut.write(tmp, 0, n);
                        }
                        buf = rawOut.toByteArray();
                        state = findMoovBounds(buf, buf.length, bounds);
                    }
                }
            }
            if (state != 2) return null;
            if (!patchMoovVideToFreeInPlace(buf, bounds[0], bounds[1])) return null;
            return buf;
        } catch (Exception e) {
            Log.w(TAG, "MP4 audio-only patch fallback: " + e.getMessage());
            return null;
        }
    }

    private static int streamInnerTubeRange(
        String cacheKey,
        String resolvedUrl,
        String resolvedMime,
        String ua,
        long knownClen,
        byte[] patchedPrefix,
        boolean patchProgressiveInline,
        String rangeHeader,
        OutputStream out
    ) {
        long reqStart = 0;
        long reqEnd = -1;
        if (rangeHeader != null) {
            java.util.regex.Matcher rm = java.util.regex.Pattern.compile("bytes=(\\d+)-(\\d*)").matcher(rangeHeader);
            if (rm.find()) {
                try {
                    reqStart = Long.parseLong(rm.group(1));
                    if (!rm.group(2).isEmpty()) reqEnd = Long.parseLong(rm.group(2));
                } catch (NumberFormatException ignored) {}
            }
        }
        if (knownClen > 0 && reqStart >= knownClen) {
            return 416;
        }

        // Fallback if seeking directly past byte 0 before prefix is cached on a progressive MP4
        if (patchedPrefix == null && patchProgressiveInline && reqStart > 0) {
            long[] lenHolder = new long[] { knownClen };
            patchedPrefix = patchProgressiveMp4ToAudioOnly(resolvedUrl, ua, lenHolder);
            if (lenHolder[0] > 0) knownClen = lenHolder[0];
            if (patchedPrefix != null) {
                resolvedMime = "audio/mp4";
                INNERTUBE_STREAM_CACHE.put(cacheKey, new CachedInnerTubeStream(
                    resolvedUrl, resolvedMime, ua, knownClen, patchedPrefix, System.currentTimeMillis() + 90 * 60_000L
                ));
            }
        }

        // Fast RAM path when request range falls completely inside patched audio/mp4 prefix
        if (patchedPrefix != null && knownClen > 0 && reqStart < patchedPrefix.length) {
            long effectiveEnd = (reqEnd >= reqStart) ? Math.min(reqEnd, knownClen - 1) : (knownClen - 1);
            int prefixSliceEnd = (int) Math.min(effectiveEnd, (long) patchedPrefix.length - 1);
            int prefixWriteLen = prefixSliceEnd - (int) reqStart + 1;
            int outStatus = (rangeHeader != null) ? 206 : 200;
            String reason = outStatus == 206 ? "Partial Content" : "OK";
            long respLen = effectiveEnd - reqStart + 1;
            try {
                StringBuilder hdr = new StringBuilder();
                hdr.append("HTTP/1.1 ").append(outStatus).append(" ").append(reason).append("\r\n")
                   .append("Content-Type: ").append(resolvedMime).append("\r\n")
                   .append("Accept-Ranges: bytes\r\n")
                   .append("Access-Control-Allow-Origin: *\r\n")
                   .append("Content-Length: ").append(respLen).append("\r\n");
                if (outStatus == 206) {
                    hdr.append("Content-Range: bytes ").append(reqStart).append("-").append(effectiveEnd).append("/").append(knownClen).append("\r\n");
                }
                hdr.append("Connection: close\r\n\r\n");
                out.write(hdr.toString().getBytes(StandardCharsets.UTF_8));
                out.write(patchedPrefix, (int) reqStart, prefixWriteLen);
                long cursor = reqStart + prefixWriteLen;
                if (cursor > effectiveEnd) {
                    out.flush();
                    return 0;
                }
                final long CHUNK_SIZE = 6L * 1024L * 1024L;
                byte[] buf = new byte[32768];
                while (cursor <= effectiveEnd) {
                    long nextEnd = Math.min(effectiveEnd, cursor + CHUNK_SIZE - 1);
                    try (FastHttpResponse nextConn = openInnerTubeStreamConn(resolvedUrl, ua, "bytes=" + cursor + "-" + nextEnd)) {
                        if (nextConn.status >= 400) break;
                        long chunkRead = 0;
                        if (nextConn.body != null) {
                            int r;
                            while ((r = nextConn.body.read(buf)) != -1) {
                                out.write(buf, 0, r);
                                cursor += r;
                                chunkRead += r;
                            }
                        }
                        if (chunkRead <= 0) break;
                    }
                }
                out.flush();
                return 0;
            } catch (Exception ex) {
                return 1;
            }
        }

        final long CHUNK_SIZE = 6L * 1024L * 1024L;
        long cappedEnd = (reqEnd >= reqStart) ? Math.min(reqEnd, reqStart + CHUNK_SIZE - 1) : (reqStart + CHUNK_SIZE - 1);
        long firstEnd = (knownClen > 0) ? Math.min(cappedEnd, knownClen - 1) : cappedEnd;

        FastHttpResponse streamConn = null;
        boolean headersSent = false;
        try {
            streamConn = openInnerTubeStreamConn(resolvedUrl, ua, "bytes=" + reqStart + "-" + firstEnd);
            int st = streamConn.status;
            if (st >= 400) {
                streamConn.close();
                return st;
            }
            String ctype = streamConn.header("content-type");
            if (patchedPrefix != null || ctype == null || ctype.isEmpty()) ctype = resolvedMime;
            long totalSize = parseTotalSizeFromContentRange(streamConn.header("content-range"), reqStart, streamConn.header("content-length"));
            if (totalSize <= 0 && knownClen > 0) totalSize = knownClen;
            long finalEnd = (totalSize > 0)
                ? ((reqEnd >= reqStart) ? Math.min(reqEnd, totalSize - 1) : (totalSize - 1))
                : -1;

            byte[] inlineHeadBytes = null;
            if (patchProgressiveInline && patchedPrefix == null && reqStart == 0 && streamConn.body != null) {
                // Single-connection inline patch: buffer only up to moovEnd, rewrite vide->free, cache prefix, then keep pumping same socket
                ByteArrayOutputStream moovAcc = new ByteArrayOutputStream(98304);
                byte[] tmp = new byte[16384];
                int[] bounds = new int[2];
                int n;
                while (moovAcc.size() < 1024 * 1024 && (n = streamConn.body.read(tmp)) != -1) {
                    moovAcc.write(tmp, 0, n);
                    byte[] cur = moovAcc.toByteArray();
                    int mState = findMoovBounds(cur, cur.length, bounds);
                    if (mState == 2) {
                        if (patchMoovVideToFreeInPlace(cur, bounds[0], bounds[1])) {
                            ctype = "audio/mp4";
                            byte[] cachedSlice = new byte[bounds[1]];
                            System.arraycopy(cur, 0, cachedSlice, 0, bounds[1]);
                            INNERTUBE_STREAM_CACHE.put(cacheKey, new CachedInnerTubeStream(
                                resolvedUrl, "audio/mp4", ua, totalSize, cachedSlice, System.currentTimeMillis() + 90 * 60_000L
                            ));
                        }
                        inlineHeadBytes = cur;
                        break;
                    } else if (mState == -1) {
                        inlineHeadBytes = cur;
                        break;
                    }
                }
                if (inlineHeadBytes == null && moovAcc.size() > 0) {
                    inlineHeadBytes = moovAcc.toByteArray();
                }
            }

            int outStatus = (rangeHeader != null && totalSize > 0) ? 206 : 200;
            String reason = outStatus == 206 ? "Partial Content" : "OK";
            StringBuilder hdr = new StringBuilder();
            hdr.append("HTTP/1.1 ").append(outStatus).append(" ").append(reason).append("\r\n")
               .append("Content-Type: ").append(ctype).append("\r\n")
               .append("Accept-Ranges: bytes\r\n")
               .append("Access-Control-Allow-Origin: *\r\n");
            if (totalSize > 0) {
                long respLen = (finalEnd >= reqStart) ? (finalEnd - reqStart + 1) : totalSize;
                hdr.append("Content-Length: ").append(respLen).append("\r\n");
                if (outStatus == 206) {
                    hdr.append("Content-Range: bytes ").append(reqStart).append("-").append(finalEnd).append("/").append(totalSize).append("\r\n");
                }
            }
            hdr.append("Connection: close\r\n\r\n");
            out.write(hdr.toString().getBytes(StandardCharsets.UTF_8));
            headersSent = true;

            long cursor = reqStart;
            if (inlineHeadBytes != null && inlineHeadBytes.length > 0) {
                out.write(inlineHeadBytes);
                cursor += inlineHeadBytes.length;
                out.flush();
            }

            byte[] buf = new byte[32768];
            if (streamConn.body != null) {
                int r;
                while ((r = streamConn.body.read(buf)) != -1) {
                    out.write(buf, 0, r);
                    cursor += r;
                }
            }
            streamConn.close();
            streamConn = null;

            while (totalSize > 0 && cursor <= finalEnd) {
                long nextEnd = Math.min(finalEnd, cursor + CHUNK_SIZE - 1);
                try (FastHttpResponse nextConn = openInnerTubeStreamConn(resolvedUrl, ua, "bytes=" + cursor + "-" + nextEnd)) {
                    if (nextConn.status >= 400) break;
                    long chunkRead = 0;
                    if (nextConn.body != null) {
                        int r;
                        while ((r = nextConn.body.read(buf)) != -1) {
                            out.write(buf, 0, r);
                            cursor += r;
                            chunkRead += r;
                        }
                    }
                    if (chunkRead <= 0) break;
                }
            }
            out.flush();
            return 0;
        } catch (Exception ex) {
            return headersSent ? 1 : 502;
        } finally {
            if (streamConn != null) streamConn.close();
        }
    }

    private static List<JSONObject> fetchInnerTubeCandidates(
        String vid, String[] cfg, String qKey, String visitorData, int connMs, int readMs
    ) {
        String cName = cfg[0];
        String cVer = cfg[1];
        String cId = cfg[2];
        String ua = cfg[3];
        List<JSONObject> candidates = new ArrayList<>();
        try {
            URL u = new URL("https://www.youtube.com/youtubei/v1/player?prettyPrint=false");
            Map<String, String> pHdrs = new ConcurrentHashMap<>();
            pHdrs.put("Content-Type", "application/json");
            pHdrs.put("User-Agent", ua);
            pHdrs.put("X-YouTube-Client-Name", cId);
            pHdrs.put("X-YouTube-Client-Version", cVer);
            boolean sendVisitor = !"ANDROID".equals(cName) && !"IOS_PRODUCER".equals(cName) && visitorData != null && !visitorData.isEmpty();
            if (sendVisitor) {
                pHdrs.put("X-Goog-Visitor-Id", visitorData);
            }

            JSONObject client = new JSONObject();
            client.put("clientName", cName);
            client.put("clientVersion", cVer);
            client.put("hl", "en");
            client.put("gl", "IN");
            if (sendVisitor) {
                client.put("visitorData", visitorData);
            }
            if ("IOS".equals(cName)) {
                client.put("deviceModel", "iPhone16,2");
            } else if ("IOS_PRODUCER".equals(cName)) {
                client.put("deviceMake", "Apple");
                client.put("deviceModel", "iPhone16,2");
                client.put("osName", "iPhone");
                client.put("osVersion", "18.0");
            } else if ("ANDROID_VR".equals(cName)) {
                client.put("deviceMake", "Oculus");
                client.put("deviceModel", "Quest 3");
                client.put("androidSdkVersion", 32);
            } else {
                client.put("androidSdkVersion", 34);
            }
            JSONObject ctx = new JSONObject();
            ctx.put("client", client);
            JSONObject payload = new JSONObject();
            payload.put("videoId", vid);
            payload.put("contentCheckOk", true);
            payload.put("racyCheckOk", true);
            payload.put("context", ctx);

            byte[] bodyBytes = payload.toString().getBytes(StandardCharsets.UTF_8);
            try (FastHttpResponse pResp = executeHttpFast(u, "POST", pHdrs, bodyBytes, connMs, readMs)) {
                if (pResp.status == 200) {
                    String raw = readStreamUtf8(pResp.body, 2 * 1024 * 1024);
                    JSONObject json = new JSONObject(raw);
                    JSONObject rc = json.optJSONObject("responseContext");
                    if (!"ANDROID".equals(cName) && rc != null && !rc.optString("visitorData", "").isEmpty()) {
                        sInnerTubeVisitorData = rc.optString("visitorData");
                        sVisitorFetchedAt = System.currentTimeMillis();
                    }
                    JSONObject sd = json.optJSONObject("streamingData");
                    if (sd != null) {
                        List<JSONObject> audioFmts = new ArrayList<>();
                        List<JSONObject> progressiveFmts = new ArrayList<>();
                        JSONArray adaptive = sd.optJSONArray("adaptiveFormats");
                        JSONArray regular = sd.optJSONArray("formats");
                        if (adaptive != null) {
                            for (int i = 0; i < adaptive.length(); i++) {
                                JSONObject f = adaptive.optJSONObject(i);
                                if (f != null && f.optString("mimeType", "").contains("audio") && !f.optString("url", "").isEmpty()) {
                                    audioFmts.add(f);
                                }
                            }
                        }
                        if (regular != null) {
                            for (int i = 0; i < regular.length(); i++) {
                                JSONObject f = regular.optJSONObject(i);
                                if (f == null || f.optString("url", "").isEmpty()) continue;
                                String mt = f.optString("mimeType", "").toLowerCase();
                                if (mt.contains("audio")) {
                                    audioFmts.add(f);
                                } else if (mt.contains("mp4") && (f.optInt("itag", 0) == 18 || mt.contains("mp4a"))) {
                                    progressiveFmts.add(f);
                                }
                            }
                        }
                        audioFmts.sort((a, b) -> Integer.compare(a.optInt("bitrate", 0), b.optInt("bitrate", 0)));
                        List<JSONObject> mp4Pool = new ArrayList<>();
                        List<JSONObject> otherPool = new ArrayList<>();
                        for (JSONObject f : audioFmts) {
                            if (f.optString("mimeType", "").toLowerCase().contains("mp4")) {
                                mp4Pool.add(f);
                            } else {
                                otherPool.add(f);
                            }
                        }
                        List<JSONObject> primary = !mp4Pool.isEmpty() ? mp4Pool : audioFmts;
                        if (!primary.isEmpty()) {
                            JSONObject chosen;
                            if ("low".equals(qKey)) {
                                chosen = primary.get(0);
                            } else if ("medium".equals(qKey)) {
                                chosen = primary.get(primary.size() / 2);
                                for (JSONObject f : primary) {
                                    if (f.optInt("bitrate", 0) >= 96000) {
                                        chosen = f;
                                        break;
                                    }
                                }
                            } else {
                                chosen = primary.get(primary.size() - 1);
                            }
                            candidates.add(chosen);
                            for (int i = primary.size() - 1; i >= 0; i--) {
                                if (primary.get(i) != chosen) candidates.add(primary.get(i));
                            }
                        }
                        for (int i = otherPool.size() - 1; i >= 0; i--) {
                            candidates.add(otherPool.get(i));
                        }
                        progressiveFmts.sort((a, b) -> Integer.compare(a.optInt("itag", 0), b.optInt("itag", 0)));
                        for (JSONObject pf : progressiveFmts) {
                            candidates.add(pf);
                        }
                    }
                }
            }
        } catch (Exception ex) {
            Log.w(TAG, "InnerTube " + cName + " player fetch error for " + vid + ": " + ex.getMessage());
        }
        return candidates;
    }

    private static void handleInnerTubeStreamProxy(String videoId, boolean playMode, boolean warmOnly, String quality, boolean nocache, Map<String, String> headers, OutputStream out) {
        if (videoId == null || videoId.trim().isEmpty()) {
            sendJsonResponse(out, 400, "{\"error\":\"Missing video id\"}");
            return;
        }
        String vid = videoId.trim();
        String qKey = quality != null ? quality.toLowerCase() : "high";
        String cacheKey = vid + ":" + qKey;
        String rangeHeader = headers.get("range");

        if (!nocache && (playMode || warmOnly)) {
            CachedInnerTubeStream cached = INNERTUBE_STREAM_CACHE.get(cacheKey);
            if (cached != null && System.currentTimeMillis() < cached.expiresAt) {
                if (warmOnly) {
                    sendJsonResponse(out, 200, "{\"ok\":true,\"cached\":true}");
                    return;
                }
                boolean inlineProg = cached.patchedPrefix == null && cached.mime != null && !cached.mime.toLowerCase().contains("audio") && cached.mime.toLowerCase().contains("mp4");
                int res = streamInnerTubeRange(cacheKey, cached.url, cached.mime, cached.ua, cached.clenHint, cached.patchedPrefix, inlineProg, rangeHeader, out);
                if (res == 0 || res == 1) return;
                Log.w(TAG, "InnerTube cache retry status " + res + " for " + vid);
                INNERTUBE_STREAM_CACHE.remove(cacheKey);
            }
        }

        // Single-flight lock coalesces concurrent Chromium range probes for the same video/quality
        Object resolveLock = INNERTUBE_RESOLVE_LOCKS.computeIfAbsent(cacheKey, k -> new Object());
        CachedInnerTubeStream resolvedReady = null;
        boolean inlinePatchNeeded = false;
        int lastErrorStatus = 404;

        synchronized (resolveLock) {
            if (!nocache && (playMode || warmOnly)) {
                CachedInnerTubeStream again = INNERTUBE_STREAM_CACHE.get(cacheKey);
                if (again != null && System.currentTimeMillis() < again.expiresAt) {
                    resolvedReady = again;
                    inlinePatchNeeded = again.patchedPrefix == null && again.mime != null && !again.mime.toLowerCase().contains("audio") && again.mime.toLowerCase().contains("mp4");
                }
            }

            if (resolvedReady == null) {
                String[] iosCfg = { "IOS", "20.10.4", "5", "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)" };
                String[] androidCfg = { "ANDROID", "20.10.38", "3", "com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip" };
                String[] producerCfg = { "IOS_PRODUCER", "0.59.4", "92", "com.google.ios.youtube.producer/0.59.4" };
                String[] vrCfg = { "ANDROID_VR", "1.60.19", "28", "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; Quest 3 Build/SQ3A.220605.009.A1) gzip" };

                String cachedVisitor = sInnerTubeVisitorData;
                long nowMs = System.currentTimeMillis();
                boolean iosCapped = nowMs < CAPPED_CLIENTS_UNTIL.getOrDefault("IOS", 0L);
                boolean androidCapped = nowMs < CAPPED_CLIENTS_UNTIL.getOrDefault("ANDROID", 0L);
                int connMs = warmOnly ? 2500 : 2800;
                int readMs = warmOnly ? 3800 : 4800;

                // Race IOS, ANDROID, and IOS_PRODUCER in parallel (1 RTT) so capped clients never stall or require an extra round-trip
                Future<List<JSONObject>> iosFuture = !iosCapped
                    ? INNERTUBE_CLIENT_POOL.submit(() -> fetchInnerTubeCandidates(vid, iosCfg, qKey, cachedVisitor, connMs, readMs))
                    : null;
                Future<List<JSONObject>> androidFuture = !androidCapped
                    ? INNERTUBE_CLIENT_POOL.submit(() -> fetchInnerTubeCandidates(vid, androidCfg, qKey, cachedVisitor, connMs, readMs))
                    : null;
                Future<List<JSONObject>> producerFuture = INNERTUBE_CLIENT_POOL.submit(() -> fetchInnerTubeCandidates(vid, producerCfg, qKey, cachedVisitor, connMs, readMs));

                List<String[]> orderedClients = new ArrayList<>();
                List<List<JSONObject>> orderedCandidates = new ArrayList<>();
                if (iosFuture != null) {
                    try {
                        List<JSONObject> c = iosFuture.get();
                        if (!c.isEmpty()) { orderedClients.add(iosCfg); orderedCandidates.add(c); }
                    } catch (Exception ignored) {}
                }
                if (androidFuture != null) {
                    try {
                        List<JSONObject> c = androidFuture.get();
                        if (!c.isEmpty()) { orderedClients.add(androidCfg); orderedCandidates.add(c); }
                    } catch (Exception ignored) {}
                }
                try {
                    List<JSONObject> c = producerFuture.get();
                    if (!c.isEmpty()) { orderedClients.add(producerCfg); orderedCandidates.add(c); }
                } catch (Exception ignored) {}

                if (orderedClients.isEmpty()) {
                    List<JSONObject> vrC = fetchInnerTubeCandidates(vid, vrCfg, qKey, cachedVisitor, connMs, readMs);
                    if (!vrC.isEmpty()) { orderedClients.add(vrCfg); orderedCandidates.add(vrC); }
                }

                for (int ci = 0; ci < orderedClients.size(); ci++) {
                    String[] cfg = orderedClients.get(ci);
                    String cName = cfg[0];
                    String ua = cfg[3];
                    List<JSONObject> candidates = orderedCandidates.get(ci);
                    boolean clientAdaptiveKnownCapped = System.currentTimeMillis() < CAPPED_CLIENTS_UNTIL.getOrDefault(cName, 0L);

                    if (!playMode && !warmOnly) {
                        try {
                            JSONObject first = candidates.get(0);
                            JSONObject res = new JSONObject();
                            res.put("url", first.optString("url", ""));
                            res.put("mime", first.optString("mimeType", "audio/mp4"));
                            sendJsonResponse(out, 200, res.toString());
                        } catch (Exception e) {
                            sendJsonResponse(out, 500, "{\"error\":\"JSON error\"}");
                        }
                        return;
                    }

                    for (JSONObject cand : candidates) {
                        String resolvedUrl = cand.optString("url", null);
                        String resolvedMime = cand.optString("mimeType", "audio/mp4");
                        if (resolvedUrl == null || resolvedUrl.isEmpty()) continue;
                        long clenHint = parseContentLengthHint(cand);
                        boolean isProgressive = !resolvedMime.toLowerCase().contains("audio");
                        if (clientAdaptiveKnownCapped && !isProgressive) continue;
                        if (!isProgressive && !probeStreamBeyond1MiB(resolvedUrl, ua, clenHint)) {
                            Log.w(TAG, "InnerTube " + cName + " itag=" + cand.optInt("itag", 0) + " capped at 1 MiB (403) for " + vid + ", remembering client cap 10m");
                            clientAdaptiveKnownCapped = true;
                            CAPPED_CLIENTS_UNTIL.put(cName, System.currentTimeMillis() + 10 * 60_000L);
                            lastErrorStatus = 403;
                            continue;
                        }
                        byte[] patchedPrefix = null;
                        boolean isMp4Prog = isProgressive && resolvedMime.toLowerCase().contains("mp4");
                        boolean candInlinePatch = false;
                        if (isMp4Prog && warmOnly) {
                            long[] discoveredLen = new long[] { clenHint };
                            patchedPrefix = patchProgressiveMp4ToAudioOnly(resolvedUrl, ua, discoveredLen);
                            if (discoveredLen[0] > 0) clenHint = discoveredLen[0];
                            if (patchedPrefix != null) resolvedMime = "audio/mp4";
                        } else if (isMp4Prog) {
                            // Cold play: stream & patch moov inline on ONE HTTP connection with 0 discarded bytes
                            candInlinePatch = true;
                        }
                        CachedInnerTubeStream candStream = new CachedInnerTubeStream(
                            resolvedUrl, resolvedMime, ua, clenHint, patchedPrefix, System.currentTimeMillis() + 90 * 60_000L
                        );
                        if (warmOnly) {
                            if (INNERTUBE_STREAM_CACHE.size() > 120) INNERTUBE_STREAM_CACHE.clear();
                            INNERTUBE_STREAM_CACHE.put(cacheKey, candStream);
                            resolvedReady = candStream;
                            inlinePatchNeeded = candInlinePatch;
                            break;
                        }
                        if (INNERTUBE_STREAM_CACHE.size() > 120) INNERTUBE_STREAM_CACHE.clear();
                        INNERTUBE_STREAM_CACHE.put(cacheKey, candStream);
                        int st = streamInnerTubeRange(cacheKey, candStream.url, candStream.mime, candStream.ua, candStream.clenHint, candStream.patchedPrefix, candInlinePatch, rangeHeader, out);
                        if (st == 0 || st == 1) return;
                        INNERTUBE_STREAM_CACHE.remove(cacheKey);
                        lastErrorStatus = st;
                        Log.w(TAG, "InnerTube " + cName + " stream status " + st + " for " + vid + ", trying next candidate");
                    }
                    if (resolvedReady != null) break;
                }
            }
        }

        if (resolvedReady != null) {
            if (warmOnly) {
                sendJsonResponse(out, 200, "{\"ok\":true,\"cached\":true}");
                return;
            }
            int st = streamInnerTubeRange(cacheKey, resolvedReady.url, resolvedReady.mime, resolvedReady.ua, resolvedReady.clenHint, resolvedReady.patchedPrefix, inlinePatchNeeded, rangeHeader, out);
            if (st == 0 || st == 1) return;
            INNERTUBE_STREAM_CACHE.remove(cacheKey);
            lastErrorStatus = st;
            Log.w(TAG, "InnerTube cached stream status " + st + " for " + vid);
        }

        sendJsonResponse(out, lastErrorStatus, "{\"error\":\"Audio stream unavailable\"}");
    }

    public static void serveImportPlaylist(String url, OutputStream out) {
        String targetUrl = getQueryParam(url, "url");
        if (targetUrl == null || targetUrl.trim().isEmpty()) {
            sendJsonResponse(out, 400, "{\"ok\":false,\"error\":\"Missing playlist URL\"}");
            return;
        }
        String rawUrl = targetUrl.trim();
        try {
            // 1. Spotify Playlist (open.spotify.com/playlist/<id> or spotify:playlist:<id>)
            java.util.regex.Matcher spM = java.util.regex.Pattern
                .compile("(?:spotify\\.com/playlist/|spotify:playlist:)([A-Za-z0-9]+)")
                .matcher(rawUrl);
            if (spM.find()) {
                String spId = spM.group(1);
                HttpURLConnection conn = null;
                try {
                    URL u = new URL("https://open.spotify.com/embed/playlist/" + spId);
                    conn = (HttpURLConnection) u.openConnection();
                    conn.setRequestMethod("GET");
                    conn.setConnectTimeout(6000);
                    conn.setReadTimeout(8000);
                    conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36");
                    int st = conn.getResponseCode();
                    if (st != 200) {
                        sendJsonResponse(out, 502, "{\"ok\":false,\"error\":\"Spotify returned status " + st + "\"}");
                        return;
                    }
                    String html = readStreamUtf8(conn.getInputStream(), 2 * 1024 * 1024);
                    java.util.regex.Matcher nm = java.util.regex.Pattern
                        .compile("<script\\s+id=\"__NEXT_DATA__\"[^>]*>([\\s\\S]*?)</script>")
                        .matcher(html);
                    if (!nm.find()) {
                        sendJsonResponse(out, 502, "{\"ok\":false,\"error\":\"Unable to parse Spotify playlist (ensure it is public)\"}");
                        return;
                    }
                    JSONObject nextJson = new JSONObject(nm.group(1));
                    JSONObject entity = nextJson.optJSONObject("props")
                        .optJSONObject("pageProps")
                        .optJSONObject("state")
                        .optJSONObject("data")
                        .optJSONObject("entity");
                    if (entity == null) {
                        sendJsonResponse(out, 404, "{\"ok\":false,\"error\":\"Spotify playlist data unavailable\"}");
                        return;
                    }
                    String plTitle = entity.optString("name", entity.optString("title", "Spotify Playlist"));
                    String coverUrl = "";
                    JSONObject coverArt = entity.optJSONObject("coverArt");
                    if (coverArt != null && coverArt.optJSONArray("sources") != null && coverArt.optJSONArray("sources").length() > 0) {
                        coverUrl = coverArt.optJSONArray("sources").optJSONObject(0).optString("url", "");
                    }
                    JSONArray trackList = entity.optJSONArray("trackList");
                    JSONArray outTracks = new JSONArray();
                    if (trackList != null) {
                        for (int i = 0; i < trackList.length(); i++) {
                            JSONObject tr = trackList.optJSONObject(i);
                            if (tr == null) continue;
                            String tTitle = tr.optString("title", "").trim();
                            String tArtist = tr.optString("subtitle", "").replace('\u00A0', ' ').trim();
                            long durMs = tr.optLong("duration", 0L);
                            if (!tTitle.isEmpty()) {
                                JSONObject item = new JSONObject();
                                item.put("title", tTitle);
                                item.put("artist", tArtist);
                                item.put("durationSec", durMs > 0 ? Math.round(durMs / 1000.0) : 210);
                                outTracks.put(item);
                            }
                        }
                    }
                    JSONObject res = new JSONObject();
                    res.put("ok", true);
                    res.put("source", "spotify");
                    res.put("title", plTitle);
                    res.put("artworkUrl", coverUrl);
                    res.put("tracks", outTracks);
                    sendJsonResponse(out, 200, res.toString());
                    return;
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }

            // 2. YouTube / YouTube Music Playlist (list=...)
            java.util.regex.Matcher ytM = java.util.regex.Pattern
                .compile("[?&]list=([A-Za-z0-9_-]+)")
                .matcher(rawUrl);
            if (ytM.find()) {
                String listId = ytM.group(1);
                String browseId = listId.startsWith("VL") ? listId : ("VL" + listId);
                HttpURLConnection conn = null;
                try {
                    URL u = new URL("https://music.youtube.com/youtubei/v1/browse?prettyPrint=false");
                    conn = (HttpURLConnection) u.openConnection();
                    conn.setRequestMethod("POST");
                    conn.setDoOutput(true);
                    conn.setConnectTimeout(6000);
                    conn.setReadTimeout(9000);
                    conn.setRequestProperty("Content-Type", "application/json");
                    conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36");
                    JSONObject client = new JSONObject();
                    client.put("clientName", "WEB_REMIX");
                    client.put("clientVersion", "1.20241101.01.00");
                    client.put("hl", "en");
                    client.put("gl", "IN");
                    JSONObject ctx = new JSONObject();
                    ctx.put("client", client);
                    JSONObject body = new JSONObject();
                    body.put("browseId", browseId);
                    body.put("context", ctx);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(body.toString().getBytes(StandardCharsets.UTF_8));
                    }
                    if (conn.getResponseCode() != 200) {
                        sendJsonResponse(out, 502, "{\"ok\":false,\"error\":\"YouTube Music returned status " + conn.getResponseCode() + "\"}");
                        return;
                    }
                    String rawJson = readStreamUtf8(conn.getInputStream(), 4 * 1024 * 1024);
                    JSONObject root = new JSONObject(rawJson);
                    String[] metaOut = new String[] { "YouTube Playlist", "" };
                    JSONArray outTracks = new JSONArray();
                    java.util.Set<String> seenVid = new java.util.HashSet<>();
                    extractYtMusicPlaylistNodes(root, metaOut, outTracks, seenVid);
                    if (metaOut[1].isEmpty() && outTracks.length() > 0) {
                        metaOut[1] = outTracks.optJSONObject(0).optString("artworkUrl", "");
                    }
                    JSONObject res = new JSONObject();
                    res.put("ok", true);
                    res.put("source", "youtube");
                    res.put("title", metaOut[0]);
                    res.put("artworkUrl", metaOut[1]);
                    res.put("tracks", outTracks);
                    sendJsonResponse(out, 200, res.toString());
                    return;
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }

            sendJsonResponse(out, 400, "{\"ok\":false,\"error\":\"Unsupported URL. Paste a public Spotify, YouTube, or YouTube Music playlist link.\"}");
        } catch (Exception e) {
            sendJsonResponse(out, 500, "{\"ok\":false,\"error\":\"Failed to import playlist\"}");
        }
    }

    private static String extractRunsText(JSONObject obj) {
        if (obj == null) return "";
        JSONArray runs = obj.optJSONArray("runs");
        if (runs != null) {
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < runs.length(); i++) {
                JSONObject r = runs.optJSONObject(i);
                if (r != null) sb.append(r.optString("text", ""));
            }
            return sb.toString().trim();
        }
        return obj.optString("simpleText", "").trim();
    }

    private static int parseClockSec(String text) {
        if (text == null || text.isEmpty()) return 210;
        String[] parts = text.trim().split(":");
        try {
            if (parts.length == 2) return Integer.parseInt(parts[0]) * 60 + Integer.parseInt(parts[1]);
            if (parts.length == 3) return Integer.parseInt(parts[0]) * 3600 + Integer.parseInt(parts[1]) * 60 + Integer.parseInt(parts[2]);
        } catch (Exception ignored) {}
        return 210;
    }

    private static void extractYtMusicPlaylistNodes(Object node, String[] metaOut, JSONArray outTracks, java.util.Set<String> seenVid) {
        if (node == null) return;
        if (node instanceof JSONArray) {
            JSONArray arr = (JSONArray) node;
            for (int i = 0; i < arr.length(); i++) {
                extractYtMusicPlaylistNodes(arr.opt(i), metaOut, outTracks, seenVid);
            }
            return;
        }
        if (!(node instanceof JSONObject)) return;
        JSONObject obj = (JSONObject) node;

        JSONObject hdr = obj.optJSONObject("musicResponsiveHeaderRenderer");
        if (hdr == null) hdr = obj.optJSONObject("musicDetailHeaderRenderer");
        if (hdr != null) {
            String hTitle = extractRunsText(hdr.optJSONObject("title"));
            if (!hTitle.isEmpty()) metaOut[0] = hTitle;
            JSONObject th = hdr.optJSONObject("thumbnail");
            if (th != null) {
                JSONObject mtr = th.optJSONObject("musicThumbnailRenderer");
                JSONArray thumbs = mtr != null && mtr.optJSONObject("thumbnail") != null
                    ? mtr.optJSONObject("thumbnail").optJSONArray("thumbnails") : null;
                if (thumbs != null && thumbs.length() > 0) {
                    metaOut[1] = thumbs.optJSONObject(thumbs.length() - 1).optString("url", "");
                }
            }
        }

        JSONObject item = obj.optJSONObject("musicResponsiveListItemRenderer");
        if (item != null) {
            String videoId = "";
            JSONObject pData = item.optJSONObject("playlistItemData");
            if (pData != null) videoId = pData.optString("videoId", "");
            if (videoId.isEmpty()) {
                JSONObject ov = item.optJSONObject("overlay");
                JSONObject mto = ov != null ? ov.optJSONObject("musicItemThumbnailOverlayRenderer") : null;
                JSONObject cnt = mto != null ? mto.optJSONObject("content") : null;
                JSONObject mpb = cnt != null ? cnt.optJSONObject("musicPlayButtonRenderer") : null;
                JSONObject nav = mpb != null ? mpb.optJSONObject("playNavigationEndpoint") : null;
                JSONObject we = nav != null ? nav.optJSONObject("watchEndpoint") : null;
                if (we != null) videoId = we.optString("videoId", "");
            }
            if (!videoId.isEmpty() && !seenVid.contains(videoId) && outTracks.length() < 100) {
                seenVid.add(videoId);
                JSONArray flex = item.optJSONArray("flexColumns");
                String title = "";
                String artist = "";
                if (flex != null && flex.length() > 0) {
                    JSONObject c0 = flex.optJSONObject(0);
                    JSONObject r0 = c0 != null ? c0.optJSONObject("musicResponsiveListItemFlexColumnRenderer") : null;
                    if (r0 != null) title = extractRunsText(r0.optJSONObject("text"));
                }
                if (flex != null && flex.length() > 1) {
                    JSONObject c1 = flex.optJSONObject(1);
                    JSONObject r1 = c1 != null ? c1.optJSONObject("musicResponsiveListItemFlexColumnRenderer") : null;
                    if (r1 != null) {
                        artist = extractRunsText(r1.optJSONObject("text")).split("\\s*[•\\u2022]\\s*")[0].trim();
                    }
                }
                int durSec = 210;
                JSONArray fixed = item.optJSONArray("fixedColumns");
                if (fixed != null && fixed.length() > 0) {
                    JSONObject f0 = fixed.optJSONObject(0);
                    JSONObject rf = f0 != null ? f0.optJSONObject("musicResponsiveListItemFixedColumnRenderer") : null;
                    if (rf != null) durSec = parseClockSec(extractRunsText(rf.optJSONObject("text")));
                }
                if (!title.isEmpty()) {
                    try {
                        JSONObject tr = new JSONObject();
                        tr.put("title", title);
                        tr.put("artist", artist.isEmpty() ? "YouTube Music" : artist);
                        tr.put("videoId", videoId);
                        tr.put("durationSec", durSec);
                        tr.put("artworkUrl", "https://i.ytimg.com/vi/" + videoId + "/sddefault.jpg");
                        outTracks.put(tr);
                    } catch (Exception ignored) {}
                }
            }
            return;
        }

        java.util.Iterator<String> keys = obj.keys();
        while (keys.hasNext()) {
            String k = keys.next();
            extractYtMusicPlaylistNodes(obj.opt(k), metaOut, outTracks, seenVid);
        }
    }

    private static String readStreamUtf8(InputStream is, int maxBytes) throws IOException {
        if (is == null) return "";
        try (InputStream in = is) {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int total = 0;
            int n;
            while ((n = in.read(buf)) != -1) {
                total += n;
                if (total > maxBytes) break;
                baos.write(buf, 0, n);
            }
            return new String(baos.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static void sendJsonResponse(OutputStream out, int status, String json) {
        try {
            byte[] body = json.getBytes(StandardCharsets.UTF_8);
            String statusText = status == 200 ? "OK" : status == 400 ? "Bad Request" : status == 404 ? "Not Found" : "Error";
            String resp = "HTTP/1.1 " + status + " " + statusText + "\r\n" +
                          "Content-Type: application/json; charset=utf-8\r\n" +
                          "Access-Control-Allow-Origin: *\r\n" +
                          "Content-Length: " + body.length + "\r\n" +
                          "Connection: close\r\n\r\n";
            out.write(resp.getBytes(StandardCharsets.UTF_8));
            out.write(body);
            out.flush();
        } catch (Exception ignored) {}
    }

    public static void serveLocalAudio(Context context, String url, Map<String, String> headers, OutputStream out) {
        String idStr = getQueryParam(url, "id");
        if (idStr == null || idStr.isEmpty()) {
            idStr = getQueryParam(url, "trackId");
        }
        if (idStr == null || idStr.isEmpty()) {
            send404(out);
            return;
        }
        if (idStr.startsWith("local_")) {
            idStr = idStr.substring(6);
        }

        ParcelFileDescriptor pfd = null;
        FileInputStream fis = null;
        boolean headersSent = false;
        try {
            long id = Long.parseLong(idStr);
            Uri audioUri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id);
            pfd = context.getContentResolver().openFileDescriptor(audioUri, "r");
            if (pfd == null) {
                send404(out);
                return;
            }

            long totalLength = pfd.getStatSize();
            fis = new FileInputStream(pfd.getFileDescriptor());

            String rangeHeader = null;
            for (Map.Entry<String, String> entry : headers.entrySet()) {
                if ("range".equalsIgnoreCase(entry.getKey())) {
                    rangeHeader = entry.getValue();
                    break;
                }
            }

            String mime = getQueryParam(url, "mime");
            if (mime == null || mime.isEmpty()) {
                mime = "audio/mpeg";
            } else {
                mime = mime.replaceAll("[\\r\\n]", "");
            }

            if (totalLength < 0) {
                // Unknown size (virtual/cloud/pipe descriptor) -> stream without Content-Length or Range
                String header = "HTTP/1.1 200 OK\r\n" +
                                "Content-Type: " + mime + "\r\n" +
                                "Access-Control-Allow-Origin: *\r\n" +
                                "Connection: close\r\n\r\n";
                out.write(header.getBytes(StandardCharsets.UTF_8));
                headersSent = true;
                byte[] buf = new byte[65536];
                int r;
                while ((r = fis.read(buf)) != -1) {
                    out.write(buf, 0, r);
                }
                out.flush();
            } else if (rangeHeader != null && rangeHeader.toLowerCase().startsWith("bytes=")) {
                String rangeVal = rangeHeader.substring(6).trim();
                long start = 0;
                long end = totalLength - 1;
                boolean invalidRange = false;

                try {
                    int comma = rangeVal.indexOf(',');
                    if (comma != -1) {
                        rangeVal = rangeVal.substring(0, comma).trim();
                    }
                    int dash = rangeVal.indexOf('-');
                    if (dash == -1) {
                        invalidRange = true;
                    } else {
                        String startStr = rangeVal.substring(0, dash).trim();
                        String endStr = rangeVal.substring(dash + 1).trim();
                        if (startStr.isEmpty() && endStr.isEmpty()) {
                            invalidRange = true;
                        } else if (startStr.isEmpty()) {
                            // RFC 7233 suffix-byte-range: last N bytes
                            long suffixLen = Long.parseLong(endStr);
                            if (suffixLen <= 0) {
                                invalidRange = true;
                            } else {
                                start = Math.max(0L, totalLength - suffixLen);
                                end = totalLength - 1;
                            }
                        } else {
                            start = Long.parseLong(startStr);
                            end = endStr.isEmpty() ? (totalLength - 1) : Math.min(totalLength - 1, Long.parseLong(endStr));
                        }
                    }
                } catch (NumberFormatException nfe) {
                    invalidRange = true;
                }

                if (invalidRange || start < 0 || start >= totalLength || end < start) {
                    String resp = "HTTP/1.1 416 Range Not Satisfiable\r\n" +
                                  "Content-Range: bytes */" + totalLength + "\r\n" +
                                  "Access-Control-Allow-Origin: *\r\n" +
                                  "Connection: close\r\n\r\n";
                    out.write(resp.getBytes(StandardCharsets.UTF_8));
                    out.flush();
                    return;
                }

                long contentLength = end - start + 1;

                fis.getChannel().position(start);

                String header = "HTTP/1.1 206 Partial Content\r\n" +
                                "Content-Type: " + mime + "\r\n" +
                                "Accept-Ranges: bytes\r\n" +
                                "Content-Range: bytes " + start + "-" + end + "/" + totalLength + "\r\n" +
                                "Content-Length: " + contentLength + "\r\n" +
                                "Access-Control-Allow-Origin: *\r\n" +
                                "Access-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges\r\n" +
                                "Connection: close\r\n\r\n";
                out.write(header.getBytes(StandardCharsets.UTF_8));
                headersSent = true;

                byte[] buf = new byte[65536];
                long remaining = contentLength;
                while (remaining > 0) {
                    int toRead = (int) Math.min(buf.length, remaining);
                    int r = fis.read(buf, 0, toRead);
                    if (r <= 0) break;
                    out.write(buf, 0, r);
                    remaining -= r;
                }
                out.flush();
            } else {
                String header = "HTTP/1.1 200 OK\r\n" +
                                "Content-Type: " + mime + "\r\n" +
                                "Accept-Ranges: bytes\r\n" +
                                "Content-Length: " + totalLength + "\r\n" +
                                "Access-Control-Allow-Origin: *\r\n" +
                                "Access-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges\r\n" +
                                "Connection: close\r\n\r\n";
                out.write(header.getBytes(StandardCharsets.UTF_8));
                headersSent = true;

                byte[] buf = new byte[65536];
                int r;
                while ((r = fis.read(buf)) != -1) {
                    out.write(buf, 0, r);
                }
                out.flush();
            }
        } catch (Exception e) {
            Log.w(TAG, "Error streaming local audio track " + idStr + ": " + e.getMessage());
            try {
                if (!headersSent) {
                    send404(out);
                }
            } catch (Exception ignored) {}
        } finally {
            if (fis != null) {
                try { fis.close(); } catch (Exception ignored) {}
            }
            if (pfd != null) {
                try { pfd.close(); } catch (Exception ignored) {}
            }
        }
    }

    public static void serveLocalArt(Context context, String url, OutputStream out) {
        String idStr = getQueryParam(url, "id");
        String albumIdStr = getQueryParam(url, "albumId");

        if (idStr != null && idStr.startsWith("local_")) {
            idStr = idStr.substring(6);
        }
        if (albumIdStr != null && albumIdStr.startsWith("local_")) {
            albumIdStr = albumIdStr.substring(6);
        }

        byte[] artBytes = null;

        if (idStr != null && !idStr.isEmpty()) {
            MediaMetadataRetriever mmr = null;
            try {
                long id = Long.parseLong(idStr);
                Uri audioUri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id);
                mmr = new MediaMetadataRetriever();
                mmr.setDataSource(context, audioUri);
                artBytes = mmr.getEmbeddedPicture();
            } catch (Exception ignored) {
            } finally {
                if (mmr != null) {
                    try { mmr.release(); } catch (Exception ignored) {}
                }
            }

            if (artBytes == null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                try {
                    long id = Long.parseLong(idStr);
                    Uri audioUri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, id);
                    Bitmap thumb = context.getContentResolver().loadThumbnail(audioUri, new Size(300, 300), null);
                    if (thumb != null) {
                        ByteArrayOutputStream baos = new ByteArrayOutputStream();
                        thumb.compress(Bitmap.CompressFormat.JPEG, 85, baos);
                        artBytes = baos.toByteArray();
                        thumb.recycle();
                    }
                } catch (Exception ignored) {}
            }
        }

        if (artBytes == null && albumIdStr != null && !albumIdStr.isEmpty()) {
            try {
                long albumId = Long.parseLong(albumIdStr);
                Uri albumArtUri = ContentUris.withAppendedId(Uri.parse("content://media/external/audio/albumart"), albumId);
                try (InputStream is = context.getContentResolver().openInputStream(albumArtUri)) {
                    if (is != null) {
                        ByteArrayOutputStream baos = new ByteArrayOutputStream();
                        byte[] buf = new byte[8192];
                        int r;
                        while ((r = is.read(buf)) != -1) {
                            baos.write(buf, 0, r);
                        }
                        artBytes = baos.toByteArray();
                    }
                }
            } catch (Exception ignored) {}
        }

        if (artBytes != null && artBytes.length > 0) {
            try {
                String artMime = "image/jpeg";
                if (artBytes.length >= 4 && artBytes[0] == (byte) 0x89 && artBytes[1] == 0x50) {
                    artMime = "image/png";
                } else if (artBytes.length >= 12 && artBytes[0] == 'R' && artBytes[8] == 'W') {
                    artMime = "image/webp";
                }
                String header = "HTTP/1.1 200 OK\r\n" +
                                "Content-Type: " + artMime + "\r\n" +
                                "Content-Length: " + artBytes.length + "\r\n" +
                                "Access-Control-Allow-Origin: *\r\n" +
                                "Cache-Control: public, max-age=604800\r\n" +
                                "Connection: close\r\n\r\n";
                out.write(header.getBytes(StandardCharsets.UTF_8));
                out.write(artBytes);
                out.flush();
            } catch (Exception ignored) {}
        } else {
            send404(out);
        }
    }

    public static void send404(OutputStream out) {
        try {
            byte[] notFound = "Not Found".getBytes(StandardCharsets.UTF_8);
            String resp = "HTTP/1.1 404 Not Found\r\n" +
                          "Content-Type: text/plain\r\n" +
                          "Access-Control-Allow-Origin: *\r\n" +
                          "Content-Length: " + notFound.length + "\r\n" +
                          "Connection: close\r\n\r\n";
            out.write(resp.getBytes(StandardCharsets.UTF_8));
            out.write(notFound);
            out.flush();
        } catch (Exception ignored) {}
    }

    public static String getQueryParam(String url, String key) {
        int q = url.indexOf('?');
        if (q == -1 || q == url.length() - 1) return null;
        String queryString = url.substring(q + 1);
        String[] pairs = queryString.split("&");
        for (String pair : pairs) {
            int eq = pair.indexOf('=');
            if (eq != -1) {
                String k = pair.substring(0, eq);
                if (k.equalsIgnoreCase(key)) {
                    try {
                        return java.net.URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                    } catch (Exception e) {
                        return pair.substring(eq + 1);
                    }
                }
            }
        }
        return null;
    }

    public void discoverPartyHost(String code, DiscoveryCallback cb) {
        final ExecutorService targetExec;
        final boolean ownsExec;
        if (threadPool != null && !threadPool.isShutdown()) {
            targetExec = threadPool;
            ownsExec = false;
        } else {
            targetExec = Executors.newSingleThreadExecutor();
            ownsExec = true;
        }
        targetExec.execute(() -> {
          try {
            // 1. Check local device room first
            Room localRoom = rooms.get(code);
            if (localRoom != null && localRoom.host != null && !localRoom.host.closed) {
                cb.onResult(true, "127.0.0.1", localRoom.host.name);
                return;
            }

            // 2. Check default hotspot gateways (192.168.43.1, 192.168.50.1)
            String[] commonGateways = new String[]{"192.168.43.1", "192.168.50.1"};
            for (String gw : commonGateways) {
                String hostName = probeHttpRoom(gw, code, 250);
                if (hostName != null) {
                    cb.onResult(true, gw, hostName);
                    return;
                }
            }

            // 3. UDP Broadcast query on port 8766
            try (DatagramSocket clientUdp = new DatagramSocket()) {
                clientUdp.setBroadcast(true);
                clientUdp.setSoTimeout(450);

                String query = "VEENA_QUERY:" + code;
                byte[] queryBytes = query.getBytes(StandardCharsets.UTF_8);
                DatagramPacket broadcastPacket = new DatagramPacket(
                    queryBytes, queryBytes.length,
                    InetAddress.getByName("255.255.255.255"), UDP_DISCOVERY_PORT
                );
                clientUdp.send(broadcastPacket);

                byte[] recvBuf = new byte[1024];
                DatagramPacket recvPacket = new DatagramPacket(recvBuf, recvBuf.length);
                clientUdp.receive(recvPacket);

                String resp = new String(recvPacket.getData(), 0, recvPacket.getLength(), StandardCharsets.UTF_8).trim();

                if (resp.startsWith("VEENA_REPLY:")) {
                    String[] parts = resp.split(":", 5);
                    if (parts.length >= 5 && parts[1].equals(code)) {
                        String hostIp = parts[2];
                        String hostName = parts[4];
                        cb.onResult(true, hostIp, hostName);
                        return;
                    }
                }
            } catch (Exception ignored) {}

            // 4. Fast Subnet Parallel Probe fallback
            String localIp = getLocalWifiIp();
            if (localIp != null && !localIp.isEmpty() && !localIp.equals("127.0.0.1")) {
                int lastDot = localIp.lastIndexOf('.');
                if (lastDot != -1) {
                    String prefix = localIp.substring(0, lastDot + 1);
                    AtomicBoolean found = new AtomicBoolean(false);
                    ExecutorService scanPool = Executors.newFixedThreadPool(25);
                    try {
                        for (int i = 1; i <= 254; i++) {
                            final String targetIp = prefix + i;
                            if (targetIp.equals(localIp)) continue; // Skip self

                            scanPool.submit(() -> {
                                if (found.get()) return;
                                String hostName = probeHttpRoom(targetIp, code, 300);
                                if (hostName != null && found.compareAndSet(false, true)) {
                                    cb.onResult(true, targetIp, hostName);
                                }
                            });
                        }

                        scanPool.shutdown();
                        try {
                            scanPool.awaitTermination(1200, java.util.concurrent.TimeUnit.MILLISECONDS);
                        } catch (Exception ignored) {}
                    } finally {
                        scanPool.shutdownNow();
                    }

                    if (found.get()) return;
                }
            }

            cb.onResult(false, null, null);
          } finally {
              if (ownsExec) {
                  targetExec.shutdown();
              }
          }
        });
    }

    private String probeHttpRoom(String ip, String code, int timeoutMs) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL("http://" + ip + ":" + DEFAULT_PORT + "/api/party/room?code=" + code);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setRequestMethod("GET");
            int codeResp = conn.getResponseCode();
            if (codeResp == 200) {
                try (InputStream is = conn.getInputStream()) {
                    ByteArrayOutputStream baos = new ByteArrayOutputStream();
                    byte[] b = new byte[512];
                    int n;
                    while ((n = is.read(b)) != -1) baos.write(b, 0, n);
                    String jsonStr = new String(baos.toByteArray(), StandardCharsets.UTF_8);
                    JSONObject obj = new JSONObject(jsonStr);
                    if (obj.optBoolean("found", false)) {
                        return obj.optString("hostName", "Host");
                    }
                }
            }
        } catch (Exception ignored) {}
        finally {
            if (conn != null) conn.disconnect();
        }
        return null;
    }

    public String getLocalWifiIp() {
        String[] ips = MediaNotificationPlugin.resolveLocalNetworkIps(context);
        if (ips[0] != null && !ips[0].isEmpty()) return ips[0];
        if (ips[1] != null && !ips[1].isEmpty()) return ips[1];
        if (ips[2] != null && !ips[2].isEmpty()) return ips[2];
        return "127.0.0.1";
    }
}
