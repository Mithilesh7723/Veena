package com.veena.music.widget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.util.Log;

public class VeenaWidgetProvider4x2 extends AppWidgetProvider {

    private static final String TAG = "VeenaWidget4x2";

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        Log.d(TAG, "onUpdate called for " + appWidgetIds.length + " 4x2 widgets");
        for (int appWidgetId : appWidgetIds) {
            VeenaWidgetProvider.updateWidget(context, appWidgetManager, appWidgetId, true);
        }
    }

    @Override
    public void onEnabled(Context context) {
        super.onEnabled(context);
        Log.d(TAG, "Veena 4x2 Widget enabled");
        VeenaWidgetProvider.updateAllWidgets(context);
    }
}
