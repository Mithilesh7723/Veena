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
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.util.Log;
import android.view.WindowManager;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.app.NotificationCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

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

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import com.veena.music.widget.VeenaWidgetProvider;
import com.veena.music.widget.VeenaWidgetProvider4x2;
import com.veena.music.widget.VeenaWidgetProvider2x2;

@CapacitorPlugin(name = "MediaNotification")
public class MediaNotificationPlugin extends Plugin {

    private static final String CHANNEL_ID = "veena_music_playback_v2";
    private static final int NOTIFICATION_ID = 1001;
    private static final String TAG = "VeenaMediaNotification";

    public static final String ACTION_PLAY = "com.veena.music.ACTION_PLAY";
    public static final String ACTION_PAUSE = "com.veena.music.ACTION_PAUSE";
    public static final String ACTION_NEXT = "com.veena.music.ACTION_NEXT";
    public static final String ACTION_PREV = "com.veena.music.ACTION_PREV";

    private static MediaNotificationPlugin sInstance;

    public static void dispatchMediaAction(String action) {
        if (sInstance != null) {
            sInstance.sendActionToJs(action);
        }
    }

    private MediaSessionCompat mediaSession;
    private NotificationManager notificationManager;
    private BroadcastReceiver actionReceiver;
    private static PartyServer partyServer;

