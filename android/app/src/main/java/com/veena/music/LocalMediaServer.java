package com.veena.music;

import android.content.Context;
import android.util.Log;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * Private loopback-only (127.0.0.1) HTTP server dedicated to streaming on-device
 * MediaStore audio files (/local-audio) and artwork (/local-art).
 * Completely isolated from PartyServer (0.0.0.0:8765) so stopping Party Mode
 * never disrupts local playback, and local files remain inaccessible from LAN.
 */
public class LocalMediaServer {

    private static final String TAG = "VeenaLocalMedia";
    public static final int PREFERRED_PORT = 8767;

    private final Context context;
    private ServerSocket serverSocket;
    private ExecutorService threadPool;
    private volatile boolean running = false;
    private volatile int boundPort = PREFERRED_PORT;

    public LocalMediaServer(Context context) {
        this.context = context.getApplicationContext();
    }

    public synchronized boolean start() {
        if (isRunning()) return true;
        try {
            InetAddress loopback = InetAddress.getByName("127.0.0.1");
            serverSocket = new ServerSocket();
            serverSocket.setReuseAddress(true);
            try {
                serverSocket.bind(new InetSocketAddress(loopback, PREFERRED_PORT), 25);
            } catch (Exception portBusy) {
                serverSocket.bind(new InetSocketAddress(loopback, 0), 25);
            }
            boundPort = serverSocket.getLocalPort();
            if (threadPool == null || threadPool.isShutdown()) {
                threadPool = new ThreadPoolExecutor(
                        2,
                        32,
                        60L,
                        TimeUnit.SECONDS,
                        new SynchronousQueue<>(),
                        new ThreadPoolExecutor.AbortPolicy()
                );
            }
            running = true;
            threadPool.execute(this::acceptLoop);
            Log.i(TAG, "LocalMediaServer listening on 127.0.0.1:" + boundPort);
            return true;
        } catch (Exception e) {
            Log.e(TAG, "Failed to start LocalMediaServer: " + e.getMessage(), e);
            stop();
            return false;
        }
    }

    public synchronized void stop() {
        running = false;
        if (serverSocket != null) {
            try { serverSocket.close(); } catch (Exception ignored) {}
            serverSocket = null;
        }
        if (threadPool != null) {
            threadPool.shutdownNow();
            threadPool = null;
        }
    }

    public boolean isRunning() {
        return running && serverSocket != null && !serverSocket.isClosed();
    }

    public int getPort() {
        return boundPort;
    }

    private void acceptLoop() {
        while (running && serverSocket != null && !serverSocket.isClosed()) {
            try {
                final Socket client = serverSocket.accept();
                client.setTcpNoDelay(true);
                if (threadPool != null && !threadPool.isShutdown()) {
                    try {
                        threadPool.execute(() -> handleClient(client));
                    } catch (Exception rejected) {
                        try { client.close(); } catch (Exception ignored) {}
                    }
                } else {
                    try { client.close(); } catch (Exception ignored) {}
                }
            } catch (Exception e) {
                if (!running) break;
            }
        }
    }

