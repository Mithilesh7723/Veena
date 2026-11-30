package com.veena.music.widget;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.util.Log;

import com.veena.music.MediaNotificationPlugin;

public class WidgetActionReceiver extends BroadcastReceiver {

    private static final String TAG = "VeenaWidgetAction";

    public static final String ACTION_PLAY_PAUSE = "com.veena.music.widget.ACTION_PLAY_PAUSE";
    public static final String ACTION_NEXT = "com.veena.music.widget.ACTION_NEXT";
    public static final String ACTION_PREV = "com.veena.music.widget.ACTION_PREV";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        Log.d(TAG, "WidgetActionReceiver received action: " + action);

        if (ACTION_PLAY_PAUSE.equals(action)) {
            // Read current playing state and toggle optimistically
            SharedPreferences prefs = context.getSharedPreferences(VeenaWidgetProvider.PREFS_NAME, Context.MODE_PRIVATE);
            boolean currentlyPlaying = prefs.getBoolean(VeenaWidgetProvider.PREF_IS_PLAYING, false);
            boolean newPlayingState = !currentlyPlaying;

            // 0ms optimistic UI update on homescreen
            long pos = prefs.getLong(VeenaWidgetProvider.PREF_POSITION_MS, 0);
            long dur = prefs.getLong(VeenaWidgetProvider.PREF_DURATION_MS, 0);
            VeenaWidgetProvider.notifyPlaybackUpdate(context, null, null, null, null, newPlayingState, pos, dur);

            String mediaAction = newPlayingState ? "play" : "pause";
            String broadcastAction = newPlayingState ? MediaNotificationPlugin.ACTION_PLAY : MediaNotificationPlugin.ACTION_PAUSE;

            MediaNotificationPlugin.dispatchMediaAction(mediaAction);
            context.sendBroadcast(new Intent(broadcastAction).setPackage(context.getPackageName()));

        } else if (ACTION_NEXT.equals(action)) {
            MediaNotificationPlugin.dispatchMediaAction("next");
            context.sendBroadcast(new Intent(MediaNotificationPlugin.ACTION_NEXT).setPackage(context.getPackageName()));

        } else if (ACTION_PREV.equals(action)) {
            MediaNotificationPlugin.dispatchMediaAction("prev");
            context.sendBroadcast(new Intent(MediaNotificationPlugin.ACTION_PREV).setPackage(context.getPackageName()));
        }
    }
}
