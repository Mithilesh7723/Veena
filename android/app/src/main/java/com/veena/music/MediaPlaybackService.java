package com.veena.music;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;

public class MediaPlaybackService extends Service {
    public static final int NOTIFICATION_ID = 1001;
    public static final String ACTION_START_OR_UPDATE = "com.veena.music.ACTION_START_OR_UPDATE";
    public static final String ACTION_PAUSE_KEEP_ALIVE = "com.veena.music.ACTION_PAUSE_KEEP_ALIVE";
    public static final String ACTION_STOP = "com.veena.music.ACTION_STOP";

    private static volatile Notification activeNotification;
    private static volatile MediaPlaybackService sInstance;
    private PowerManager.WakeLock wakeLock;

    public static void setNotification(Notification notification) {
        activeNotification = notification;
    }

    public static boolean isRunning() {
        return sInstance != null;
    }

    /**
     * Releases CPU wake lock and detaches foreground state directly when paused,
     * avoiding redundant startForegroundService calls that re-pin the notification.
     */
    public static void detachOnPause() {
        MediaPlaybackService svc = sInstance;
        if (svc == null) return;
        svc.releaseWakeLock();
        try {
            svc.stopForeground(STOP_FOREGROUND_DETACH);
        } catch (Exception ignored) {}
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
            // Release Partial WakeLock immediately on Pause and detach foreground so the user can swipe away.
            releaseWakeLock();
            try { stopForeground(STOP_FOREGROUND_DETACH); } catch (Exception ignored) {}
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
        } catch (Exception ignored) {}
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {}
    }

    @Override
    public void onDestroy() {
        sInstance = null;
        releaseWakeLock();
        try { stopForeground(STOP_FOREGROUND_REMOVE); } catch (Exception ignored) {}
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
