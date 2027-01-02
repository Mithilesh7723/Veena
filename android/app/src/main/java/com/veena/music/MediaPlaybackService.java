package com.veena.music;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.Service;
import android.media.AudioManager;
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
    final class LocalBinder extends android.os.Binder {
        MediaPlaybackService service(){return MediaPlaybackService.this;}
    }
    private final LocalBinder binder=new LocalBinder();
    private final java.util.Map<String,NativeDeck> decks=new java.util.HashMap<>();

    // Share a single focus request across the two decks during a crossfade.
    private boolean hasFocus, transientPause;
    static boolean seekNative(long pos){
        MediaPlaybackService svc=sInstance;
        if(svc!=null)for(NativeDeck d:svc.decks.values())if(d.active){d.seek(pos);return true;}
        return false;
    }
    static boolean handleNative(String action){
        MediaPlaybackService svc=sInstance;
        if(svc==null)return false;
        for(NativeDeck d:svc.decks.values())if(d.active){
            if(d.ended())return false;
            if("next".equals(action) && d.running())return d.skip();
            if(!"pause".equals(action)&&!"play".equals(action))return false;
            svc.transientPause=false;
            if("play".equals(action)&&!svc.acquireFocus())return true;
            d.transport(action);
            if("pause".equals(action))svc.dropIdleFocus();
            return true;
        }
        return false;
    }
    private final AudioManager.OnAudioFocusChangeListener focusListener=change -> {
        if(!hasFocus)return;
        if(change==AudioManager.AUDIOFOCUS_GAIN && transientPause){
            transientPause=false;
            for(NativeDeck d:decks.values()){d.duck(false);d.transport("play");}
            return;
        }
        if(change==AudioManager.AUDIOFOCUS_LOSS_TRANSIENT){
            for(NativeDeck d:decks.values())if(d.active && d.wantsPlayback()){
                transientPause=true;d.transport("pause");
            }
            return;
        }
        if(change==AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK || change==AudioManager.AUDIOFOCUS_GAIN){
            for(NativeDeck deck:decks.values())deck.duck(change!=AudioManager.AUDIOFOCUS_GAIN);
        } else if(change<0){
            for(NativeDeck deck:decks.values())deck.transport("pause");
            transientPause=false;dropIdleFocus();
        }
    };
    @SuppressWarnings("deprecation")
    private boolean acquireFocus(){
        if(!hasFocus){
            AudioManager audio=(AudioManager)getSystemService(AUDIO_SERVICE);
            hasFocus=audio.requestAudioFocus(focusListener,AudioManager.STREAM_MUSIC,
                AudioManager.AUDIOFOCUS_GAIN)==AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        }
        return hasFocus;
    }
    @SuppressWarnings("deprecation")
    void dropIdleFocus(){
        for(NativeDeck deck:decks.values())if(deck.wantsPlayback())return;
        releaseWakeLock();
        if(!hasFocus || transientPause)return;
        hasFocus=false;
        ((AudioManager)getSystemService(AUDIO_SERVICE)).abandonAudioFocus(focusListener);
        for(NativeDeck deck:decks.values())deck.duck(false);
    }
    void deckCommand(com.getcapacitor.JSObject data, NativeDeckPlugin owner){
        String id=data.optString("id"),op=data.optString("op");
        NativeDeck deck=decks.get(id);
        if("load".equals(op)){
            if(deck!=null || decks.size()>=2)throw new IllegalStateException();
            deck=new NativeDeck(this,id,owner);
            decks.put(id,deck);
        }
        if(deck==null || deck.bridge!=owner)return;
        if("release".equals(op)){decks.remove(id);deck.release();dropIdleFocus();return;}
        if("pause".equals(op)&&deck.active)transientPause=false;
        if("play".equals(op)){
            transientPause=false;
            if(!acquireFocus()){
                deck.active=true;deck.transport("pause");return;
            }
            for(NativeDeck d:decks.values())d.active=false;
        }
        deck.command(data);
        if("pause".equals(op))dropIdleFocus();
    }
    void refreshDecks(NativeDeckPlugin owner){
        for(NativeDeck deck:decks.values())if(deck.bridge==owner && deck.active)deck.run();
    }
    void releaseDecks(NativeDeckPlugin owner){
        java.util.Iterator<NativeDeck> it=decks.values().iterator();
        while(it.hasNext()){
            NativeDeck deck=it.next();
            if(owner==null || deck.bridge==owner){it.remove();deck.release();}
        }
        dropIdleFocus();
    }
    static void transport(String action){
        MediaPlaybackService svc=sInstance;
        if(svc==null)return;
        if("play".equals(action)){
            for(NativeDeck deck:svc.decks.values())if(deck.active && svc.acquireFocus())deck.transport(action);
        }else if("pause".equals(action)){
            for(NativeDeck deck:svc.decks.values())deck.transport(action);
            svc.dropIdleFocus();
        }
    }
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
        // Preserve explicit dismissal behavior for native and web playback alike.
        releaseDecks(null);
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
        releaseDecks(null);
        sInstance = null;
        releaseWakeLock();
        try { stopForeground(STOP_FOREGROUND_REMOVE); } catch (Exception ignored) {}
        wifiLockExecutor.shutdown();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return binder;
    }
}