    private void handleClient(Socket client) {
        try {
            client.setSoTimeout(30000);
            InputStream in = new BufferedInputStream(client.getInputStream(), 4096);
            OutputStream out = client.getOutputStream();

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
                if (headerBuf.size() > 16384) {
                    client.close();
                    return;
                }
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
            String[] reqParts = lines[0].split(" ");
            if (reqParts.length < 2) {
                client.close();
                return;
            }
            String method = reqParts[0];
            String url = reqParts[1];

            if ("OPTIONS".equalsIgnoreCase(method)) {
                String resp = "HTTP/1.1 204 No Content\r\n" +
                              "Access-Control-Allow-Origin: *\r\n" +
                              "Access-Control-Allow-Methods: GET, OPTIONS\r\n" +
                              "Access-Control-Allow-Headers: Content-Type, Range\r\n\r\n";
                out.write(resp.getBytes(StandardCharsets.UTF_8));
                out.flush();
                client.close();
                return;
            }

            Map<String, String> headers = new ConcurrentHashMap<>();
            for (int i = 1; i < lines.length; i++) {
                int colon = lines[i].indexOf(':');
                if (colon != -1) {
                    headers.put(lines[i].substring(0, colon).trim().toLowerCase(),
                                lines[i].substring(colon + 1).trim());
                }
            }

            if (url.startsWith("/karaoke-audio?")) {
                try {
                    serveKaraokeAudio(url, headers.get("range"), out);
                } catch (Exception e) {
                    Log.w(TAG, "Audio range closed: " + e.getClass().getSimpleName());
                }
            } else if (url.startsWith("/local-audio")) {
                PartyServer.serveLocalAudio(context, url, headers, out);
            } else if (url.startsWith("/local-art")) {
                PartyServer.serveLocalArt(context, url, out);
            } else if (url.startsWith("/innertube-stream")) {
                PartyServer.serveInnerTubeStream(url, headers, out);
            } else if (url.startsWith("/import-playlist")) {
                PartyServer.serveImportPlaylist(url, out);
            } else {
                byte[] notFound = "Not Found".getBytes(StandardCharsets.UTF_8);
                String resp = "HTTP/1.1 404 Not Found\r\n" +
                              "Content-Type: text/plain\r\n" +
                              "Content-Length: " + notFound.length + "\r\n" +
                              "Connection: close\r\n\r\n";
                out.write(resp.getBytes(StandardCharsets.UTF_8));
                out.write(notFound);
                out.flush();
            }
            client.close();
        } catch (Exception ignored) {
            try { client.close(); } catch (Exception ignored2) {}
        }
    }

    // Keep range requests on the same recording when the CDN omits CORS headers.
    private static void serveKaraokeAudio(String request, String range, OutputStream out) throws Exception {
        String source = android.net.Uri.parse(request).getQueryParameter("src");
        if (source == null) return;
        URI uri = new URI(source);
        try {
            serveSaavnRange(uri, range, out, 0);
        } catch (java.net.ConnectException transientFailure) {
            // A connection refusal occurs before any bytes reach the media decoder.
            Thread.sleep(450);
            serveSaavnRange(uri, range, out, 0);
        }
    }

    private static void serveSaavnRange(URI uri, String range, OutputStream out, int redirects) throws Exception {
        String host = uri.getHost();
        if (!"https".equals(uri.getScheme()) || host == null || !host.endsWith(".saavncdn.com")
                || uri.getUserInfo() != null || uri.getPort() != -1 || !uri.getPath().endsWith(".mp4")) return;
        HttpURLConnection connection = (HttpURLConnection) uri.toURL().openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(3000);
            connection.setReadTimeout(8000);
            connection.setRequestProperty("Accept-Encoding", "identity");
            connection.setRequestProperty("Referer", "https://www.jiosaavn.com/");
            if (range != null && range.matches("bytes=[0-9]+-[0-9]*")) {
                connection.setRequestProperty("Range", range);
            }
            int status = connection.getResponseCode();
            if (status >= 300 && status < 400 && redirects < 3) {
                String location = connection.getHeaderField("Location");
                if (location != null) {
                    serveSaavnRange(uri.resolve(location), range, out, redirects + 1);
                    return;
                }
            }
            if (status != 200 && status != 206) {
                Log.w(TAG, "Audio range request failed: HTTP " + status);
                out.write("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                return;
            }
            StringBuilder response = new StringBuilder(status == 206
                    ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
            response.append("Content-Type: audio/mp4\r\nAccess-Control-Allow-Origin: https://localhost\r\n")
                    .append("Accept-Ranges: bytes\r\nConnection: close\r\n");
            for (String name : new String[]{"Content-Length", "Content-Range"}) {
                String value = connection.getHeaderField(name);
                if (value != null) response.append(name).append(": ").append(value).append("\r\n");
            }
            out.write(response.append("\r\n").toString().getBytes(StandardCharsets.US_ASCII));
            try (InputStream input = connection.getInputStream()) {
                byte[] buffer = new byte[32768];
                int count;
                while ((count = input.read(buffer)) != -1) out.write(buffer, 0, count);
                out.flush();
            }
        } finally {
            connection.disconnect();
        }
    }
}
