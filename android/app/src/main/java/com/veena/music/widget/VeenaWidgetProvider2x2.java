package com.veena.music.widget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.util.Log;

public class VeenaWidgetProvider2x2 extends AppWidgetProvider {

    private static final String TAG = "VeenaWidget2x2";

    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        Log.d(TAG, "onUpdate called for " + appWidgetIds.length + " 2x2 widgets");
        for (int appWidgetId : appWidgetIds) {
            VeenaWidgetProvider.updateWidget(context, appWidgetManager, appWidgetId, false);
        }
    }

    @Override
    public void onEnabled(Context context) {
        super.onEnabled(context);
        Log.d(TAG, "Veena 2x2 Widget enabled");
        VeenaWidgetProvider.updateAllWidgets(context);
    }
}
