package com.veena.music.widget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.util.Log;

public class VeenaWidgetProvider4x2 extends AppWidgetProvider {

    private static final String TAG = "VeenaWidget4x2";

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        if (context == null || appWidgetManager == null || appWidgetIds == null || appWidgetIds.length == 0) {
            return;
        }
        Log.d(TAG, "onUpdate called for " + appWidgetIds.length + " 4x2 widgets");
        final PendingResult pr = goAsync();
        final Context appCtx = context.getApplicationContext();
        final int[] ids = appWidgetIds.clone();
        VeenaWidgetProvider.runAsync(() -> {
            try {
                for (int appWidgetId : ids) {
                    VeenaWidgetProvider.updateWidget(appCtx, appWidgetManager, appWidgetId, true);
                }
            } finally {
                pr.finish();
            }
        });
    }

    @Override
    public void onEnabled(Context context) {
        super.onEnabled(context);
        Log.d(TAG, "Veena 4x2 Widget enabled");
    }

    @Override
    public void onDisabled(Context context) {
        super.onDisabled(context);
        Log.d(TAG, "Veena 4x2 Widget disabled");
        VeenaWidgetProvider.onWidgetTypeDisabled(context, true);
    }
}
