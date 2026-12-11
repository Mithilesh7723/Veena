package com.veena.music;

import android.content.Context;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.support.v4.media.MediaBrowserCompat.MediaItem;
import android.support.v4.media.MediaDescriptionCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;

import androidx.media.MediaBrowserServiceCompat;
import androidx.media.MediaSessionManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** Projects the phone player's current queue and media session to Android Auto. */
public class CarMediaBrowserService extends MediaBrowserServiceCompat {
    private static final String ROOT = "veena-playback";
    private static final String ANDROID_AUTO = "com.google.android.projection.gearhead";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static MediaSessionCompat session;
    private static volatile CarMediaBrowserService instance;
    private static volatile List<MediaItem> queue = Collections.emptyList();

    static synchronized MediaSessionCompat session(Context context) {
        if (session == null) {
            session = new MediaSessionCompat(context.getApplicationContext(), "VeenaMediaSession");
            clearSession();
        }
        return session;
    }

    static synchronized void clearSession() {
        updateQueue(null);
        if (session == null) return;
        session.setCallback(null);
        session.setMetadata(null);
        session.setActive(false);
        session.setPlaybackState(new PlaybackStateCompat.Builder()
                .setState(PlaybackStateCompat.STATE_ERROR, 0, 0)
                .setErrorMessage(PlaybackStateCompat.ERROR_CODE_APP_ERROR,
                        "Open Veena on your phone to load the playback queue.")
                .build());
    }

    static void updateQueue(JSONArray tracks) {
        List<MediaItem> items = new ArrayList<>();
        for (int i = 0; tracks != null && i < Math.min(tracks.length(), 60); i++) {
            JSONObject track = tracks.optJSONObject(i);
            if (track == null) continue;
            String id = track.optString("id");
            String title = track.optString("title");
            if (id.isEmpty() || title.isEmpty()) continue;
            MediaDescriptionCompat.Builder description = new MediaDescriptionCompat.Builder()
                    .setMediaId(id).setTitle(title).setSubtitle(track.optString("artist"));
            Uri artwork = Uri.parse(track.optString("artworkUrl"));
            if ("https".equals(artwork.getScheme())) description.setIconUri(artwork);
            items.add(new MediaItem(description.build(), MediaItem.FLAG_PLAYABLE));
        }
        queue = items;
        MAIN.post(() -> {
            CarMediaBrowserService service = instance;
            if (service != null) service.notifyChildrenChanged(ROOT);
        });
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        setSessionToken(session(this).getSessionToken());
    }

    @Override
    public BrowserRoot onGetRoot(String clientPackage, int clientUid, Bundle hints) {
        if (clientUid == Process.myUid() || clientUid == Process.SYSTEM_UID
                || (ANDROID_AUTO.equals(clientPackage) && isTrustedAndroidAuto(clientUid))) {
            return new BrowserRoot(ROOT, null);
        }
        return null;
    }

    private boolean isTrustedAndroidAuto(int uid) {
        // MediaBrowserService verifies that clientPackage belongs to the calling UID.
        // Android Auto can be Play-signed with a different key from Play Services.
        return getPackageManager().checkSignatures(ANDROID_AUTO, "com.google.android.gms")
                == PackageManager.SIGNATURE_MATCH
                || MediaSessionManager.getSessionManager(this).isTrustedForMediaControl(
                        new MediaSessionManager.RemoteUserInfo(ANDROID_AUTO, -1, uid));
    }

    @Override
    public void onLoadChildren(String parentId, Result<List<MediaItem>> result) {
        result.sendResult(ROOT.equals(parentId) ? queue : Collections.emptyList());
    }

    @Override
    public void onDestroy() {
        if (instance == this) instance = null;
        super.onDestroy();
    }
}
