package com.veena.music;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MediaPlaybackService extends Service {
    public static final int NOTIFICATION_ID = 1001;
    public static final String ACTION_START_OR_UPDATE = "com.veena.music.ACTION_START_OR_UPDATE";
    public static final String ACTION_PAUSE_KEEP_ALIVE = "com.veena.music.ACTION_PAUSE_KEEP_ALIVE";
    public static final String ACTION_STOP = "com.veena.music.ACTION_STOP";

    private static volatile Notification activeNotification;
    private static volatile MediaPlaybackService sInstance;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private final ExecutorService wifiLockExecutor = Executors.newSingleThreadExecutor();

    public static void setNotification(Notification notification) {
        activeNotification = notification;
    }

    public static boolean isRunning() {
        return sInstance != null;
    }

    /**
     * Re-attaches foreground service state directly on the live service instance
     * without hitting Android 12+ background startForegroundService restrictions.
     */
    public static boolean reattachOrStart(Notification notification) {
        MediaPlaybackService svc = sInstance;
        if (svc == null || notification == null) return false;
        activeNotification = notification;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                svc.startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                svc.startForeground(NOTIFICATION_ID, notification);
            }
            svc.acquireWakeLock(4 * 60 * 60 * 1000L);
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    /**
     * Releases CPU wake lock and Wi-Fi lock when paused while keeping the foreground service
     * active (using the paused non-ongoing notification) so Android 13+/OxygenOS App Freezer
     * does not freeze the app process and resume from Control Panel stays instant.
     */
    public static boolean pauseKeepForeground(Notification notification) {
        MediaPlaybackService svc = sInstance;
        if (svc == null) return false;
        svc.releaseWakeLock();
        if (notification != null) {
            activeNotification = notification;
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    svc.startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
                } else {
                    svc.startForeground(NOTIFICATION_ID, notification);
                }
                return true;
            } catch (Exception ignored) {}
        }
        return false;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        sInstance = this;
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "VeenaMusic::MediaPlaybackWakeLock");
                wakeLock.setReferenceCounted(false);
            }
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                        : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                wifiLock = wm.createWifiLock(mode, "VeenaMusic::MediaStreamWifiLock");
                wifiLock.setReferenceCounted(false);
            }
        } catch (Exception ignored) {}
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_STOP;

        if (intent == null || ACTION_STOP.equals(action)) {
            releaseWakeLock();
            activeNotification = null;
            try { stopForeground(STOP_FOREGROUND_REMOVE); } catch (Exception ignored) {}
            cancelNotification();
            stopSelf();
            return START_NOT_STICKY;
        }

        Notification notif = activeNotification;
        if (notif == null) {
            notif = new NotificationCompat.Builder(this, MediaNotificationPlugin.CHANNEL_ID)
                    .setSmallIcon(android.R.drawable.ic_media_play)
                    .setContentTitle("Veena Music")
                    .setContentText("Playback active")
                    .setSilent(true)
                    .build();
        }

        if (ACTION_PAUSE_KEEP_ALIVE.equals(action)) {
            releaseWakeLock();
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(NOTIFICATION_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
                } else {
                    startForeground(NOTIFICATION_ID, notif);
                }
            } catch (Exception ignored) {}
            return START_NOT_STICKY;
        }

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIFICATION_ID, notif);
            }
        } catch (Exception ignored) {}

        acquireWakeLock(4 * 60 * 60 * 1000L);
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // Because audio lives in MainActivity's WebView, removing the app task ends playback:
        // always tear down the foreground service, MediaSession, PartyServer, and notification cleanly
        // so the notification never stays orphaned/sticky after the user closes Veena.
        releaseWakeLock();
        activeNotification = null;
        try {
            MediaNotificationPlugin.forceCleanupOnTaskRemoved(getApplicationContext());
        } catch (Exception ignored) {}
        try { stopForeground(STOP_FOREGROUND_REMOVE); } catch (Exception ignored) {}
        cancelNotification();
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    private void cancelNotification() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(NOTIFICATION_ID);
            }
        } catch (Exception ignored) {}
    }

    private void acquireWakeLock(long timeoutMs) {
        try {
            if (wakeLock != null) {
                if (wakeLock.isHeld()) wakeLock.release();
                wakeLock.acquire(timeoutMs);
            }
            final WifiManager.WifiLock wl = wifiLock;
            if (wl != null) {
                wifiLockExecutor.execute(() -> {
                    try {
                        if (!wl.isHeld()) wl.acquire();
                    } catch (Exception ignored) {}
                });
            }
        } catch (Exception ignored) {}
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
            final WifiManager.WifiLock wl = wifiLock;
            if (wl != null) {
                wifiLockExecutor.execute(() -> {
                    try {
                        if (wl.isHeld()) wl.release();
                    } catch (Exception ignored) {}
                });
            }
        } catch (Exception ignored) {}
    }

    @Override
    public void onDestroy() {
        sInstance = null;
        releaseWakeLock();
        try { stopForeground(STOP_FOREGROUND_REMOVE); } catch (Exception ignored) {}
        wifiLockExecutor.shutdown();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
