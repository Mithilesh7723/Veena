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
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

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

        public void close() {
            closed = true;
            try {
                socket.close();
            } catch (Exception ignored) {}
        }
    }

    public static class Room {
        public final String code;
        public Peer host;
        public final Map<String, Peer> peers = new ConcurrentHashMap<>();
        public volatile String currentPlaybackMsg = null;
        public volatile boolean djDemocracy = false;
        public volatile JSONArray queue = new JSONArray();
        public volatile int currentTrackIndex = 0;
        public volatile JSONObject currentTrack = null;
        public volatile boolean isPlaying = false;
        public volatile double position = 0;
        public volatile long anchorServerTime = 0;
        public volatile long lastActionTime = 0;

        public Room(String code) {
            this.code = code;
        }

        public void broadcast(String text, Peer exclude) {
            for (Peer p : peers.values()) {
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
                threadPool = Executors.newCachedThreadPool();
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
        } catch (Exception ignored) {}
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
            for (Peer p : r.peers.values()) {
                p.close();
            }
        }
        rooms.clear();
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
                Socket client = serverSocket.accept();
                client.setTcpNoDelay(true);
                if (threadPool != null && !threadPool.isShutdown()) {
                    threadPool.execute(() -> handleConnection(client));
                }
            } catch (Exception e) {
                if (!running) break;
                Log.w(TAG, "Accept error: " + e.getMessage());
            }
        }
    }

    private void handleConnection(Socket client) {
        try {
            InputStream in = client.getInputStream();
            OutputStream out = client.getOutputStream();

            // Read raw HTTP headers until \r\n\r\n
            ByteArrayOutputStream headerBuf = new ByteArrayOutputStream();
            int b;
            int match = 0;
            byte[] endPattern = new byte[]{'\r', '\n', '\r', '\n'};

            while ((b = in.read()) != -1) {
                headerBuf.write(b);
                if (b == endPattern[match]) {
                    match++;
                    if (match == endPattern.length) break;
                } else {
                    match = (b == endPattern[0]) ? 1 : 0;
                }
                if (headerBuf.size() > 16384) break; // Limit header size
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
            String method = reqParts.length > 0 ? reqParts[0] : "GET";
            String path = reqParts.length > 1 ? reqParts[1] : "/";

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
            handleLocalAudio(url, headers, out);
            return;
        }

        if (url.startsWith("/local-art")) {
            handleLocalArt(url, out);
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

        // Clean query string
        String path = url;
        int q = path.indexOf('?');
        if (q != -1) {
            path = path.substring(0, q);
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

    private void handleWebSocket(Socket client, InputStream in, OutputStream out, String wsKey) {
        Peer peer = null;
        Room currentRoom = null;
        try {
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

            // Frame reading loop
            while (running && !peer.closed && !client.isClosed()) {
                int b0 = in.read();
                if (b0 == -1) break;

                int opcode = b0 & 0x0F;

                int b1 = in.read();
                if (b1 == -1) break;
                boolean masked = (b1 & 0x80) != 0;
                long len = b1 & 0x7F;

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

                byte[] mask = new byte[4];
                if (masked) {
                    readFully(in, mask);
                }

                byte[] payload = new byte[(int) len];
                readFully(in, payload);

                if (masked) {
                    for (int i = 0; i < payload.length; i++) {
                        payload[i] ^= mask[i % 4];
                    }
                }

                if (opcode == 0x8) {
                    // Close frame
                    break;
                } else if (opcode == 0x9) {
                    // Ping -> reply Pong
                    synchronized (peer) {
                        out.write(new byte[]{(byte) 0x8A, 0x00});
                        out.flush();
                    }
                } else if (opcode == 0x1) {
                    // Text frame
                    String msgText = new String(payload, StandardCharsets.UTF_8);
                    try {
                        JSONObject msg = new JSONObject(msgText);
                        String type = msg.optString("type", "");

                        if ("join".equals(type)) {
                            String code = msg.optString("code", "").trim();
                            String role = msg.optString("role", "guest");
                            String name = msg.optString("name", "Listener");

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
                                    rooms.put(code, currentRoom);
                                }
                                currentRoom.host = peer;
                                JSONArray q = msg.optJSONArray("queue");
                                if (q != null && q.length() > 0) {
                                    currentRoom.queue = q;
                                    currentRoom.currentTrackIndex = msg.optInt("currentTrackIndex", 0);
                                    if (currentRoom.currentTrackIndex < currentRoom.queue.length()) {
                                        currentRoom.currentTrack = currentRoom.queue.optJSONObject(currentRoom.currentTrackIndex);
                                    }
                                }
                            }

                            currentRoom.peers.put(peer.id, peer);

                            // Reply room_state with full state and synchronized queue
                            JSONObject roomState = new JSONObject();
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
                            playbackObj.put("position", currentRoom.position);
                            playbackObj.put("anchorServerTime", currentRoom.anchorServerTime);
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
                            peer.sendWsText(roomState.toString());

                            // Broadcast peer_joined to other members
                            JSONObject joinedObj = new JSONObject();
                            joinedObj.put("type", "peer_joined");
                            JSONObject pInfo = new JSONObject();
                            pInfo.put("id", peer.id);
                            pInfo.put("name", peer.name);
                            pInfo.put("isHost", peer.isHost);
                            pInfo.put("lagMs", peer.lagMs);
                            pInfo.put("driftMs", 0);
                            pInfo.put("connected", true);
                            joinedObj.put("peer", pInfo);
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
                                    currentRoom.queue = q;
                                    currentRoom.currentTrackIndex = msg.optInt("currentTrackIndex", 0);
                                    if (currentRoom.currentTrackIndex < currentRoom.queue.length()) {
                                        currentRoom.currentTrack = currentRoom.queue.optJSONObject(currentRoom.currentTrackIndex);
                                    }
                                    JSONObject syncQ = new JSONObject();
                                    syncQ.put("type", "queue_synced");
                                    syncQ.put("queue", currentRoom.queue);
                                    syncQ.put("currentTrackIndex", currentRoom.currentTrackIndex);
                                    if (currentRoom.currentTrack != null) {
                                        syncQ.put("currentTrack", currentRoom.currentTrack);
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
                                long now = System.currentTimeMillis();
                                if (now - currentRoom.lastActionTime >= 400 && currentRoom.queue != null && currentRoom.queue.length() > 0) {
                                    currentRoom.lastActionTime = now;
                                    currentRoom.currentTrackIndex = (currentRoom.currentTrackIndex + 1) % currentRoom.queue.length();
                                    currentRoom.currentTrack = currentRoom.queue.optJSONObject(currentRoom.currentTrackIndex);
                                    currentRoom.isPlaying = true;
                                    currentRoom.position = 0;
                                    currentRoom.anchorServerTime = now + 350;

                                    JSONObject change = new JSONObject();
                                    change.put("type", "track_changed");
                                    change.put("track", currentRoom.currentTrack);
                                    change.put("queueIndex", currentRoom.currentTrackIndex);
                                    change.put("position", 0);
                                    change.put("scheduledAt", currentRoom.anchorServerTime);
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
                                long now = System.currentTimeMillis();
                                if (now - currentRoom.lastActionTime >= 400 && currentRoom.queue != null && currentRoom.queue.length() > 0) {
                                    currentRoom.lastActionTime = now;
                                    currentRoom.currentTrackIndex = Math.max(0, currentRoom.currentTrackIndex - 1);
                                    currentRoom.currentTrack = currentRoom.queue.optJSONObject(currentRoom.currentTrackIndex);
                                    currentRoom.isPlaying = true;
                                    currentRoom.position = 0;
                                    currentRoom.anchorServerTime = now + 350;

                                    JSONObject change = new JSONObject();
                                    change.put("type", "track_changed");
                                    change.put("track", currentRoom.currentTrack);
                                    change.put("queueIndex", currentRoom.currentTrackIndex);
                                    change.put("position", 0);
                                    change.put("scheduledAt", currentRoom.anchorServerTime);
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
                                long now = System.currentTimeMillis();
                                if ("broadcast_play".equals(type)) {
                                    JSONObject trk = msg.optJSONObject("track");
                                    if (trk != null) currentRoom.currentTrack = trk;
                                    currentRoom.isPlaying = true;
                                    currentRoom.position = msg.optDouble("position", 0.0);
                                    currentRoom.anchorServerTime = msg.optLong("scheduledAt", now + 250);
                                } else if ("broadcast_pause".equals(type)) {
                                    currentRoom.isPlaying = false;
                                    currentRoom.position = msg.optDouble("position", currentRoom.position);
                                    currentRoom.anchorServerTime = now;
                                } else if ("broadcast_seek".equals(type)) {
                                    currentRoom.position = msg.optDouble("position", 0.0);
                                    currentRoom.anchorServerTime = now + 200;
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
                    currentRoom.peers.remove(peer.id);
                    if (currentRoom.host == peer) {
                        currentRoom.host = null;
                    }
                    try {
                        JSONObject leftObj = new JSONObject();
                        leftObj.put("type", "peer_left");
                        leftObj.put("peerId", peer.id);
                        currentRoom.broadcast(leftObj.toString(), null);
                    } catch (Exception ignored) {}

                    if (currentRoom.peers.isEmpty()) {
                        rooms.remove(currentRoom.code);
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

    private void handleLocalAudio(String url, Map<String, String> headers, OutputStream out) {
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
            }

            if (rangeHeader != null && rangeHeader.startsWith("bytes=")) {
                String rangeVal = rangeHeader.substring(6).trim();
                long start = 0;
                long end = totalLength - 1;

                int dash = rangeVal.indexOf('-');
                if (dash != -1) {
                    String startStr = rangeVal.substring(0, dash).trim();
                    String endStr = rangeVal.substring(dash + 1).trim();
                    if (!startStr.isEmpty()) {
                        start = Long.parseLong(startStr);
                    }
                    if (!endStr.isEmpty()) {
                        end = Long.parseLong(endStr);
                    }
                }

                if (start >= totalLength) {
                    String resp = "HTTP/1.1 416 Range Not Satisfiable\r\n" +
                                  "Content-Range: bytes */" + totalLength + "\r\n" +
                                  "Access-Control-Allow-Origin: *\r\n" +
                                  "Connection: close\r\n\r\n";
                    out.write(resp.getBytes(StandardCharsets.UTF_8));
                    out.flush();
                    return;
                }

                if (end >= totalLength) {
                    end = totalLength - 1;
                }
                long contentLength = end - start + 1;

                fis.getChannel().position(start);

                String header = "HTTP/1.1 206 Partial Content\r\n" +
                                "Content-Type: " + mime + "\r\n" +
                                "Accept-Ranges: bytes\r\n" +
                                "Content-Range: bytes " + start + "-" + end + "/" + totalLength + "\r\n" +
                                "Content-Length: " + contentLength + "\r\n" +
                                "Access-Control-Allow-Origin: *\r\n" +
                                "Connection: close\r\n\r\n";
                out.write(header.getBytes(StandardCharsets.UTF_8));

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
                                "Connection: close\r\n\r\n";
                out.write(header.getBytes(StandardCharsets.UTF_8));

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
                send404(out);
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

    private void handleLocalArt(String url, OutputStream out) {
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
                InputStream is = context.getContentResolver().openInputStream(albumArtUri);
                if (is != null) {
                    ByteArrayOutputStream baos = new ByteArrayOutputStream();
                    byte[] buf = new byte[8192];
                    int r;
                    while ((r = is.read(buf)) != -1) {
                        baos.write(buf, 0, r);
                    }
                    is.close();
                    artBytes = baos.toByteArray();
                }
            } catch (Exception ignored) {}
        }

        if (artBytes != null && artBytes.length > 0) {
            try {
                String header = "HTTP/1.1 200 OK\r\n" +
                                "Content-Type: image/jpeg\r\n" +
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

    private void send404(OutputStream out) {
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

    private String getQueryParam(String url, String key) {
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
        if (threadPool == null || threadPool.isShutdown()) {
            cb.onResult(false, null, null);
            return;
        }
        threadPool.execute(() -> {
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
            try {
                DatagramSocket clientUdp = new DatagramSocket();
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
                clientUdp.close();

                if (resp.startsWith("VEENA_REPLY:")) {
                    String[] parts = resp.split(":");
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

                    if (found.get()) return;
                }
            }

            cb.onResult(false, null, null);
        });
    }

    private String probeHttpRoom(String ip, String code, int timeoutMs) {
        try {
            URL url = new URL("http://" + ip + ":" + DEFAULT_PORT + "/api/party/room?code=" + code);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs);
            conn.setRequestMethod("GET");
            int codeResp = conn.getResponseCode();
            if (codeResp == 200) {
                InputStream is = conn.getInputStream();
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
        } catch (Exception ignored) {}
        return null;
    }

    public String getLocalWifiIp() {
        try {
            List<NetworkInterface> interfaces = Collections.list(NetworkInterface.getNetworkInterfaces());
            for (NetworkInterface intf : interfaces) {
                if (!intf.isUp()) continue;
                String name = intf.getName().toLowerCase();
                if (name.startsWith("ap") || name.contains("softap") || name.startsWith("swlan") || name.startsWith("wlan") || name.startsWith("rndis")) {
                    List<InetAddress> addrs = Collections.list(intf.getInetAddresses());
                    for (InetAddress addr : addrs) {
                        if (!addr.isLoopbackAddress() && addr instanceof Inet4Address) {
                            return addr.getHostAddress();
                        }
                    }
                }
            }
        } catch (Exception ignored) {}
        return "127.0.0.1";
    }
}
