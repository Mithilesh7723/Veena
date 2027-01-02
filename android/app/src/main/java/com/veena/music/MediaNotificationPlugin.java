package com.veena.music;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.provider.Settings;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;

import android.Manifest;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.media.audiofx.Equalizer;
import android.media.audiofx.BassBoost;
import android.os.BatteryManager;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.util.Log;
import android.view.WindowManager;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import android.net.Uri;
import java.io.File;
import java.io.FileOutputStream;
import java.security.MessageDigest;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import android.database.Cursor;
import android.provider.MediaStore;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.Inet4Address;
import java.net.NetworkInterface;
import java.net.URL;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import com.veena.music.widget.VeenaWidgetProvider;
import com.veena.music.widget.VeenaWidgetProvider4x2;
import com.veena.music.widget.VeenaWidgetProvider2x2;

@CapacitorPlugin(
    name = "MediaNotification",
    permissions = {
        @Permission(strings = { Manifest.permission.CAMERA }, alias = "camera"),
        @Permission(strings = { Manifest.permission.READ_MEDIA_AUDIO }, alias = "audio"),
        @Permission(strings = { Manifest.permission.READ_EXTERNAL_STORAGE }, alias = "storage"),
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications")
    }
)
public class MediaNotificationPlugin extends Plugin {

    public static final String CHANNEL_ID = "veena_music_playback_v4";
    private static final String LEGACY_CHANNEL_ID = "veena_music_playback_v3";
    private static final int NOTIFICATION_ID = 1001;
    private static final String TAG = "VeenaMediaNotification";

    public static final String ACTION_PLAY = "com.veena.music.ACTION_PLAY";
    public static final String ACTION_PAUSE = "com.veena.music.ACTION_PAUSE";
    public static final String ACTION_NEXT = "com.veena.music.ACTION_NEXT";
    public static final String ACTION_PREV = "com.veena.music.ACTION_PREV";
    public static final String ACTION_DISMISS = "com.veena.music.ACTION_DISMISS";

    private static MediaNotificationPlugin sInstance;
    private static volatile boolean sSessionActive = false;
    private static volatile JSObject sPendingVoicePlay = null;

    static void queuePendingVoicePlay(JSObject payload) {
        if (payload == null) return;
        sPendingVoicePlay = payload;
        MediaNotificationPlugin inst = sInstance;
        if (inst != null) {
            inst.mainHandler.post(() -> inst.dispatchVoiceSearchPayload(payload));
        }
    }

    public static boolean hasPluginInstance() {
        return sInstance != null;
    }

    public static boolean hasActiveSession() {
        return sSessionActive;
    }

    public static boolean isActivelyPlaying() {
        MediaNotificationPlugin inst = sInstance;
        return inst != null && inst.cachedIsPlaying;
    }

    public static boolean isPlaybackOrLoadingActive() {
        MediaNotificationPlugin inst = sInstance;
        return inst != null && (inst.cachedIsPlaying || inst.isLoadingKeepAliveActive());
    }

    public static void dispatchMediaAction(String action) {
        if (sInstance != null) {
            sInstance.sendActionToJs(action);
        }
    }

