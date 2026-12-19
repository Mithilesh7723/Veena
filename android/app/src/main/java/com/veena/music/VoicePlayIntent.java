package com.veena.music;

import android.app.SearchManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import com.getcapacitor.JSObject;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Extracts and builds Assistant / Gemini / deep-link voice search payloads.
 */
final class VoicePlayIntent {
    private static final AtomicInteger SEQ = new AtomicInteger(10000);

    private VoicePlayIntent() {}

    static int nextSeq() {
        return SEQ.incrementAndGet();
    }

    static JSObject fromSessionSearch(String query, Bundle extras, boolean autoplay, boolean bringToFront) {
        JSObject obj = new JSObject();
        Bundle safe = extras != null ? extras : Bundle.EMPTY;
        String q = safeTrim(query);
        String focus = safeTrim(safe.getString(MediaStore.EXTRA_MEDIA_FOCUS));
        String artist = safeTrim(safe.getString(MediaStore.EXTRA_MEDIA_ARTIST));
        String album = safeTrim(safe.getString(MediaStore.EXTRA_MEDIA_ALBUM));
        String title = safeTrim(safe.getString(MediaStore.EXTRA_MEDIA_TITLE));
        if (q.isEmpty()) q = safeTrim(safe.getString(SearchManager.QUERY));
        if (q.isEmpty()) q = joinNonEmpty(title, artist, album);

        obj.put("action", autoplay ? "playFromSearch" : "prepareFromSearch");
        obj.put("query", q);
        obj.put("focus", focus);
        obj.put("artist", artist);
        obj.put("album", album);
        obj.put("title", title);
        obj.put("autoplay", autoplay);
        obj.put("openFullscreen", bringToFront && autoplay);
        obj.put("actionSeq", nextSeq());
        return obj;
    }

    static JSObject consumeActivityIntent(Intent intent) {
        if (intent == null) return null;
        String action = intent.getAction();
        Uri data = intent.getData();

        boolean isMediaSearch = MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH.equals(action)
                || "com.google.android.gms.actions.SEARCH_ACTION".equals(action)
                || "actions.intent.PLAY_MEDIA".equals(action);
        boolean isDeepLink = Intent.ACTION_VIEW.equals(action) && data != null
                && "veena".equalsIgnoreCase(data.getScheme())
                && ("play".equalsIgnoreCase(data.getHost()) || "search".equalsIgnoreCase(data.getHost()));

        if (!isMediaSearch && !isDeepLink) return null;

        String q = "";
        String focus = "";
        String artist = "";
        String album = "";
        String title = "";
        boolean autoplay = true;
        boolean searchOnly = false;

        if (isDeepLink) {
            String host = data.getHost() != null ? data.getHost().toLowerCase() : "";
            searchOnly = "search".equals(host);
            autoplay = !searchOnly && !"false".equalsIgnoreCase(data.getQueryParameter("autoplay"));
            q = safeTrim(firstNonEmpty(
                    data.getQueryParameter("q"),
                    data.getQueryParameter("query"),
                    data.getQueryParameter("name")
            ));
            if (q.isEmpty()) {
                String path = data.getPath();
                if (path != null && path.length() > 1) {
                    q = safeTrim(Uri.decode(path.substring(1).replace('+', ' ')));
                }
            }
            focus = safeTrim(data.getQueryParameter("focus"));
            artist = safeTrim(data.getQueryParameter("artist"));
            album = safeTrim(data.getQueryParameter("album"));
            title = safeTrim(data.getQueryParameter("title"));
            if (q.isEmpty()) q = joinNonEmpty(title, artist, album);
        } else {
            Bundle extras = intent.getExtras();
            if (extras != null) {
                focus = safeTrim(extras.getString(MediaStore.EXTRA_MEDIA_FOCUS));
                artist = safeTrim(extras.getString(MediaStore.EXTRA_MEDIA_ARTIST));
                album = safeTrim(extras.getString(MediaStore.EXTRA_MEDIA_ALBUM));
                title = safeTrim(extras.getString(MediaStore.EXTRA_MEDIA_TITLE));
                q = safeTrim(firstNonEmpty(
                        extras.getString(SearchManager.QUERY),
                        extras.getString("query"),
                        extras.getString(Intent.EXTRA_TEXT),
                        extras.getString("media.name")
                ));
            }
            if (q.isEmpty()) q = joinNonEmpty(title, artist, album);
        }

        // Prevent re-dispatch on configuration change or Activity resume.
        intent.setAction(Intent.ACTION_MAIN);
        intent.setData(null);
        intent.removeExtra(SearchManager.QUERY);
        intent.removeExtra("query");
        intent.removeExtra(Intent.EXTRA_TEXT);
        intent.removeExtra("media.name");
        intent.removeExtra(MediaStore.EXTRA_MEDIA_FOCUS);
        intent.removeExtra(MediaStore.EXTRA_MEDIA_ARTIST);
        intent.removeExtra(MediaStore.EXTRA_MEDIA_ALBUM);
        intent.removeExtra(MediaStore.EXTRA_MEDIA_TITLE);

        JSObject obj = new JSObject();
        obj.put("action", searchOnly ? "searchOnly" : (autoplay ? "playFromSearch" : "prepareFromSearch"));
        obj.put("query", q);
        obj.put("focus", focus);
        obj.put("artist", artist);
        obj.put("album", album);
        obj.put("title", title);
        obj.put("autoplay", autoplay);
        obj.put("openFullscreen", autoplay);
        obj.put("actionSeq", nextSeq());
        return obj;
    }

    static String toJsonLiteral(JSObject obj) {
        if (obj == null) return "null";
        try {
            return new JSONObject(obj.toString()).toString();
        } catch (JSONException e) {
            return obj.toString();
        }
    }

    static void launchForegroundSearch(Context context, String query, Bundle extras, boolean autoplay) {
        if (context == null) return;
        Intent intent = new Intent(context, MainActivity.class);
        intent.setAction(MediaStore.INTENT_ACTION_MEDIA_PLAY_FROM_SEARCH);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (query != null) intent.putExtra(SearchManager.QUERY, query);
        if (extras != null) intent.putExtras(extras);
        intent.putExtra("autoplay", autoplay);
        try {
            context.startActivity(intent);
        } catch (Exception ignored) {}
    }

    private static String safeTrim(String s) {
        return s == null ? "" : s.trim();
    }

    private static String firstNonEmpty(String... values) {
        for (String v : values) {
            if (v != null && !v.trim().isEmpty()) return v;
        }
        return "";
    }

    private static String joinNonEmpty(String... values) {
        StringBuilder sb = new StringBuilder();
        for (String v : values) {
            String t = safeTrim(v);
            if (!t.isEmpty()) {
                if (sb.length() > 0) sb.append(' ');
                sb.append(t);
            }
        }
        return sb.toString();
    }
}
