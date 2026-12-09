package com.veena.music;

import android.content.Context;
import android.util.Log;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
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
            client.setSoTimeout(10000);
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

            if (url.startsWith("/local-audio")) {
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
}