    /**
     * Called when the user swipes the app away from Recents (onTaskRemoved) so
     * notifications, MediaSession, PartyServer sockets, and widget ticker never leak.
     */
    public static void forceCleanupOnTaskRemoved(Context context) {
        sSessionActive = false;
        MediaPlaybackService.setNotification(null);
        MediaNotificationPlugin inst = sInstance;
        if (inst != null) {
            boolean wasPlaying = inst.cachedIsPlaying;
            inst.cachedIsPlaying = false;
            inst.releaseTransientWakeLock();
            try {
                if (wasPlaying) {
                    inst.sendActionToJs("pause");
                }
            } catch (Exception ignored) {}
            if (inst.mediaSession != null) {
                try { inst.mediaSession.setActive(false); } catch (Exception ignored) {}
            }
            if (inst.notificationManager != null) {
                try { inst.notificationManager.cancel(NOTIFICATION_ID); } catch (Exception ignored) {}
            }
        }
        if (context != null) {
            try {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) nm.cancel(NOTIFICATION_ID);
            } catch (Exception ignored) {}
            try {
                VeenaWidgetProvider.syncProgress(context, 0, 0, false);
                VeenaWidgetProvider.notifyPlaybackUpdate(context, null, null, null, null, false, 0, 0);
            } catch (Exception ignored) {}
        }
        if (partyServer != null) {
            try { partyServer.stop(); } catch (Exception ignored) {}
        }
        if (localMediaServer != null) {
            try { localMediaServer.stop(); } catch (Exception ignored) {}
        }
    }

    private MediaSessionCompat mediaSession;
    private NotificationManager notificationManager;
    private BroadcastReceiver actionReceiver;
    private BroadcastReceiver noisyReceiver;
    private BroadcastReceiver batteryReceiver;
    private volatile boolean lastChargingState = false;
    private volatile boolean keepScreenOnEnabled = false;
    private android.os.PowerManager.WakeLock transientWakeLock;
    private final android.os.Handler mainHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final ExecutorService artworkExecutor = Executors.newSingleThreadExecutor();
    private final AtomicInteger artworkRequestId = new AtomicInteger(0);

    private volatile String cachedTitle = "Unknown Track";
    private volatile String cachedArtist = "VEENA Artist";
    private volatile String cachedAlbum = "VEENA Studio";
    private volatile String cachedArtworkUrl = "";
    private volatile long cachedDurationMs = 0L;
    private volatile long cachedPositionMs = 0L;
    private volatile long cachedPositionTs = 0L;
    private volatile boolean cachedIsPlaying = false;
    private volatile boolean cachedIsLoading = false;
    private volatile long loadingHoldUntilMs = 0L;
    private volatile int cachedQueueIndex = -1;
    private volatile int cachedQueueSize = 0;

    private boolean isLoadingKeepAliveActive() {
        return cachedIsLoading || SystemClock.elapsedRealtime() < loadingHoldUntilMs;
    }
    private volatile Bitmap cachedArtBitmap = null;
    private volatile Bitmap defaultArtBitmap = null;
    private static volatile boolean sEqEnabled = true;
    private final AtomicInteger actionSeq = new AtomicInteger(0);

    private Bitmap getDefaultArtBitmap() {
        Bitmap existing = defaultArtBitmap;
        if (existing != null && !existing.isRecycled()) return existing;
        Context ctx = getContext();
        if (ctx == null) return null;
        try {
            Bitmap decoded = BitmapFactory.decodeResource(ctx.getResources(), R.drawable.veena_default_artwork);
            if (decoded != null) {
                defaultArtBitmap = decoded;
            }
            return decoded;
        } catch (Exception ignored) {
            return null;
        }
    }

    private static PartyServer partyServer;
    private static LocalMediaServer localMediaServer;

    private static synchronized LocalMediaServer ensureLocalMediaServer(Context context) {
        if (localMediaServer == null) {
            localMediaServer = new LocalMediaServer(context);
        }
        if (!localMediaServer.isRunning()) {
            localMediaServer.start();
        }
        return localMediaServer;
    }

    @Override
    public void load() {
        super.load();
        sInstance = this;
        Context context = getContext();
        try {
            ensureLocalMediaServer(context);
        } catch (Exception e) {
            Log.w(TAG, "Veena LocalMediaServer start warning: " + e.getMessage());
        }

        notificationManager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        try {
            android.os.PowerManager pm = (android.os.PowerManager) context.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                transientWakeLock = pm.newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "VeenaMusic::ActionWakeLock");
                transientWakeLock.setReferenceCounted(false);
            }
        } catch (Exception ignored) {}
        createNotificationChannel();

        // Initialize Android MediaSession for Lock Screen & Notification shade
        mediaSession = CarMediaBrowserService.session(context);
        mediaSession.setCallback(new MediaSessionCompat.Callback() {
            @Override
            public void onPlayFromMediaId(String mediaId, Bundle extras) {
                if (mediaId == null) return;
                wakeCpuBriefly();
                if (getBridge() != null && getBridge().getWebView() != null) {
                    getBridge().getWebView().resumeTimers();
                }
                JSObject event = new JSObject();
                event.put("action", "queueItem");
                event.put("mediaId", mediaId);
                notifyListeners("onMediaAction", event);
            }

            @Override
            public void onPlay() {
                sendActionToJs("play");
            }

            @Override
            public void onPause() {
                sendActionToJs("pause");
            }

            @Override
            public void onStop() {
                sendActionToJs("pause");
            }

            @Override
            public void onSkipToNext() {
                sendActionToJs("next");
            }

            @Override
            public void onSkipToPrevious() {
                sendActionToJs("prev");
            }

            @Override
            public void onFastForward() {
                long nextPos = estimateCurrentPositionMs() + 10000L;
                if (cachedDurationMs > 0L) {
                    nextPos = Math.min(cachedDurationMs, nextPos);
                }
                onSeekTo(nextPos);
            }

            @Override
            public void onRewind() {
                long prevPos = Math.max(0L, estimateCurrentPositionMs() - 10000L);
                onSeekTo(prevPos);
            }

            @Override
            public void onPlayFromSearch(String query, Bundle extras) {
                dispatchSessionVoiceSearch(query, extras, true, true);
            }

            @Override
            public void onPrepareFromSearch(String query, Bundle extras) {
                dispatchSessionVoiceSearch(query, extras, false, false);
            }

            @Override
            public void onSeekTo(long pos) {
                wakeCpuBriefly();
                cachedPositionMs = Math.max(0L, pos);
                cachedPositionTs = SystemClock.elapsedRealtime();
                final int seq = actionSeq.incrementAndGet();
                mainHandler.post(() -> {
                    if(!MediaPlaybackService.seekNative(pos))dispatchToWebView("seek", pos, null, seq);
                });
            }
        });
        mediaSession.setActive(true);
        initBatteryReceiver(context);

        // Register broadcast receiver for notification button clicks
        actionReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context ctx, Intent intent) {
                if (intent == null || intent.getAction() == null) return;
                String act = intent.getAction();
                if (ACTION_PLAY.equals(act)) {
                    sendActionToJs("play");
                } else if (ACTION_PAUSE.equals(act)) {
                    sendActionToJs("pause");
                } else if (ACTION_NEXT.equals(act)) {
                    sendActionToJs("next");
                } else if (ACTION_PREV.equals(act)) {
                    sendActionToJs("prev");
                } else if (ACTION_DISMISS.equals(act)) {
                    handleNotificationDismissed(ctx);
                }
            }
        };

        IntentFilter filter = new IntentFilter();
        filter.addAction(ACTION_PLAY);
        filter.addAction(ACTION_PAUSE);
        filter.addAction(ACTION_NEXT);
        filter.addAction(ACTION_PREV);
        filter.addAction(ACTION_DISMISS);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.registerReceiver(actionReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            context.registerReceiver(actionReceiver, filter);
        }

        // Pause automatically when headphones unplug or Bluetooth audio disconnects
        noisyReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context ctx, Intent intent) {
                if (intent != null && AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) {
                    if (cachedIsPlaying || sSessionActive) {
                        sendActionToJs("pause");
                    }
                }
            }
        };
        try {
            IntentFilter noisyFilter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.registerReceiver(noisyReceiver, noisyFilter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                context.registerReceiver(noisyReceiver, noisyFilter);
            }
        } catch (Exception ignored) {}
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && notificationManager != null) {
            try {
                notificationManager.deleteNotificationChannel(LEGACY_CHANNEL_ID);
            } catch (Exception ignored) {}
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "VEENA Music Playback",
                    NotificationManager.IMPORTANCE_DEFAULT
            );
            channel.setDescription("Controls and Now Playing artwork on lock screen and notification shade");
            channel.setShowBadge(false);
            channel.setSound(null, null);
            channel.enableVibration(false);
            channel.enableLights(false);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            notificationManager.createNotificationChannel(channel);
        }
    }

    private void wakeCpuBriefly() {
        try {
            if (transientWakeLock != null) {
                transientWakeLock.acquire(5000L);
            }
        } catch (Exception ignored) {}
    }

    private void releaseTransientWakeLock() {
        try {
            if (transientWakeLock != null && transientWakeLock.isHeld()) {
                transientWakeLock.release();
            }
        } catch (Exception ignored) {}
    }

    private static final long MEDIA_SESSION_ACTIONS =
            PlaybackStateCompat.ACTION_PLAY |
            PlaybackStateCompat.ACTION_PAUSE |
            PlaybackStateCompat.ACTION_PLAY_PAUSE |
            PlaybackStateCompat.ACTION_STOP |
            PlaybackStateCompat.ACTION_SKIP_TO_NEXT |
            PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS |
            PlaybackStateCompat.ACTION_FAST_FORWARD |
            PlaybackStateCompat.ACTION_REWIND |
            PlaybackStateCompat.ACTION_SEEK_TO |
            PlaybackStateCompat.ACTION_PLAY_FROM_MEDIA_ID |
            PlaybackStateCompat.ACTION_PLAY_FROM_SEARCH |
            PlaybackStateCompat.ACTION_PREPARE_FROM_SEARCH;

    @PluginMethod
    public void updateCarQueue(PluginCall call) {
        CarMediaBrowserService.updateQueue(call.getArray("tracks"));
        call.resolve();
    }

    @PluginMethod
    public void consumePendingVoiceSearch(PluginCall call) {
        JSObject pending = sPendingVoicePlay;
        sPendingVoicePlay = null;
        if (pending != null) {
            call.resolve(pending);
            return;
        }
        JSObject empty = new JSObject();
        empty.put("pending", false);
        call.resolve(empty);
    }

    // Focus belongs to the active playback backend, never the notification itself.

    private boolean isBatteryIntentCharging(Intent intent) {
        if (intent == null) return false;
        int plugged = intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0);
        return plugged != 0;
    }

    private void initBatteryReceiver(Context context) {
        try {
            IntentFilter batteryFilter = new IntentFilter(Intent.ACTION_BATTERY_CHANGED);
            Intent sticky = context.registerReceiver(null, batteryFilter);
            lastChargingState = isBatteryIntentCharging(sticky);
            batteryReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context ctx, Intent intent) {
                    boolean charging = isBatteryIntentCharging(intent);
                    if (charging != lastChargingState) {
                        lastChargingState = charging;
                        JSObject ev = new JSObject();
                        ev.put("charging", charging);
                        notifyListeners("onChargingChanged", ev);
                    }
                }
            };
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.registerReceiver(batteryReceiver, batteryFilter, Context.RECEIVER_EXPORTED);
            } else {
                context.registerReceiver(batteryReceiver, batteryFilter);
            }
        } catch (Exception ignored) {}
    }

    private long estimateCurrentPositionMs() {
        long base = cachedPositionMs;
        if (cachedIsPlaying && cachedPositionTs > 0L) {
            long elapsed = Math.max(0L, SystemClock.elapsedRealtime() - cachedPositionTs);
            base += elapsed;
        }
        if (cachedDurationMs > 0L && base > cachedDurationMs) {
            base = cachedDurationMs;
        }
        return Math.max(0L, base);
    }

    private void dispatchSessionVoiceSearch(String query, Bundle extras, boolean autoplay, boolean bringToFront) {
        wakeCpuBriefly();
        JSObject payload = VoicePlayIntent.fromSessionSearch(query, extras, autoplay, bringToFront);
        if (autoplay) {
            cachedPositionMs = 0L;
            cachedPositionTs = SystemClock.elapsedRealtime();
            cachedIsPlaying = true;
            loadingHoldUntilMs = SystemClock.elapsedRealtime() + 8000L;
        }
        sPendingVoicePlay = payload;
        mainHandler.post(() -> {
            if (bringToFront) {
                try {
                    Context ctx = getContext();
                    if (ctx != null) {
                        Intent launch = new Intent(ctx, MainActivity.class);
                        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
                        launch.putExtra("veena_from_session_search", true);
                        ctx.startActivity(launch);
                    }
                } catch (Exception ignored) {}
            }
            dispatchVoiceSearchPayload(payload);
        });
    }

    private void dispatchVoiceSearchPayload(JSObject payload) {
        if (payload == null) return;
        try {
            android.webkit.WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView != null) {
                webView.resumeTimers();
                if (webView instanceof PlaybackWebView && payload.optBoolean("autoplay", true)) {
                    ((PlaybackWebView) webView).wakeForPlayback();
                }
                String json = VoicePlayIntent.toJsonLiteral(payload);
                String script = "window.__veenaPendingVoicePlay=" + json
                        + ";window.dispatchEvent(new CustomEvent('veena:media_action',{detail:" + json + "}));";
                webView.evaluateJavascript(script, val ->
                    Log.i(TAG, "dispatchVoiceSearchPayload seq=" + payload.optInt("actionSeq") + " eval=" + val)
                );
            }
        } catch (Exception ignored) {}
        notifyListeners("onMediaAction", payload);
    }

    private void dispatchToWebView(String action, Long positionMs, String mediaId, int seq) {
        try {
            android.webkit.WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView != null) {
                webView.resumeTimers();
                if (webView instanceof PlaybackWebView && ("play".equals(action) || "next".equals(action) || "prev".equals(action))) {
                    ((PlaybackWebView) webView).wakeForPlayback();
                }
                StringBuilder detail = new StringBuilder("{action:")
                        .append(org.json.JSONObject.quote(action))
                        .append(",actionSeq:").append(seq);
                if (positionMs != null) {
                    detail.append(",positionMs:").append(positionMs.longValue());
                }
                if (mediaId != null) {
                    detail.append(",mediaId:").append(org.json.JSONObject.quote(mediaId));
                }
                detail.append("}");
                final String script = "window.dispatchEvent(new CustomEvent('veena:media_action',{detail:" + detail + "}));";
                webView.evaluateJavascript(script, val ->
                    Log.i(TAG, "dispatchToWebView(" + action + ", seq=" + seq + ") eval=" + val)
                );
            }
        } catch (Exception ignored) {}

        JSObject ret = new JSObject();
        ret.put("action", action);
        ret.put("actionSeq", seq);
        if (positionMs != null) ret.put("positionMs", positionMs.longValue());
        if (mediaId != null) ret.put("mediaId", mediaId);
        notifyListeners("onMediaAction", ret);
    }

    static void nativeState(org.json.JSONObject item,boolean playing,long pos,long duration){
        MediaNotificationPlugin p=sInstance;
        if(p==null || p.mediaSession==null)return;
        String title=item.optString("title"),artist=item.optString("artist");
        boolean changed=!title.equals(p.cachedTitle)||!artist.equals(p.cachedArtist);
        boolean flip=p.cachedIsPlaying!=playing;
        if(changed){p.cachedArtBitmap=null;p.cachedTitle=title;p.cachedArtist=artist;p.cachedAlbum=item.optString("album");}
        p.cachedPositionMs=pos;p.cachedPositionTs=SystemClock.elapsedRealtime();
        p.cachedIsPlaying=playing;p.cachedIsLoading=false;p.loadingHoldUntilMs=0;
        if(duration>0 || changed)p.cachedDurationMs=Math.max(0,duration);
        if(changed||flip || !playing && p.mediaSession.getController().getPlaybackState()!=null &&
            p.mediaSession.getController().getPlaybackState().getState()!=PlaybackStateCompat.STATE_PAUSED)
            p.postNotificationInternal(title,artist,p.cachedAlbum,p.cachedArtBitmap,playing,pos,p.cachedDurationMs,true);
        else p.mediaSession.setPlaybackState(new PlaybackStateCompat.Builder().setActions(MEDIA_SESSION_ACTIONS)
            .setState(playing?PlaybackStateCompat.STATE_PLAYING:PlaybackStateCompat.STATE_PAUSED,pos,playing?1f:0f).build());
    }

    private void sendActionToJs(String action) {
        if(android.os.Looper.myLooper()!=android.os.Looper.getMainLooper()){mainHandler.post(()->sendActionToJs(action));return;}
        if(MediaPlaybackService.handleNative(action))return;
        wakeCpuBriefly();
        long currentPos = ("next".equals(action) || "prev".equals(action)) ? 0L : estimateCurrentPositionMs();
        if ("play".equals(action) || "next".equals(action) || "prev".equals(action)) {
            cachedPositionMs = currentPos;
            cachedPositionTs = SystemClock.elapsedRealtime();
            cachedIsPlaying = true;
            if (cachedTitle != null && !cachedTitle.isEmpty()) {
                postNotificationInternal(cachedTitle, cachedArtist, cachedAlbum, cachedArtBitmap, true, currentPos, cachedDurationMs, false);
            }
        } else if ("pause".equals(action)) {
            cachedPositionMs = currentPos;
            cachedPositionTs = SystemClock.elapsedRealtime();
            cachedIsPlaying = false;
            if (cachedTitle != null && !cachedTitle.isEmpty()) {
                postNotificationInternal(cachedTitle, cachedArtist, cachedAlbum, cachedArtBitmap, false, currentPos, cachedDurationMs, false);
            }
        }

        final int seq = actionSeq.incrementAndGet();
        mainHandler.post(() -> {
            MediaPlaybackService.transport(action);
            dispatchToWebView(action, null, null, seq);
        });
    }

    private void handleNotificationDismissed(Context ctx) {
        sSessionActive = false;
        cachedIsPlaying = false;
        releaseTransientWakeLock();
        MediaPlaybackService.setNotification(null);
        if (mediaSession != null) {
            try { mediaSession.setActive(false); } catch (Exception ignored) {}
        }
        try {
            if (ctx != null) {
                ctx.stopService(new Intent(ctx, MediaPlaybackService.class));
            }
        } catch (Exception ignored) {}
        if (notificationManager != null) {
            try { notificationManager.cancel(NOTIFICATION_ID); } catch (Exception ignored) {}
        }
        try {
            VeenaWidgetProvider.syncProgress(ctx != null ? ctx : getContext(), estimateCurrentPositionMs(), cachedDurationMs, false);
        } catch (Exception ignored) {}
        final int seq = actionSeq.incrementAndGet();
        mainHandler.post(() -> dispatchToWebView("pause", null, null, seq));
    }

    private void postNotificationInternal(
            String title,
            String artist,
            String album,
            Bitmap artBitmap,
            boolean isPlaying,
            long positionMs,
            long durationMs,
            boolean updateDurationMeta
    ) {
        Context context = getContext();
        if (context == null || mediaSession == null) return;

        sSessionActive = true;

        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentPendingIntent = PendingIntent.getActivity(
                context, 0, openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0)
        );

        PendingIntent prevPendingIntent = PendingIntent.getBroadcast(
                context, 1, new Intent(ACTION_PREV).setPackage(context.getPackageName()),
                PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0)
        );

        Intent playPauseIntent = new Intent(isPlaying ? ACTION_PAUSE : ACTION_PLAY).setPackage(context.getPackageName());
        PendingIntent playPausePendingIntent = PendingIntent.getBroadcast(
                context, 2, playPauseIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0)
        );

        PendingIntent nextPendingIntent = PendingIntent.getBroadcast(
                context, 3, new Intent(ACTION_NEXT).setPackage(context.getPackageName()),
                PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0)
        );

        PendingIntent dismissPendingIntent = PendingIntent.getBroadcast(
                context, 4, new Intent(ACTION_DISMISS).setPackage(context.getPackageName()),
                PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0)
        );

        if (updateDurationMeta) {
            MediaMetadataCompat.Builder metaBuilder = new MediaMetadataCompat.Builder()
                    .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
                    .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, artist)
                    .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, album)
                    .putString(MediaMetadataCompat.METADATA_KEY_ALBUM_ARTIST, artist)
                    .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, durationMs > 0 ? durationMs : 0L);

            if (cachedQueueSize > 0 && cachedQueueIndex >= 0) {
                metaBuilder.putLong(MediaMetadataCompat.METADATA_KEY_TRACK_NUMBER, (long) (cachedQueueIndex + 1));
                metaBuilder.putLong(MediaMetadataCompat.METADATA_KEY_NUM_TRACKS, (long) cachedQueueSize);
            }
            if (artBitmap != null) {
                metaBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, artBitmap);
                metaBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_ART, artBitmap);
            }
            mediaSession.setMetadata(metaBuilder.build());
        }

        int state = isPlaying
                ? PlaybackStateCompat.STATE_PLAYING
                : (isLoadingKeepAliveActive() ? PlaybackStateCompat.STATE_BUFFERING : PlaybackStateCompat.STATE_PAUSED);
        PlaybackStateCompat.Builder stateBuilder = new PlaybackStateCompat.Builder()
                .setActions(MEDIA_SESSION_ACTIONS)
                .setState(state, Math.max(0L, positionMs), isPlaying ? 1.0f : 0.0f, SystemClock.elapsedRealtime());
        mediaSession.setActive(true);
        mediaSession.setPlaybackState(stateBuilder.build());

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_veena_notif)
                .setContentTitle(title)
                .setContentText(artist)
                .setSubText(album)
                .setContentIntent(contentPendingIntent)
                .setDeleteIntent(dismissPendingIntent)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setOnlyAlertOnce(true)
                .setOngoing(isPlaying || isLoadingKeepAliveActive())
                .setAutoCancel(false)
                .setSilent(true)
                .addAction(android.R.drawable.ic_media_previous, "Previous", prevPendingIntent)
                .addAction(isPlaying ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                        isPlaying ? "Pause" : "Play", playPausePendingIntent)
                .addAction(android.R.drawable.ic_media_next, "Next", nextPendingIntent)
                .setStyle(new androidx.media.app.NotificationCompat.MediaStyle()
                        .setShowActionsInCompactView(0, 1, 2)
                        .setMediaSession(mediaSession.getSessionToken()));

        if (artBitmap != null) {
            builder.setLargeIcon(artBitmap);
        }

        Notification notification = builder.build();
        boolean keepForeground = isPlaying || isLoadingKeepAliveActive();

        if (notificationManager != null) {
            MediaPlaybackService.setNotification(notification);
            if (keepForeground) {
                if (!MediaPlaybackService.reattachOrStart(notification)) {
                    try {
                        Intent serviceIntent = new Intent(context, MediaPlaybackService.class);
                        serviceIntent.setAction(MediaPlaybackService.ACTION_START_OR_UPDATE);
                        ContextCompat.startForegroundService(context, serviceIntent);
                    } catch (Exception ignored) {}
                }
                try {
                    notificationManager.notify(NOTIFICATION_ID, notification);
                } catch (Exception ignored) {}
            } else {
                // Paused & not loading: release wake/wifi locks for battery while keeping
                // the foreground service active so Control Panel/lockscreen Play isn't frozen.
                if (!MediaPlaybackService.pauseKeepForeground(notification)) {
                    try {
                        Intent pauseIntent = new Intent(context, MediaPlaybackService.class);
                        pauseIntent.setAction(MediaPlaybackService.ACTION_PAUSE_KEEP_ALIVE);
                        ContextCompat.startForegroundService(context, pauseIntent);
                    } catch (Exception ignored) {}
                }
                try {
                    notificationManager.notify(NOTIFICATION_ID, notification);
                } catch (Exception ignored) {}
            }
        }
    }

    @PluginMethod
    public void show(PluginCall call) {
        String title = call.getString("title", "Unknown Track");
        String artist = call.getString("artist", "VEENA Artist");
        String album = call.getString("album", "VEENA Studio");
        String artworkUrl = call.getString("artworkUrl", "");
        boolean isPlaying = call.getBoolean("isPlaying", true);
        long positionMs = call.getInt("positionMs", 0);
        long durationMs = call.getInt("durationMs", 0);
        int queueIndex = call.getInt("queueIndex", -1);
        int queueSize = call.getInt("queueSize", 0);

        cachedTitle = title;
        cachedArtist = artist;
        cachedAlbum = album;
        cachedDurationMs = durationMs > 0 ? durationMs : 0L;
        cachedPositionMs = Math.max(0L, positionMs);
        cachedPositionTs = SystemClock.elapsedRealtime();
        cachedIsPlaying = isPlaying;
        if (isPlaying) {
            cachedIsLoading = false;
            loadingHoldUntilMs = 0L;
        }
        if (queueSize > 0) {
            cachedQueueSize = queueSize;
            cachedQueueIndex = Math.max(0, queueIndex);
        }
        if (!artworkUrl.equals(cachedArtworkUrl)) {
            cachedArtworkUrl = artworkUrl;
            cachedArtBitmap = artworkUrl.isEmpty() ? getDefaultArtBitmap() : null;
        } else if (cachedArtBitmap == null && artworkUrl.isEmpty()) {
            cachedArtBitmap = getDefaultArtBitmap();
        }

        final int reqId = artworkRequestId.incrementAndGet();
        Log.d(TAG, "show() called: title=" + title + ", artist=" + artist + ", isPlaying=" + isPlaying + ", durationMs=" + durationMs);

        // Update Homescreen Widgets once on track change
        VeenaWidgetProvider.notifyPlaybackUpdate(
                getContext(), title, artist, album, artworkUrl, isPlaying, positionMs, durationMs
        );

        // Post immediate notification so MediaStyle appears without network delay, then load artwork in order
        mainHandler.post(() -> {
            if (artworkRequestId.get() == reqId) {
                postNotificationInternal(title, artist, album, cachedArtBitmap, isPlaying, positionMs, durationMs, true);
            }
        });

        artworkExecutor.execute(() -> {
            try {
                Bitmap artBitmap = cachedArtBitmap;
                if (artBitmap == null && artworkUrl != null && !artworkUrl.isEmpty() && artworkRequestId.get() == reqId) {
                    HttpURLConnection conn = null;
                    try {
                        URL url = new URL(artworkUrl);
                        conn = (HttpURLConnection) url.openConnection();
                        conn.setDoInput(true);
                        conn.setConnectTimeout(4000);
                        conn.setReadTimeout(4000);
                        conn.connect();
                        try (InputStream input = conn.getInputStream()) {
                            java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
                            byte[] buf = new byte[8192];
                            int r;
                            int total = 0;
                            while ((r = input.read(buf)) != -1) {
                                total += r;
                                if (total > 4 * 1024 * 1024) break;
                                baos.write(buf, 0, r);
                            }
                            byte[] imgBytes = baos.toByteArray();
                            if (imgBytes.length > 0) {
                                BitmapFactory.Options bounds = new BitmapFactory.Options();
                                bounds.inJustDecodeBounds = true;
                                BitmapFactory.decodeByteArray(imgBytes, 0, imgBytes.length, bounds);
                                int sample = 1;
                                while ((bounds.outWidth / sample) > 360 || (bounds.outHeight / sample) > 360) {
                                    sample *= 2;
                                }
                                BitmapFactory.Options opts = new BitmapFactory.Options();
                                opts.inSampleSize = sample;
                                artBitmap = BitmapFactory.decodeByteArray(imgBytes, 0, imgBytes.length, opts);
                            }
                        }
                        if (artworkRequestId.get() == reqId && artBitmap != null) {
                            cachedArtBitmap = artBitmap;
                        }
                    } catch (Exception ignored) {}
                    finally {
                        if (conn != null) conn.disconnect();
                    }
                }
                if (artBitmap == null) {
                    artBitmap = getDefaultArtBitmap();
                    if (artworkRequestId.get() == reqId && artBitmap != null) {
                        cachedArtBitmap = artBitmap;
                    }
                }

                final Bitmap finalArt = artBitmap;
                mainHandler.post(() -> {
                    if (artworkRequestId.get() == reqId) {
                        postNotificationInternal(title, artist, album, finalArt, cachedIsPlaying, estimateCurrentPositionMs(), durationMs, true);
                    }
                    call.resolve();
                });
            } catch (Exception e) {
                Log.e(TAG, "Failed to show media notification: " + e.getMessage(), e);
                mainHandler.post(() -> call.reject("Failed to show media notification: " + e.getMessage()));
            }
        });
    }

    @PluginMethod
    public void updatePlaybackState(PluginCall call) {
        if (mediaSession == null) {
            call.resolve();
            return;
        }
        boolean isPlaying = call.getBoolean("isPlaying", true);
        long positionMs = call.getInt("positionMs", 0);
        long durationMs = call.getInt("durationMs", -1);
        int queueIndex = call.getInt("queueIndex", -1);
        int queueSize = call.getInt("queueSize", -1);
        boolean wasPlaying = cachedIsPlaying;
        cachedPositionMs = Math.max(0L, positionMs);
        cachedPositionTs = SystemClock.elapsedRealtime();
        cachedIsPlaying = isPlaying;
        if (isPlaying) {
            cachedIsLoading = false;
            loadingHoldUntilMs = 0L;
        }

        boolean metaChanged = false;
        if (durationMs > 0L && durationMs != cachedDurationMs) {
            cachedDurationMs = durationMs;
            metaChanged = true;
        }
        if (queueSize > 0 && (queueSize != cachedQueueSize || queueIndex != cachedQueueIndex)) {
            cachedQueueSize = queueSize;
            cachedQueueIndex = Math.max(0, queueIndex);
            metaChanged = true;
        }

        if ((wasPlaying != isPlaying || metaChanged) && cachedTitle != null && !cachedTitle.isEmpty()) {
            // Rebuild notification action button / metadata when play state flips or real duration resolves
            postNotificationInternal(cachedTitle, cachedArtist, cachedAlbum, cachedArtBitmap, isPlaying, positionMs, cachedDurationMs, metaChanged);
            VeenaWidgetProvider.notifyPlaybackUpdate(
                    getContext(), null, null, null, null, isPlaying, positionMs, cachedDurationMs
            );
        } else {
            int state = isPlaying ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED;
            mediaSession.setPlaybackState(new PlaybackStateCompat.Builder()
                    .setActions(MEDIA_SESSION_ACTIONS)
                    .setState(state, positionMs, isPlaying ? 1.0f : 0.0f, SystemClock.elapsedRealtime())
                    .build());
            VeenaWidgetProvider.syncProgress(getContext(), positionMs, cachedDurationMs, isPlaying);
        }

        call.resolve();
    }


    @PluginMethod
    public void openWifiSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_WIFI_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_WIRELESS_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                call.resolve();
            } catch (Exception err) {
                call.reject("Could not open wifi settings: " + err.getMessage());
            }
        }
    }

    @PluginMethod
    public void openHotspotSettings(PluginCall call) {
        try {
            Intent intent = new Intent("android.settings.TETHER_SETTINGS");
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_WIRELESS_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                call.resolve();
            } catch (Exception err) {
                call.reject("Could not open hotspot settings: " + err.getMessage());
            }
        }
    }

    /**
     * Resolves active local IPv4 addresses cleanly:
     * index 0: Wi-Fi client IP (ConnectivityManager TRANSPORT_WIFI first)
     * index 1: Personal Hotspot / SoftAP IP (ap*, softap*, swlan*, or secondary wlan*)
     * index 2: USB / Ethernet tethering IP (rndis*, eth*)
     */
    public static String[] resolveLocalNetworkIps(Context context) {
        String wifiIp = "";
        String hotspotIp = "";
        String tetheringIp = "";
        String wifiIface = "";

        try {
            if (context != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                android.net.ConnectivityManager cm =
                        (android.net.ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
                if (cm != null) {
                    for (android.net.Network network : cm.getAllNetworks()) {
                        android.net.NetworkCapabilities nc = cm.getNetworkCapabilities(network);
                        if (nc == null || !nc.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI)) {
                            continue;
                        }
                        android.net.LinkProperties lp = cm.getLinkProperties(network);
                        if (lp == null) continue;
                        if (lp.getInterfaceName() != null) {
                            wifiIface = lp.getInterfaceName().toLowerCase();
                        }
                        for (android.net.LinkAddress la : lp.getLinkAddresses()) {
                            InetAddress addr = la.getAddress();
                            if (addr != null && !addr.isLoopbackAddress() && addr instanceof Inet4Address) {
                                wifiIp = addr.getHostAddress();
                                break;
                            }
                        }
                        if (!wifiIp.isEmpty()) break;
                    }
                }
            }
        } catch (Exception ignored) {}

        boolean isHotspotApActive = false;
        try {
            if (context != null) {
                android.net.wifi.WifiManager wm =
                        (android.net.wifi.WifiManager) context.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wm != null) {
                    try {
                        java.lang.reflect.Method apMethod = wm.getClass().getDeclaredMethod("isWifiApEnabled");
                        Object apObj = apMethod.invoke(wm);
                        if (apObj instanceof Boolean) {
                            isHotspotApActive = (Boolean) apObj;
                        }
                    } catch (Exception ignored) {}
                }
            }
        } catch (Exception ignored) {}

        try {
            List<NetworkInterface> interfaces = Collections.list(NetworkInterface.getNetworkInterfaces());
            for (NetworkInterface intf : interfaces) {
                if (intf.isLoopback() || !intf.isUp()) continue;
                String name = intf.getName().toLowerCase();
                boolean isExplicitAp = name.startsWith("ap") || name.contains("softap") || name.startsWith("swlan") || name.contains("_ap");
                boolean isWlan = name.startsWith("wlan");
                boolean isTethering = name.startsWith("rndis") || name.startsWith("eth");
                if (!isExplicitAp && !isWlan && !isTethering) continue;

                List<InetAddress> addrs = Collections.list(intf.getInetAddresses());
                for (InetAddress addr : addrs) {
                    if (addr.isLoopbackAddress() || !(addr instanceof Inet4Address)) continue;
                    String ip = addr.getHostAddress();
                    if (ip == null || ip.isEmpty()) continue;

                    if (isExplicitAp || (!wifiIface.isEmpty() && isWlan && !name.equals(wifiIface))) {
                        if (hotspotIp.isEmpty()) hotspotIp = ip;
                    } else if (isWlan) {
                        if (ip.startsWith("192.168.43.") || ip.startsWith("192.168.50.") || (isHotspotApActive && wifiIp.isEmpty())) {
                            if (hotspotIp.isEmpty()) hotspotIp = ip;
                        } else if (wifiIp.isEmpty()) {
                            wifiIp = ip;
                        } else if (!ip.equals(wifiIp) && hotspotIp.isEmpty()) {
                            hotspotIp = ip;
                        }
                    } else if (isTethering) {
                        if (tetheringIp.isEmpty()) tetheringIp = ip;
                    }
                }
            }
        } catch (Exception ex) {
            Log.e(TAG, "Error detecting device IP: " + ex.getMessage());
        }

        return new String[]{wifiIp, hotspotIp, tetheringIp};
    }

    @PluginMethod
    public void getDeviceIp(PluginCall call) {
        String[] ips = resolveLocalNetworkIps(getContext());
        String wifiIp = ips[0];
        String hotspotIp = ips[1];
        String tetheringIp = ips[2];

        String foundIp = "";
        String networkType = "none";
        boolean isWifiOrHotspotActive = false;

        if (!wifiIp.isEmpty()) {
            foundIp = wifiIp;
            networkType = "wifi";
            isWifiOrHotspotActive = true;
        } else if (!hotspotIp.isEmpty()) {
            foundIp = hotspotIp;
            networkType = "hotspot";
            isWifiOrHotspotActive = true;
        } else if (!tetheringIp.isEmpty()) {
            foundIp = tetheringIp;
            networkType = "hotspot";
            isWifiOrHotspotActive = true;
        } else {
            try {
                List<NetworkInterface> interfaces = Collections.list(NetworkInterface.getNetworkInterfaces());
                for (NetworkInterface intf : interfaces) {
                    if (intf.isLoopback() || !intf.isUp()) continue;
                    for (InetAddress addr : Collections.list(intf.getInetAddresses())) {
                        if (!addr.isLoopbackAddress() && addr instanceof Inet4Address) {
                            networkType = "cellular";
                            break;
                        }
                    }
                    if ("cellular".equals(networkType)) break;
                }
            } catch (Exception ignored) {}
        }

        JSObject ret = new JSObject();
        ret.put("ip", foundIp);
        ret.put("wifiIp", wifiIp);
        ret.put("hotspotIp", !hotspotIp.isEmpty() ? hotspotIp : tetheringIp);
        ret.put("networkType", networkType);
        ret.put("isWifiOrHotspotActive", isWifiOrHotspotActive);
        call.resolve(ret);
    }

    @PluginMethod
    public void findPartyHost(PluginCall call) {
        String code = call.getString("code", "").trim();
        if (code.length() != 6) {
            JSObject err = new JSObject();
            err.put("found", false);
            err.put("error", "Code must be 6 digits");
            call.resolve(err);
            return;
        }

        if (partyServer == null) {
            partyServer = new PartyServer(getContext());
        }

        partyServer.discoverPartyHost(code, new PartyServer.DiscoveryCallback() {
            @Override
            public void onResult(boolean found, String hostIp, String hostName) {
                JSObject ret = new JSObject();
                ret.put("found", found);
                ret.put("hostIp", hostIp != null ? hostIp : "");
                ret.put("hostName", hostName != null ? hostName : "");
                call.resolve(ret);
            }
        });
    }

    @PluginMethod
    public void requestCameraPermission(PluginCall call) {
        Context ctx = getContext();
        if (ctx != null && ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        try {
            if (getPermissionState("camera") == PermissionState.GRANTED) {
                JSObject ret = new JSObject();
                ret.put("granted", true);
                call.resolve(ret);
                return;
            }
            requestPermissionForAlias("camera", call, "cameraPermissionCallback");
        } catch (Exception e) {
            Log.e(TAG, "requestCameraPermission failed", e);
            JSObject ret = new JSObject();
            ret.put("granted", false);
            call.resolve(ret);
        }
    }

    @PermissionCallback
    private void cameraPermissionCallback(PluginCall call) {
        if (call == null) return;
        Context ctx = getContext();
        boolean granted = ctx != null &&
                ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
        if (!granted) {
            try {
                granted = getPermissionState("camera") == PermissionState.GRANTED;
            } catch (Exception ignored) {}
        }
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void hasCameraPermission(PluginCall call) {
        Context ctx = getContext();
        boolean granted = ctx != null &&
                ContextCompat.checkSelfPermission(ctx, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void startPartyServer(PluginCall call) {
        int port = call.getInt("port", PartyServer.DEFAULT_PORT);
        if (partyServer == null) {
            partyServer = new PartyServer(getContext());
        }
        boolean ok = partyServer.start(port);
        JSObject ret = new JSObject();
        ret.put("started", ok);
        ret.put("port", port);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopPartyServer(PluginCall call) {
        if (partyServer != null) {
            partyServer.stop();
        }
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void isPartyServerRunning(PluginCall call) {
        boolean running = partyServer != null && partyServer.isRunning();
        JSObject ret = new JSObject();
        ret.put("running", running);
        call.resolve(ret);
    }

    @PluginMethod
    public void getLocalMediaPort(PluginCall call) {
        int port = 0;
        try {
            port = ensureLocalMediaServer(getContext()).getPort();
        } catch (Exception ignored) {}
        JSObject ret = new JSObject();
        ret.put("port", port);
        call.resolve(ret);
    }

    @PluginMethod
    public void setLoadingState(PluginCall call) {
        boolean loading = call.getBoolean("loading", false);
        String nextTitle = call.getString("title", null);
        String nextArtist = call.getString("artist", null);
        if (nextTitle != null && !nextTitle.trim().isEmpty()) {
            cachedTitle = nextTitle.trim();
        }
        if (nextArtist != null && !nextArtist.trim().isEmpty()) {
            cachedArtist = nextArtist.trim();
        }

        boolean wasLoading = cachedIsLoading;
        cachedIsLoading = loading;
        loadingHoldUntilMs = loading ? (SystemClock.elapsedRealtime() + 25_000L) : 0L;

        Context context = getContext();
        if (context != null) {
            if (loading) {
                sSessionActive = true;
                ensureLocalMediaServer(context);
                mainHandler.post(() -> {
                    if (cachedIsLoading || cachedIsPlaying) {
                        Bitmap art = cachedArtBitmap != null ? cachedArtBitmap : getDefaultArtBitmap();
                        postNotificationInternal(cachedTitle, cachedArtist, cachedAlbum, art, cachedIsPlaying, estimateCurrentPositionMs(), cachedDurationMs, false);
                    }
                });
            } else {
                if (!cachedIsPlaying) {
                    if (cachedTitle != null && !cachedTitle.isEmpty()) {
                        mainHandler.post(() -> {
                            if (!cachedIsPlaying && !isLoadingKeepAliveActive()) {
                                Bitmap art = cachedArtBitmap != null ? cachedArtBitmap : getDefaultArtBitmap();
                                postNotificationInternal(cachedTitle, cachedArtist, cachedAlbum, art, false, estimateCurrentPositionMs(), cachedDurationMs, false);
                            }
                        });
                    }
                } else if (wasLoading && cachedTitle != null && !cachedTitle.isEmpty()) {
                    mainHandler.post(() -> {
                        if (cachedIsPlaying && mediaSession != null) {
                            mediaSession.setPlaybackState(new PlaybackStateCompat.Builder()
                                    .setActions(MEDIA_SESSION_ACTIONS)
                                    .setState(PlaybackStateCompat.STATE_PLAYING, estimateCurrentPositionMs(), 1.0f, SystemClock.elapsedRealtime())
                                    .build());
                        }
                    });
                }
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void isBatteryOptimizationIgnored(PluginCall call) {
        JSObject ret = new JSObject();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            ret.put("supported", false);
            ret.put("ignored", true);
            call.resolve(ret);
            return;
        }
        try {
            android.os.PowerManager pm = (android.os.PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            boolean ignored = pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
            ret.put("supported", true);
            ret.put("ignored", ignored);
            if (Build.VERSION.SDK_INT >= 28) {
                android.app.ActivityManager am = getContext().getSystemService(android.app.ActivityManager.class);
                if (am != null) ret.put("restricted", am.isBackgroundRestricted());
            }
            call.resolve(ret);
        } catch (Exception e) {
            ret.put("supported", false);
            ret.put("ignored", true);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void requestIgnoreBatteryOptimization(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            call.resolve();
            return;
        }
        try {
            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                call.resolve();
            } catch (Exception err) {
                call.reject("Could not open battery settings: " + err.getMessage());
            }
        }
    }

    @PluginMethod
    public void hide(PluginCall call) {
        sSessionActive = false;
        releaseTransientWakeLock();
        try {
            getContext().stopService(new Intent(getContext(), MediaPlaybackService.class));
        } catch (Exception ignored) {}
        if (mediaSession != null) {
            try { mediaSession.setActive(false); } catch (Exception ignored) {}
        }
        if (notificationManager != null) {
            notificationManager.cancel(NOTIFICATION_ID);
        }
        VeenaWidgetProvider.notifyPlaybackUpdate(
                getContext(), null, null, null, null, false, 0, 0
        );
        call.resolve();
    }


    @PluginMethod
    public void getWidgetStatus(PluginCall call) {
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(getContext());
            ComponentName comp4x2 = new ComponentName(getContext(), com.veena.music.widget.VeenaWidgetProvider4x2.class);
            ComponentName comp2x2 = new ComponentName(getContext(), com.veena.music.widget.VeenaWidgetProvider2x2.class);

            int[] ids4x2 = (mgr != null) ? mgr.getAppWidgetIds(comp4x2) : null;
            int[] ids2x2 = (mgr != null) ? mgr.getAppWidgetIds(comp2x2) : null;

            int count4x2 = (ids4x2 != null) ? ids4x2.length : 0;
            int count2x2 = (ids2x2 != null) ? ids2x2.length : 0;

            boolean canPin = false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && mgr != null) {
                canPin = mgr.isRequestPinAppWidgetSupported();
            }

            JSObject ret = new JSObject();
            ret.put("has4x2", count4x2 > 0);
            ret.put("count4x2", count4x2);
            ret.put("has2x2", count2x2 > 0);
            ret.put("count2x2", count2x2);
            ret.put("canPin", canPin);
            call.resolve(ret);
        } catch (Exception e) {
            Log.e(TAG, "getWidgetStatus error: " + e.getMessage(), e);
            JSObject ret = new JSObject();
            ret.put("has4x2", false);
            ret.put("count4x2", 0);
            ret.put("has2x2", false);
            ret.put("count2x2", 0);
            ret.put("canPin", false);
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void requestPinWidget(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            AppWidgetManager appWidgetManager = getContext().getSystemService(AppWidgetManager.class);
            if (appWidgetManager != null && appWidgetManager.isRequestPinAppWidgetSupported()) {
                String type = call.getString("type", "4x2");
                boolean is2x2 = "2x2".equals(type);
                Class<?> providerClass = is2x2 ?
                        com.veena.music.widget.VeenaWidgetProvider2x2.class :
                        com.veena.music.widget.VeenaWidgetProvider4x2.class;
                ComponentName provider = new ComponentName(getContext(), providerClass);

                // Enforce single widget limit of each category (4x2 and 2x2)
                int[] existingIds = appWidgetManager.getAppWidgetIds(provider);
                if (existingIds != null && existingIds.length > 0) {
                    JSObject ret = new JSObject();
                    ret.put("supported", true);
                    ret.put("requested", false);
                    ret.put("alreadyExists", true);
                    ret.put("count", existingIds.length);
                    ret.put("message", "Only one " + type + " widget is permitted on your homescreen.");
                    call.resolve(ret);
                    return;
                }

                boolean requested = appWidgetManager.requestPinAppWidget(provider, null, null);
                JSObject ret = new JSObject();
                ret.put("supported", true);
                ret.put("requested", requested);
                ret.put("alreadyExists", false);
                ret.put("count", 1);
                call.resolve(ret);
                return;
            }
        }
        JSObject ret = new JSObject();
        ret.put("supported", false);
        ret.put("requested", false);
        ret.put("alreadyExists", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void performTick(PluginCall call) {
        try {
            android.os.PowerManager pm = (android.os.PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            if (pm != null && pm.isPowerSaveMode()) {
                call.resolve();
                return;
            }
        } catch (Exception ignored) {}

        if (getActivity() != null) {
            final int type = call.getInt("type", android.view.HapticFeedbackConstants.KEYBOARD_TAP);
            getActivity().runOnUiThread(() -> {
                try {
                    android.view.View decor = getActivity().getWindow().getDecorView();
                    if (decor != null) {
                        decor.performHapticFeedback(
                                type,
                                android.view.HapticFeedbackConstants.FLAG_IGNORE_GLOBAL_SETTING |
                                android.view.HapticFeedbackConstants.FLAG_IGNORE_VIEW_SETTING
                        );
                    }
                } catch (Exception ignored) {}
            });
        }
        call.resolve();
    }


    @PluginMethod
    public void setKeepScreenOn(PluginCall call) {
        final boolean enable = call.getBoolean("enable", false);
        keepScreenOnEnabled = enable;
        Log.i(TAG, "setKeepScreenOn(" + enable + ")");
        if (getActivity() != null) {
            getActivity().runOnUiThread(() -> {
                try {
                    android.view.Window window = getActivity().getWindow();
                    if (window == null) return;
                    if (enable) {
                        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    } else {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    }
                } catch (Exception ignored) {}
            });
        }
        JSObject ret = new JSObject();
        ret.put("enabled", keepScreenOnEnabled);
        call.resolve(ret);
    }

    @PluginMethod
    public void setScreenBrightness(PluginCall call) {
        final float level = call.getFloat("level", -1.0f);
        if (getActivity() != null) {
            getActivity().runOnUiThread(() -> {
                try {
                    android.view.Window window = getActivity().getWindow();
                    if (window == null) return;
                    WindowManager.LayoutParams lp = window.getAttributes();
                    lp.screenBrightness = level < 0f
                            ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
                            : Math.max(0.05f, Math.min(1.0f, level));
                    window.setAttributes(lp);
                } catch (Exception ignored) {}
            });
        }
        JSObject ret = new JSObject();
        ret.put("level", level);
        call.resolve(ret);
    }

    @PluginMethod
    public void getMediaVolume(PluginCall call) {
        updateMediaVolume(call, null);
    }

    @PluginMethod
    public void setMediaVolume(PluginCall call) {
        Double level = call.getDouble("level");
        if (level == null || Double.isNaN(level) || Double.isInfinite(level)) {
            call.reject("A valid volume level is required");
            return;
        }
        updateMediaVolume(call, level);
    }

    private void updateMediaVolume(PluginCall call, Double level) {
        AudioManager manager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (manager == null || manager.isVolumeFixed()) {
            call.reject("Device media volume is unavailable");
            return;
        }

        try {
            final int stream = AudioManager.STREAM_MUSIC;
            final int max = manager.getStreamMaxVolume(stream);
            final int min = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? manager.getStreamMinVolume(stream) : 0;
            if (max <= min) {
                call.reject("Device media volume is unavailable");
                return;
            }
            if (level != null) {
                double normalized = Math.max(0, Math.min(1, level));
                int index = min + (int) Math.round(normalized * (max - min));
                int current = manager.getStreamVolume(stream);
                if (call.getBoolean("voice", false)) {
                    Integer amount = call.getInt("amount");
                    if (amount != null && amount >= -100 && amount <= 100) {
                        index = VoiceLevel.percent(min, max, current, amount, call.getBoolean("relative", false));
                    } else index = call.getBoolean("lower", false) ? Math.max(min, current - 1)
                            : VoiceLevel.target(min, max, current, index);
                }
                if (index != current) manager.setStreamVolume(stream, index, 0);
            }
            JSObject result = new JSObject();
            result.put("level", (manager.getStreamVolume(stream) - min) / (double) (max - min));
            call.resolve(result);
        } catch (RuntimeException error) {
            call.reject("Could not access Android media volume", error);
        }
    }

    @PluginMethod
    public void getChargingStatus(PluginCall call) {
        boolean charging = lastChargingState;
        try {
            Context ctx = getContext();
            if (ctx != null) {
                Intent sticky = ctx.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
                if (sticky != null) {
                    charging = isBatteryIntentCharging(sticky);
                    lastChargingState = charging;
                }
            }
        } catch (Exception ignored) {}
        JSObject ret = new JSObject();
        ret.put("charging", charging);
        call.resolve(ret);
    }

    @PluginMethod
    public void setScreenOrientation(PluginCall call) {
        final String orientation = call.getString("orientation", "landscape");
        if (getActivity() != null) {
            getActivity().runOnUiThread(() -> {
                try {
                    if ("landscape".equalsIgnoreCase(orientation)) {
                        getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                    } else if ("portrait".equalsIgnoreCase(orientation)) {
                        getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                    } else {
                        getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                    }
                } catch (Exception ignored) {}
            });
        }
        call.resolve();
    }


    @PluginMethod
    public void openAppSettings(PluginCall call) {
        if (getActivity() != null) {
            try {
                android.content.Intent intent = new android.content.Intent(
                    android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    android.net.Uri.fromParts("package", getActivity().getPackageName(), null)
                );
                intent.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
                getActivity().startActivity(intent);
                call.resolve();
            } catch (Exception e) {
                call.reject("Failed to open app settings: " + e.getMessage());
            }
        } else {
            call.reject("Activity unavailable");
        }
    }

    private JSObject buildNotificationStatus(Context ctx) {
        boolean systemEnabled = ctx != null && NotificationManagerCompat.from(ctx).areNotificationsEnabled();
        boolean runtimeGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                (ctx != null && ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED);
        JSObject ret = new JSObject();
        ret.put("granted", systemEnabled && runtimeGranted);
        ret.put("systemEnabled", systemEnabled);
        ret.put("runtimeGranted", runtimeGranted);
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        return ret;
    }

    @PluginMethod
    public void hasNotificationPermission(PluginCall call) {
        call.resolve(buildNotificationStatus(getContext()));
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            call.resolve(buildNotificationStatus(ctx));
            return;
        }
        if (ctx != null && ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
            call.resolve(buildNotificationStatus(ctx));
            return;
        }
        try {
            if (getPermissionState("notifications") == PermissionState.GRANTED) {
                call.resolve(buildNotificationStatus(ctx));
                return;
            }
            requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
        } catch (Exception e) {
            Log.e(TAG, "requestNotificationPermission failed", e);
            call.resolve(buildNotificationStatus(ctx));
        }
    }

    @PermissionCallback
    private void notificationPermissionCallback(PluginCall call) {
        if (call == null) return;
        call.resolve(buildNotificationStatus(getContext()));
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Context ctx = getActivity() != null ? getActivity() : getContext();
        if (ctx == null) {
            call.reject("Context unavailable");
            return;
        }
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
            } else {
                intent = new Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", ctx.getPackageName(), null)
                );
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            openAppSettings(call);
        }
    }

    @PluginMethod
    public void setImmersiveMode(PluginCall call) {
        final boolean enable = call.getBoolean("enable", true);
        if (getActivity() != null) {
            getActivity().runOnUiThread(() -> {
                try {
                    android.view.Window window = getActivity().getWindow();
                    if (window == null) return;
                    if (enable) {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                            window.getAttributes().layoutInDisplayCutoutMode =
                                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                        }
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                            android.view.WindowInsetsController controller = window.getInsetsController();
                            if (controller != null) {
                                controller.hide(android.view.WindowInsets.Type.statusBars() | android.view.WindowInsets.Type.navigationBars());
                                controller.setSystemBarsBehavior(android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                            }
                        } else {
                            window.getDecorView().setSystemUiVisibility(
                                    android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                                            | android.view.View.SYSTEM_UI_FLAG_FULLSCREEN
                                            | android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                                            | android.view.View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                                            | android.view.View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                                            | android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            );
                        }
                    } else {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                            android.view.WindowInsetsController controller = window.getInsetsController();
                            if (controller != null) {
                                controller.show(android.view.WindowInsets.Type.statusBars() | android.view.WindowInsets.Type.navigationBars());
                            }
                        } else {
                            window.getDecorView().setSystemUiVisibility(android.view.View.SYSTEM_UI_FLAG_VISIBLE);
                        }
                    }
                } catch (Exception ignored) {}
            });
        }
        call.resolve();
    }


    @PluginMethod
    public void getLocalAudioTracks(PluginCall call) {
        if (!checkStoragePermission()) {
            JSObject result = new JSObject();
            result.put("permissionDenied", true);
            result.put("tracks", new JSArray());
            result.put("count", 0);
            call.resolve(result);
            return;
        }

        final boolean includeAllAudio = call.getBoolean("includeAllAudio", false);

        new Thread(() -> {
            JSArray tracksArray = new JSArray();
            try {
                android.content.ContentResolver resolver = getContext().getContentResolver();
                android.net.Uri uri = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
                java.util.List<String> projList = new java.util.ArrayList<>(java.util.Arrays.asList(
                        MediaStore.Audio.Media._ID,
                        MediaStore.Audio.Media.TITLE,
                        MediaStore.Audio.Media.ARTIST,
                        MediaStore.Audio.Media.ALBUM,
                        MediaStore.Audio.Media.ALBUM_ID,
                        MediaStore.Audio.Media.DURATION,
                        MediaStore.Audio.Media.SIZE,
                        MediaStore.Audio.Media.MIME_TYPE,
                        MediaStore.Audio.Media.DATE_ADDED,
                        MediaStore.Audio.Media.DATA
                ));
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    projList.add(MediaStore.Audio.Media.RELATIVE_PATH);
                }
                String[] projection = projList.toArray(new String[0]);

                long minDurationMs = includeAllAudio ? 5000L : 20000L;
                String selection = MediaStore.Audio.Media.IS_MUSIC + " != 0 AND " + MediaStore.Audio.Media.DURATION + " >= " + minDurationMs;
                String sortOrder = MediaStore.Audio.Media.TITLE + " ASC";

                try (Cursor cursor = resolver.query(uri, projection, selection, null, sortOrder)) {
                    if (cursor != null) {
                        int idCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID);
                        int titleCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE);
                        int artistCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST);
                        int albumCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM);
                        int albumIdCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM_ID);
                        int durationCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION);
                        int sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.SIZE);
                        int mimeCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.MIME_TYPE);
                        int dateAddedCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DATE_ADDED);
                        int dataCol = cursor.getColumnIndex(MediaStore.Audio.Media.DATA);
                        int relPathCol = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                                ? cursor.getColumnIndex(MediaStore.Audio.Media.RELATIVE_PATH)
                                : -1;

                        while (cursor.moveToNext()) {
                            long id = cursor.getLong(idCol);
                            String title = cursor.getString(titleCol);
                            String artist = cursor.getString(artistCol);
                            String album = cursor.getString(albumCol);
                            long albumId = cursor.getLong(albumIdCol);
                            long durationMs = cursor.getLong(durationCol);
                            long size = cursor.getLong(sizeCol);
                            String mime = cursor.getString(mimeCol);
                            long dateAdded = cursor.getLong(dateAddedCol);
                            String filePath = dataCol >= 0 ? cursor.getString(dataCol) : "";
                            String relPath = relPathCol >= 0 ? cursor.getString(relPathCol) : "";

                            if (!includeAllAudio) {
                                String pathCheck = ((relPath != null ? relPath : "") + " " + (filePath != null ? filePath : "") + " " + (album != null ? album : "")).toLowerCase(java.util.Locale.US);
                                String titleLower = title != null ? title.toLowerCase(java.util.Locale.US) : "";
                                if (pathCheck.contains("record") || pathCheck.contains("/call") || pathCheck.contains("call_")
                                        || pathCheck.contains("rec test") || pathCheck.contains("/elre") || pathCheck.contains("recorder")
                                        || pathCheck.contains("voicerecorder") || pathCheck.contains("sound_recorder")
                                        || pathCheck.contains("whatsapp voice") || pathCheck.contains("whatsapp audio")
                                        || titleLower.contains("spam alert") || titleLower.matches("^00\\d{7,}.*")
                                        || titleLower.matches(".*\\(\\+?\\d{7,}\\)_\\d{8,}.*")) {
                                    continue;
                                }
                            }

                            if (title == null || title.trim().isEmpty()) {
                                title = "Track #" + id;
                            }
                            if (artist == null || artist.trim().isEmpty() || "<unknown>".equalsIgnoreCase(artist.trim())) {
                                artist = "Device Audio";
                            }
                            if (album == null || album.trim().isEmpty() || "<unknown>".equalsIgnoreCase(album.trim())) {
                                album = "Local Storage";
                            }
                            if (mime == null || mime.isEmpty()) {
                                mime = "audio/mpeg";
                            }

                            String format = "MP3";
                            String mimeLower = mime.toLowerCase();
                            if (mimeLower.contains("flac")) {
                                format = "FLAC 24-bit";
                            } else if (mimeLower.contains("wav")) {
                                format = "WAV";
                            } else if (mimeLower.contains("aac") || mimeLower.contains("m4a")) {
                                format = "AAC";
                            } else if (mimeLower.contains("ogg") || mimeLower.contains("opus")) {
                                format = "OPUS";
                            } else {
                                format = "320 kbps";
                            }

                            int durationSec = (int) (durationMs / 1000);
                            int mins = durationSec / 60;
                            int secs = durationSec % 60;
                            String durationFormatted = String.format(java.util.Locale.US, "%d:%02d", mins, secs);

                            JSObject trackObj = new JSObject();
                            trackObj.put("id", "local_" + id);
                            trackObj.put("mediaStoreId", id);
                            trackObj.put("title", title);
                            trackObj.put("artist", artist);
                            trackObj.put("album", album);
                            trackObj.put("duration", durationSec);
                            trackObj.put("durationFormatted", durationFormatted);
                            trackObj.put("size", size);
                            trackObj.put("mimeType", mime);
                            trackObj.put("format", format);
                            trackObj.put("dateAdded", dateAdded);
                            int localPort = ensureLocalMediaServer(getContext()).getPort();
                            trackObj.put("streamUrl", "http://127.0.0.1:" + localPort + "/local-audio?id=" + id + "&mime=" + java.net.URLEncoder.encode(mime, "UTF-8"));
                            trackObj.put("artwork", "http://127.0.0.1:" + localPort + "/local-art?id=" + id + "&albumId=" + albumId);
                            trackObj.put("isLocal", true);

                            tracksArray.put(trackObj);
                        }
                    }
                }
            } catch (Exception e) {
                Log.e(TAG, "Error querying local audio tracks: " + e.getMessage(), e);
            }

            JSObject result = new JSObject();
            result.put("permissionDenied", false);
            result.put("tracks", tracksArray);
            result.put("count", tracksArray.length());
            call.resolve(result);
        }).start();
    }

    @PluginMethod
    public void requestStoragePermissions(PluginCall call) {
        if (checkStoragePermission()) {
            JSObject res = new JSObject();
            res.put("granted", true);
            call.resolve(res);
            return;
        }
        String alias = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) ? "audio" : "storage";
        requestPermissionForAlias(alias, call, "storagePermissionCallback");
    }

    @PermissionCallback
    private void storagePermissionCallback(PluginCall call) {
        boolean granted = checkStoragePermission();
        JSObject res = new JSObject();
        res.put("granted", granted);
        res.put("requested", true);
        call.resolve(res);
    }

    @PluginMethod
    public void getMonotonicTime(PluginCall call) {
        JSObject res = new JSObject();
        res.put("monoMs", SystemClock.elapsedRealtimeNanos() / 1_000_000.0);
        call.resolve(res);
    }

    @PluginMethod
    public void getAudioOutputRoute(PluginCall call) {
        Context ctx = getContext();
        AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
        String route = "speaker";
        String deviceName = Build.MODEL != null ? Build.MODEL : "Phone Speaker";
        int defaultLatencyMs = 0;
        int nativeHalLatencyMs = -1;
        int sampleRateHz = 48000;
        int framesPerBuffer = 0;

        if (am != null) {
            try {
                String srProp = am.getProperty(AudioManager.PROPERTY_OUTPUT_SAMPLE_RATE);
                if (srProp != null) sampleRateHz = Integer.parseInt(srProp);
            } catch (Exception ignored) {}
            try {
                String fpbProp = am.getProperty(AudioManager.PROPERTY_OUTPUT_FRAMES_PER_BUFFER);
                if (fpbProp != null) framesPerBuffer = Integer.parseInt(fpbProp);
            } catch (Exception ignored) {}
            try {
                java.lang.reflect.Method getLat = AudioManager.class.getMethod("getOutputLatency", int.class);
                Object latObj = getLat.invoke(am, AudioManager.STREAM_MUSIC);
                if (latObj instanceof Integer) {
                    nativeHalLatencyMs = Math.max(0, (Integer) latObj);
                }
            } catch (Exception ignored) {}

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                AudioDeviceInfo[] devices = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
                int bestPriority = -1;
                for (AudioDeviceInfo dev : devices) {
                    int type = dev.getType();
                    int priority = -1;
                    String candRoute = "speaker";
                    int candLat = 0;

                    if (type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) {
                        priority = 5;
                        candRoute = "bluetooth_a2dp";
                        candLat = 135;
                    } else if (type == 26 || type == 27 || type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) {
                        // TYPE_BLE_HEADSET (26) / TYPE_BLE_SPEAKER (27) / SCO
                        priority = 4;
                        candRoute = "bluetooth_le";
                        candLat = (type == 26 || type == 27) ? 55 : 80;
                    } else if (type == AudioDeviceInfo.TYPE_USB_DEVICE || type == AudioDeviceInfo.TYPE_USB_HEADSET) {
                        priority = 3;
                        candRoute = "usb_dac";
                        candLat = 8;
                    } else if (type == AudioDeviceInfo.TYPE_WIRED_HEADSET || type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES) {
                        priority = 2;
                        candRoute = "wired";
                        candLat = 5;
                    } else if (type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                        priority = 1;
                        candRoute = "speaker";
                        candLat = 0;
                    }

                    if (priority > bestPriority) {
                        bestPriority = priority;
                        route = candRoute;
                        defaultLatencyMs = candLat;
                        CharSequence pName = dev.getProductName();
                        String modelName = Build.MODEL != null ? Build.MODEL : "Phone";
                        String extName = (pName != null) ? pName.toString().trim() : "";
                        if ("speaker".equals(candRoute)) {
                            deviceName = modelName + " Speaker";
                        } else if (!extName.isEmpty() && !extName.equalsIgnoreCase(modelName)) {
                            deviceName = modelName + " + " + extName;
                        } else {
                            deviceName = modelName + " + " + candRoute.replace('_', ' ').toUpperCase();
                        }
                    }
                }
            }
        }

        // Prefer real Android HAL output latency when sensible (> 20ms for Bluetooth or valid non-zero mixer buffer)
        int bufferFrameMs = (framesPerBuffer > 0 && sampleRateHz > 0)
                ? Math.round((framesPerBuffer * 1000f) / sampleRateHz)
                : 0;
        if (nativeHalLatencyMs > 0) {
            if ("speaker".equals(route)) {
                // Relative baseline vs other phone speakers: expose extra mixer frames over 20ms baseline if any
                defaultLatencyMs = Math.max(0, Math.min(45, nativeHalLatencyMs - 20));
            } else if (route.startsWith("bluetooth") && nativeHalLatencyMs >= 45 && nativeHalLatencyMs <= 450) {
                defaultLatencyMs = nativeHalLatencyMs;
            }
        }

        JSObject res = new JSObject();
        res.put("route", route);
        res.put("deviceName", deviceName);
        res.put("defaultLatencyMs", defaultLatencyMs);
        res.put("nativeHalLatencyMs", nativeHalLatencyMs);
        res.put("sampleRateHz", sampleRateHz);
        res.put("framesPerBuffer", framesPerBuffer);
        res.put("bufferFrameMs", bufferFrameMs);
        call.resolve(res);
    }

    private static Equalizer sEqualizer;
    private static BassBoost sBassBoost;

    private synchronized void initAudioEffects() {
        if (sEqualizer == null) {
            try {
                sEqualizer = new Equalizer(0, 0);
                sEqualizer.setEnabled(true);
                Log.i(TAG, "Hardware Equalizer initialized with " + sEqualizer.getNumberOfBands() + " bands");
            } catch (Exception e) {
                Log.w(TAG, "Hardware Equalizer initialization: " + e.getMessage());
            }
        }
        if (sBassBoost == null) {
            try {
                sBassBoost = new BassBoost(0, 0);
                sBassBoost.setEnabled(true);
                Log.i(TAG, "Hardware BassBoost initialized, supported: " + sBassBoost.getStrengthSupported());
            } catch (Exception e) {
                Log.w(TAG, "Hardware BassBoost initialization: " + e.getMessage());
            }
        }
    }

    @PluginMethod
    public void setEqualizerEnabled(PluginCall call) {
        initAudioEffects();
        boolean enabled = call.getBoolean("enabled", true);
        sEqEnabled = enabled;
        if (sEqualizer != null) {
            try {
                sEqualizer.setEnabled(enabled);
            } catch (Exception e) {
                Log.w(TAG, "setEqualizerEnabled failed: " + e.getMessage());
            }
        }
        if (sBassBoost != null) {
            try {
                sBassBoost.setEnabled(enabled);
            } catch (Exception e) {
                Log.w(TAG, "setBassBoostEnabled failed: " + e.getMessage());
            }
        }
        JSObject ret = new JSObject();
        ret.put("enabled", enabled);
        call.resolve(ret);
    }

    @PluginMethod
    public void setEqualizerBandGain(PluginCall call) {
        initAudioEffects();
        if (sEqualizer == null) {
            call.reject("Hardware Equalizer not available on this device");
            return;
        }

        int band = call.getInt("band", -1);
        if (band < 0) {
            call.reject("Invalid band index: " + band);
            return;
        }
        if (band >= sEqualizer.getNumberOfBands()) {
            band = sEqualizer.getNumberOfBands() - 1;
        }

        Double gainDb = call.getDouble("gainDb");
        short level;
        if (gainDb != null) {
            level = (short) Math.round(gainDb * 100);
        } else {
            level = (short) call.getInt("gainMilliBels", 0).intValue();
        }

        try {
            short[] range = sEqualizer.getBandLevelRange();
            if (level < range[0]) level = range[0];
            if (level > range[1]) level = range[1];

            sEqualizer.setEnabled(sEqEnabled);
            sEqualizer.setBandLevel((short) band, level);

            JSObject ret = new JSObject();
            ret.put("band", band);
            ret.put("levelMilliBels", level);
            ret.put("gainDb", level / 100.0);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to set band gain: " + e.getMessage());
        }
    }

    @PluginMethod
    public void setEqualizerBands(PluginCall call) {
        initAudioEffects();
        if (sEqualizer == null) {
            call.reject("Hardware Equalizer not available");
            return;
        }

        JSArray gains = call.getArray("gains");
        if (gains == null) {
            call.reject("Missing gains array");
            return;
        }

        try {
            sEqualizer.setEnabled(sEqEnabled);
            short[] range = sEqualizer.getBandLevelRange();
            int numBands = sEqualizer.getNumberOfBands();
            int count = Math.min(gains.length(), numBands);

            for (int i = 0; i < count; i++) {
                double val = gains.getDouble(i);
                short level = (short) Math.round(val * 100);
                if (level < range[0]) level = range[0];
                if (level > range[1]) level = range[1];
                sEqualizer.setBandLevel((short) i, level);
            }

            JSObject ret = new JSObject();
            ret.put("appliedBands", count);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to set bands: " + e.getMessage());
        }
    }

    @PluginMethod
    public void setEqualizerPreset(PluginCall call) {
        initAudioEffects();
        if (sEqualizer == null) {
            call.reject("Hardware Equalizer not available");
            return;
        }

        int preset = call.getInt("preset", -1);
        try {
            if (preset >= 0 && preset < sEqualizer.getNumberOfPresets()) {
                sEqualizer.setEnabled(sEqEnabled);
                sEqualizer.usePreset((short) preset);
                JSObject ret = new JSObject();
                ret.put("preset", preset);
                ret.put("presetName", sEqualizer.getPresetName((short) preset));
                call.resolve(ret);
                return;
            }

            String presetName = call.getString("presetName");
            if (presetName != null) {
                short numPresets = sEqualizer.getNumberOfPresets();
                for (short p = 0; p < numPresets; p++) {
                    if (sEqualizer.getPresetName(p).equalsIgnoreCase(presetName)) {
                        sEqualizer.setEnabled(sEqEnabled);
                        sEqualizer.usePreset(p);
                        JSObject ret = new JSObject();
                        ret.put("preset", p);
                        ret.put("presetName", sEqualizer.getPresetName(p));
                        call.resolve(ret);
                        return;
                    }
                }
            }
            call.reject("Preset not found");
        } catch (Exception e) {
            call.reject("Failed to apply preset: " + e.getMessage());
        }
    }

    @PluginMethod
    public void setBassBoost(PluginCall call) {
        initAudioEffects();
        if (sBassBoost == null) {
            call.reject("Hardware BassBoost not available");
            return;
        }

        try {
            Double strObj = call.getDouble("strength");
            if (strObj == null) {
                strObj = (double) call.getInt("strength", 0);
            }
            short strength;
            if (strObj <= 1.0 && strObj > 0.0) {
                strength = (short) Math.round(strObj * 1000);
            } else {
                strength = (short) Math.min(1000, Math.max(0, Math.round(strObj)));
            }

            sBassBoost.setEnabled(sEqEnabled && strength > 0);
            if (sBassBoost.getStrengthSupported()) {
                sBassBoost.setStrength(strength);
            }

            JSObject ret = new JSObject();
            ret.put("strength", strength);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to set bass boost: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getEqualizerParameters(PluginCall call) {
        initAudioEffects();
        if (sEqualizer == null) {
            call.reject("Hardware Equalizer not available");
            return;
        }

        try {
            JSObject ret = new JSObject();
            ret.put("enabled", sEqualizer.getEnabled());
            int numBands = sEqualizer.getNumberOfBands();
            ret.put("numberOfBands", numBands);

            short[] levelRange = sEqualizer.getBandLevelRange();
            ret.put("minLevelDb", levelRange[0] / 100.0);
            ret.put("maxLevelDb", levelRange[1] / 100.0);

            JSArray bandsArray = new JSArray();
            for (short b = 0; b < numBands; b++) {
                JSObject bandObj = new JSObject();
                bandObj.put("index", b);
                bandObj.put("centerFreqHz", sEqualizer.getCenterFreq(b) / 1000); // mHz to Hz
                bandObj.put("currentGainDb", sEqualizer.getBandLevel(b) / 100.0);
                bandsArray.put(bandObj);
            }
            ret.put("bands", bandsArray);

            short numPresets = sEqualizer.getNumberOfPresets();
            JSArray presetsArray = new JSArray();
            for (short p = 0; p < numPresets; p++) {
                JSObject pObj = new JSObject();
                pObj.put("index", p);
                pObj.put("name", sEqualizer.getPresetName(p));
                presetsArray.put(pObj);
            }
            ret.put("presets", presetsArray);

            if (sBassBoost != null) {
                ret.put("bassBoostSupported", sBassBoost.getStrengthSupported());
                ret.put("bassBoostStrength", sBassBoost.getRoundedStrength());
            }

            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to query equalizer parameters: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getDeviceName(PluginCall call) {
        String name = "";
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.JELLY_BEAN_MR1) {
                name = android.provider.Settings.Global.getString(
                    getContext().getContentResolver(),
                    "device_name"
                );
            }
            if (name == null || name.trim().isEmpty()) {
                name = android.provider.Settings.Secure.getString(
                    getContext().getContentResolver(),
                    "bluetooth_name"
                );
            }
        } catch (Exception ignored) {}

        if (name == null || name.trim().isEmpty()) {
            String manufacturer = Build.MANUFACTURER;
            String model = Build.MODEL;
            if (model != null && manufacturer != null && !manufacturer.isEmpty() && model.toLowerCase().startsWith(manufacturer.toLowerCase())) {
                name = model;
            } else if (manufacturer != null && !manufacturer.isEmpty() && model != null) {
                name = manufacturer.substring(0, 1).toUpperCase() + manufacturer.substring(1) + " " + model;
            } else {
                name = model != null ? model : "Veena Listener";
            }
        }

        JSObject res = new JSObject();
        res.put("deviceName", name);
        call.resolve(res);
    }

    private boolean launchApkInstallerIntent(File apkFile) {
        try {
            Context ctx = getContext();
            if (ctx == null || apkFile == null || !apkFile.exists()) return false;
            Uri contentUri = FileProvider.getUriForFile(
                ctx,
                ctx.getPackageName() + ".fileprovider",
                apkFile
            );
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(contentUri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            return true;
        } catch (Exception e) {
            Log.e(TAG, "launchApkInstallerIntent error", e);
            return false;
        }
    }

    private File resolveUpdateApkFile(String rawName) {
        Context ctx = getContext();
        File dir = new File(ctx.getCacheDir(), "updates");
        if (!dir.exists()) dir.mkdirs();
        String safe = (rawName == null ? "Veena-update.apk" : rawName).replaceAll("[^a-zA-Z0-9._-]", "_");
        if (!safe.toLowerCase().endsWith(".apk")) safe = safe + ".apk";
        return new File(dir, safe);
    }

    private boolean canInstallUnknownApps() {
        Context ctx = getContext();
        if (ctx == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                return ctx.getPackageManager().canRequestPackageInstalls();
            } catch (Exception ignored) {
                return true;
            }
        }
        return true;
    }

    private void openUnknownAppsPermissionSettings() {
        try {
            Context ctx = getContext();
            if (ctx == null) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName())
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(intent);
            }
        } catch (Exception e) {
            Log.w(TAG, "openUnknownAppsPermissionSettings failed", e);
        }
    }

    @PluginMethod
    public void downloadAppUpdate(PluginCall call) {
        String downloadUrl = call.getString("url", "");
        String expectedSha256 = call.getString("expectedSha256", "");
        String fileName = call.getString("fileName", "Veena-update.apk");

        if (downloadUrl == null || !downloadUrl.startsWith("https://")) {
            call.reject("Invalid release download URL");
            return;
        }

        artworkExecutor.execute(() -> {
            HttpURLConnection conn = null;
            InputStream in = null;
            FileOutputStream out = null;
            File targetFile = resolveUpdateApkFile(fileName);
            File tempFile = new File(targetFile.getParentFile(), targetFile.getName() + ".part");
            try {
                String currentUrl = downloadUrl;
                int redirects = 0;
                while (redirects < 6) {
                    URL url = new URL(currentUrl);
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(30000);
                    conn.setRequestProperty("User-Agent", "VEENA-Android-Updater");
                    int code = conn.getResponseCode();
                    if (code == HttpURLConnection.HTTP_MOVED_TEMP
                        || code == HttpURLConnection.HTTP_MOVED_PERM
                        || code == HttpURLConnection.HTTP_SEE_OTHER
                        || code == 307
                        || code == 308) {
                        String next = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (next == null || next.isEmpty()) {
                            call.reject("Redirect missing location");
                            return;
                        }
                        currentUrl = new URL(url, next).toString();
                        redirects++;
                        continue;
                    }
                    break;
                }

                if (conn == null) {
                    call.reject("Could not open release connection");
                    return;
                }
                int status = conn.getResponseCode();
                if (status < 200 || status >= 300) {
                    call.reject("Download failed with HTTP " + status);
                    return;
                }

                long totalBytes = conn.getContentLengthLong();
                in = conn.getInputStream();
                out = new FileOutputStream(tempFile);
                MessageDigest digest = MessageDigest.getInstance("SHA-256");

                byte[] buf = new byte[16384];
                long downloaded = 0;
                int lastPercent = -1;
                long lastEmitTs = 0;
                int read;
                while ((read = in.read(buf)) != -1) {
                    out.write(buf, 0, read);
                    digest.update(buf, 0, read);
                    downloaded += read;
                    int percent = totalBytes > 0 ? (int) Math.min(100L, (downloaded * 100L) / totalBytes) : -1;
                    long now = SystemClock.elapsedRealtime();
                    if (percent != lastPercent && (now - lastEmitTs >= 120 || percent == 100)) {
                        lastPercent = percent;
                        lastEmitTs = now;
                        JSObject prog = new JSObject();
                        prog.put("percent", Math.max(0, percent));
                        prog.put("downloadedBytes", downloaded);
                        prog.put("totalBytes", totalBytes);
                        notifyListeners("onUpdateDownloadProgress", prog);
                    }
                }
                out.flush();
                out.close();
                out = null;
                in.close();
                in = null;

                byte[] hashBytes = digest.digest();
                StringBuilder hex = new StringBuilder();
                for (byte b : hashBytes) {
                    hex.append(String.format("%02x", b));
                }
                String actualSha256 = hex.toString();

                if (expectedSha256 != null && !expectedSha256.trim().isEmpty()) {
                    String cleanExpected = expectedSha256.trim().toLowerCase();
                    if (!actualSha256.equals(cleanExpected)) {
                        if (tempFile.exists()) tempFile.delete();
                        call.reject("Downloaded package integrity check failed");
                        return;
                    }
                }

                if (targetFile.exists()) targetFile.delete();
                if (!tempFile.renameTo(targetFile)) {
                    call.reject("Unable to finalize downloaded package");
                    return;
                }

                JSObject endProg = new JSObject();
                endProg.put("percent", 100);
                endProg.put("downloadedBytes", downloaded);
                endProg.put("totalBytes", totalBytes > 0 ? totalBytes : downloaded);
                notifyListeners("onUpdateDownloadProgress", endProg);

                boolean allowed = canInstallUnknownApps();
                boolean launched = false;
                if (allowed) {
                    launched = launchApkInstallerIntent(targetFile);
                } else {
                    openUnknownAppsPermissionSettings();
                }

                JSObject res = new JSObject();
                res.put("downloaded", true);
                res.put("fileName", targetFile.getName());
                res.put("sha256", actualSha256);
                res.put("needsInstallPermission", !allowed);
                res.put("launchedInstaller", launched);
                call.resolve(res);
            } catch (Exception e) {
                if (tempFile.exists()) tempFile.delete();
                call.reject("Update download failed: " + (e.getMessage() != null ? e.getMessage() : "network error"));
            } finally {
                try { if (out != null) out.close(); } catch (Exception ignored) {}
                try { if (in != null) in.close(); } catch (Exception ignored) {}
                if (conn != null) conn.disconnect();
            }
        });
    }

    @PluginMethod
    public void installDownloadedUpdate(PluginCall call) {
        String fileName = call.getString("fileName", "Veena-update.apk");
        File targetFile = resolveUpdateApkFile(fileName);
        if (!targetFile.exists()) {
            JSObject res = new JSObject();
            res.put("exists", false);
            res.put("needsInstallPermission", false);
            res.put("launchedInstaller", false);
            call.resolve(res);
            return;
        }
        boolean allowed = canInstallUnknownApps();
        boolean launched = false;
        if (allowed) {
            launched = launchApkInstallerIntent(targetFile);
        } else {
            openUnknownAppsPermissionSettings();
        }
        JSObject res = new JSObject();
        res.put("exists", true);
        res.put("needsInstallPermission", !allowed);
        res.put("launchedInstaller", launched);
        call.resolve(res);
    }

    private boolean checkStoragePermission() {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_MEDIA_AUDIO) == PackageManager.PERMISSION_GRANTED;
        } else {
            return ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
        }
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        sSessionActive = false;
        sInstance = null;
        MediaPlaybackService.setNotification(null);
        releaseTransientWakeLock();
        artworkExecutor.shutdownNow();
        try {
            VeenaWidgetProvider.syncProgress(getContext(), 0, 0, false);
        } catch (Exception ignored) {}
        try {
            getContext().stopService(new Intent(getContext(), MediaPlaybackService.class));
        } catch (Exception ignored) {}
        if (partyServer != null) {
            try { partyServer.stop(); } catch (Exception ignored) {}
        }
        if (localMediaServer != null) {
            try { localMediaServer.stop(); } catch (Exception ignored) {}
        }
        if (sEqualizer != null) {
            try { sEqualizer.release(); } catch (Exception ignored) {}
            sEqualizer = null;
        }
        if (sBassBoost != null) {
            try { sBassBoost.release(); } catch (Exception ignored) {}
            sBassBoost = null;
        }
        if (actionReceiver != null) {
            try {
                getContext().unregisterReceiver(actionReceiver);
            } catch (Exception ignored) {}
            actionReceiver = null;
        }
        if (noisyReceiver != null) {
            try {
                getContext().unregisterReceiver(noisyReceiver);
            } catch (Exception ignored) {}
            noisyReceiver = null;
        }
        if (batteryReceiver != null) {
            try {
                getContext().unregisterReceiver(batteryReceiver);
            } catch (Exception ignored) {}
            batteryReceiver = null;
        }
        if (mediaSession != null) {
            CarMediaBrowserService.clearSession(getContext());
            mediaSession = null;
        }
        if (notificationManager != null) {
            notificationManager.cancel(NOTIFICATION_ID);
        }
    }
}