    @Override
    public void load() {
        super.load();
        sInstance = this;
        Context context = getContext();
        if (partyServer == null) {
            partyServer = new PartyServer(context);
        }
        if (!partyServer.isRunning()) {
            try {
                partyServer.start(PartyServer.DEFAULT_PORT);
                Log.i(TAG, "Veena PartyServer auto-started on load at port " + PartyServer.DEFAULT_PORT);
            } catch (Exception e) {
                Log.w(TAG, "Veena PartyServer auto-start: " + e.getMessage());
            }
        }

        // Request POST_NOTIFICATIONS on Android 13+
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                if (getActivity() != null) {
                    ActivityCompat.requestPermissions(getActivity(), new String[]{Manifest.permission.POST_NOTIFICATIONS}, 101);
                }
            }
        }

        notificationManager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        createNotificationChannel();

        // Initialize Android MediaSession for Lock Screen & Notification shade
        mediaSession = new MediaSessionCompat(context, "VeenaMediaSession");
        mediaSession.setCallback(new MediaSessionCompat.Callback() {
            @Override
            public void onPlay() {
                sendActionToJs("play");
            }

            @Override
            public void onPause() {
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
            public void onSeekTo(long pos) {
                JSObject ret = new JSObject();
                ret.put("action", "seek");
                ret.put("positionMs", pos);
                notifyListeners("onMediaAction", ret);
            }
        });
        mediaSession.setActive(true);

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
                }
            }
        };

        IntentFilter filter = new IntentFilter();
        filter.addAction(ACTION_PLAY);
        filter.addAction(ACTION_PAUSE);
        filter.addAction(ACTION_NEXT);
        filter.addAction(ACTION_PREV);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.registerReceiver(actionReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            context.registerReceiver(actionReceiver, filter);
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "VEENA Music Playback",
                    NotificationManager.IMPORTANCE_DEFAULT
            );
            channel.setDescription("Controls and Now Playing artwork on lock screen and notification shade");
            channel.setShowBadge(true);
            channel.setSound(null, null);
            channel.enableVibration(false);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            if (notificationManager != null) {
                notificationManager.createNotificationChannel(channel);
            }
        }
    }

    private void sendActionToJs(String action) {
        JSObject ret = new JSObject();
        ret.put("action", action);
        notifyListeners("onMediaAction", ret);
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

        Log.d(TAG, "show() called: title=" + title + ", artist=" + artist + ", isPlaying=" + isPlaying + ", durationMs=" + durationMs);

        // Update Homescreen Widgets
        VeenaWidgetProvider.notifyPlaybackUpdate(
                getContext(), title, artist, album, artworkUrl, isPlaying, positionMs, durationMs
        );

        // Run background bitmap download and notification construction
        new Thread(() -> {
            try {
                Context context = getContext();

                // Intent to open MainActivity on notification tap
                Intent openIntent = new Intent(context, MainActivity.class);
                openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                PendingIntent contentPendingIntent = PendingIntent.getActivity(
                        context, 0, openIntent,
                        PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0)
                );

                // Action intents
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

                // Download artwork bitmap if available
                Bitmap artBitmap = null;
                if (artworkUrl != null && !artworkUrl.isEmpty()) {
                    try {
                        URL url = new URL(artworkUrl);
                        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
                        conn.setDoInput(true);
                        conn.setConnectTimeout(4000);
                        conn.setReadTimeout(4000);
                        conn.connect();
                        InputStream input = conn.getInputStream();
                        artBitmap = BitmapFactory.decodeStream(input);
                    } catch (Exception ignored) {}
                }

                // Update MediaMetadataCompat on mediaSession (CRUCIAL for Lock Screen Player!)
                MediaMetadataCompat.Builder metaBuilder = new MediaMetadataCompat.Builder()
                        .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
                        .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, artist)
                        .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, album)
                        .putString(MediaMetadataCompat.METADATA_KEY_ALBUM_ARTIST, artist)
                        .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, durationMs > 0 ? durationMs : 180000);

                if (artBitmap != null) {
                    metaBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, artBitmap);
                    metaBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_ART, artBitmap);
                }
                mediaSession.setMetadata(metaBuilder.build());

                // Update PlaybackStateCompat with exact position and seeking capability
                int state = isPlaying ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED;
                PlaybackStateCompat.Builder stateBuilder = new PlaybackStateCompat.Builder()
                        .setActions(PlaybackStateCompat.ACTION_PLAY | PlaybackStateCompat.ACTION_PAUSE |
                                PlaybackStateCompat.ACTION_SKIP_TO_NEXT | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS |
                                PlaybackStateCompat.ACTION_SEEK_TO)
                        .setState(state, positionMs, 1.0f, SystemClock.elapsedRealtime());
                mediaSession.setPlaybackState(stateBuilder.build());

                // Build rich Media Notification
                NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
                        .setSmallIcon(android.R.drawable.ic_media_play)
                        .setContentTitle(title)
                        .setContentText(artist)
                        .setSubText(album)
                        .setContentIntent(contentPendingIntent)
                        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                        .setPriority(NotificationCompat.PRIORITY_MAX)
                        .setOngoing(isPlaying)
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
                if (notificationManager != null) {
                    MediaPlaybackService.setNotification(notification);
                    notificationManager.notify(NOTIFICATION_ID, notification);
                    if (isPlaying) {
                        try {
                            Intent serviceIntent = new Intent(context, MediaPlaybackService.class);
                            serviceIntent.setAction(MediaPlaybackService.ACTION_START_OR_UPDATE);
                            androidx.core.content.ContextCompat.startForegroundService(context, serviceIntent);
                        } catch (Exception ignored) {}
                    }
                }

                call.resolve();
            } catch (Exception e) {
                Log.e(TAG, "Failed to show media notification: " + e.getMessage(), e);
                call.reject("Failed to show media notification: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void updatePlaybackState(PluginCall call) {
        if (mediaSession == null) {
            call.resolve();
            return;
        }
        boolean isPlaying = call.getBoolean("isPlaying", true);
        long positionMs = call.getInt("positionMs", 0);
        int state = isPlaying ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED;

        mediaSession.setPlaybackState(new PlaybackStateCompat.Builder()
                .setActions(PlaybackStateCompat.ACTION_PLAY | PlaybackStateCompat.ACTION_PAUSE |
                        PlaybackStateCompat.ACTION_SKIP_TO_NEXT | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS |
                        PlaybackStateCompat.ACTION_SEEK_TO)
                .setState(state, positionMs, 1.0f, SystemClock.elapsedRealtime())
                .build());

        VeenaWidgetProvider.notifyPlaybackUpdate(
                getContext(), null, null, null, null, isPlaying, positionMs, 0
        );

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

    @PluginMethod
    public void getDeviceIp(PluginCall call) {
        String foundIp = "";
        String networkType = "none";
        boolean isWifiOrHotspotActive = false;
        try {
            List<NetworkInterface> interfaces = Collections.list(NetworkInterface.getNetworkInterfaces());
            // Priority 1: Check WiFi Access Point (Hotspot) & WLAN interfaces: ap*, softap*, swlan*, wlan*
            for (NetworkInterface intf : interfaces) {
                if (!intf.isUp()) continue;
                String name = intf.getName().toLowerCase();
                if (name.startsWith("ap") || name.contains("softap") || name.startsWith("swlan") || name.startsWith("wlan")) {
                    List<InetAddress> addrs = Collections.list(intf.getInetAddresses());
                    for (InetAddress addr : addrs) {
                        if (!addr.isLoopbackAddress() && addr instanceof Inet4Address) {
                            foundIp = addr.getHostAddress();
                            if (name.startsWith("ap") || name.contains("softap") || (foundIp != null && (foundIp.startsWith("192.168.43.") || foundIp.startsWith("192.168.50.")))) {
                                networkType = "hotspot";
                            } else {
                                networkType = "wifi";
                            }
                            isWifiOrHotspotActive = true;
                            break;
                        }
                    }
                }
                if (isWifiOrHotspotActive) break;
            }
            // Priority 2: Check any tethering / USB / Ethernet interface
            if (!isWifiOrHotspotActive) {
                for (NetworkInterface intf : interfaces) {
                    if (intf.isLoopback() || !intf.isUp()) continue;
                    String name = intf.getName().toLowerCase();
                    if (name.startsWith("rndis") || name.startsWith("eth")) {
                        List<InetAddress> addrs = Collections.list(intf.getInetAddresses());
                        for (InetAddress addr : addrs) {
                            if (!addr.isLoopbackAddress() && addr instanceof Inet4Address) {
                                foundIp = addr.getHostAddress();
                                networkType = "hotspot";
                                isWifiOrHotspotActive = true;
                                break;
                            }
                        }
                    }
                    if (isWifiOrHotspotActive) break;
                }
            }
            // Priority 3: Cellular (marked as cellular so we know Wi-Fi / Hotspot is NOT active)
            if (!isWifiOrHotspotActive) {
                for (NetworkInterface intf : interfaces) {
                    if (intf.isLoopback() || !intf.isUp()) continue;
                    List<InetAddress> addrs = Collections.list(intf.getInetAddresses());
                    for (InetAddress addr : addrs) {
                        if (!addr.isLoopbackAddress() && addr instanceof Inet4Address) {
                            networkType = "cellular";
                            break;
                        }
                    }
                    if ("cellular".equals(networkType)) break;
                }
            }
        } catch (Exception ex) {
            Log.e(TAG, "Error detecting device IP: " + ex.getMessage());
        }

        JSObject ret = new JSObject();
        ret.put("ip", foundIp);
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
            partyServer.start(PartyServer.DEFAULT_PORT);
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
        boolean granted = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
        if (!granted && getActivity() != null) {
            ActivityCompat.requestPermissions(getActivity(), new String[]{Manifest.permission.CAMERA}, 102);
        }
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void hasCameraPermission(PluginCall call) {
        boolean granted = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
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
    public void hide(PluginCall call) {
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

        new Thread(() -> {
            JSArray tracksArray = new JSArray();
            try {
                android.content.ContentResolver resolver = getContext().getContentResolver();
                android.net.Uri uri = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
                String[] projection = new String[]{
                        MediaStore.Audio.Media._ID,
                        MediaStore.Audio.Media.TITLE,
                        MediaStore.Audio.Media.ARTIST,
                        MediaStore.Audio.Media.ALBUM,
                        MediaStore.Audio.Media.ALBUM_ID,
                        MediaStore.Audio.Media.DURATION,
                        MediaStore.Audio.Media.SIZE,
                        MediaStore.Audio.Media.MIME_TYPE,
                        MediaStore.Audio.Media.DATE_ADDED
                };

                String selection = MediaStore.Audio.Media.IS_MUSIC + " != 0 AND " + MediaStore.Audio.Media.DURATION + " >= 5000";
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
                            trackObj.put("streamUrl", "http://127.0.0.1:8765/local-audio?id=" + id + "&mime=" + java.net.URLEncoder.encode(mime, "UTF-8"));
                            trackObj.put("artwork", "http://127.0.0.1:8765/local-art?id=" + id + "&albumId=" + albumId);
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

        if (getActivity() != null) {
            getActivity().runOnUiThread(() -> {
                try {
                    String[] perms;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        perms = new String[]{Manifest.permission.READ_MEDIA_AUDIO};
                    } else {
                        perms = new String[]{Manifest.permission.READ_EXTERNAL_STORAGE};
                    }
                    ActivityCompat.requestPermissions(getActivity(), perms, 1024);
                } catch (Exception ignored) {}
            });
        }
        JSObject res = new JSObject();
        res.put("granted", false);
        res.put("requested", true);
        call.resolve(res);
    }

    @PluginMethod
    public void getAudioOutputRoute(PluginCall call) {
        Context ctx = getContext();
        AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
        String route = "speaker";
        int defaultLatencyMs = 0;

        if (am != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            AudioDeviceInfo[] devices = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
            for (AudioDeviceInfo dev : devices) {
                int type = dev.getType();
                if (type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) {
                    route = "bluetooth_a2dp";
                    defaultLatencyMs = 135;
                    break;
                } else if (type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) {
                    route = "bluetooth_le";
                    defaultLatencyMs = 80;
                    break;
                } else if (type == AudioDeviceInfo.TYPE_WIRED_HEADSET || type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES) {
                    route = "wired";
                    defaultLatencyMs = 5;
                } else if (type == AudioDeviceInfo.TYPE_USB_DEVICE || type == AudioDeviceInfo.TYPE_USB_HEADSET) {
                    route = "usb_dac";
                    defaultLatencyMs = 8;
                }
            }
        }

        JSObject res = new JSObject();
        res.put("route", route);
        res.put("defaultLatencyMs", defaultLatencyMs);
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

            sEqualizer.setEnabled(true);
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
            sEqualizer.setEnabled(true);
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
                sEqualizer.setEnabled(true);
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
                        sEqualizer.setEnabled(true);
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

            sBassBoost.setEnabled(strength > 0);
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
            if (model != null && manufacturer != null && model.toLowerCase().startsWith(manufacturer.toLowerCase())) {
                name = model;
            } else if (manufacturer != null && model != null) {
                name = manufacturer.substring(0, 1).toUpperCase() + manufacturer.substring(1) + " " + model;
            } else {
                name = model != null ? model : "Veena Listener";
            }
        }

        JSObject res = new JSObject();
        res.put("deviceName", name);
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
        // Do not destroy static partyServer here so sessions survive screen rotation
        if (actionReceiver != null) {
            try {
                getContext().unregisterReceiver(actionReceiver);
            } catch (Exception ignored) {}
        }
        if (mediaSession != null) {
            mediaSession.release();
        }
        if (notificationManager != null) {
            notificationManager.cancel(NOTIFICATION_ID);
        }
    }
}
