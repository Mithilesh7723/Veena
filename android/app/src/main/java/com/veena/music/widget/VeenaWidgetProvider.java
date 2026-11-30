package com.veena.music.widget;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.RadialGradient;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;
import android.widget.RemoteViews;

import com.veena.music.MainActivity;
import com.veena.music.R;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class VeenaWidgetProvider {

    private static final String TAG = "VeenaWidget";
    public static final String PREFS_NAME = "VeenaWidgetPrefs";

    public static final String PREF_TITLE = "title";
    public static final String PREF_ARTIST = "artist";
    public static final String PREF_ALBUM = "album";
    public static final String PREF_ARTWORK_URL = "artwork_url";
    public static final String PREF_IS_PLAYING = "is_playing";
    public static final String PREF_POSITION_MS = "position_ms";
    public static final String PREF_DURATION_MS = "duration_ms";

    private static final ExecutorService executor = Executors.newSingleThreadExecutor();
    private static Bitmap sCachedArtwork = null;
    private static String sCachedArtworkUrl = null;
    private static Bitmap sCachedAmbientGlow = null;

    private static final Handler sTickerHandler = new Handler(Looper.getMainLooper());
    private static Runnable sTickerRunnable = null;
    private static volatile boolean sIsPlaying = false;
    private static volatile long sLastPositionMs = 0;
    private static volatile long sPlayStartTime = 0;

    /**
     * Notify all widgets that playback metadata or state has changed.
     */
    public static void notifyPlaybackUpdate(
            Context context,
            String title,
            String artist,
            String album,
            String artworkUrl,
            boolean isPlaying,
            long positionMs,
            long durationMs
    ) {
        if (context == null) return;
        Context appContext = context.getApplicationContext();

        // Save state to SharedPreferences
        SharedPreferences prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        SharedPreferences.Editor editor = prefs.edit();
        if (title != null) editor.putString(PREF_TITLE, title);
        if (artist != null) editor.putString(PREF_ARTIST, artist);
        if (album != null) editor.putString(PREF_ALBUM, album);
        if (artworkUrl != null) editor.putString(PREF_ARTWORK_URL, artworkUrl);
        editor.putBoolean(PREF_IS_PLAYING, isPlaying);
        editor.putLong(PREF_POSITION_MS, positionMs);
        if (durationMs > 0) {
            editor.putLong(PREF_DURATION_MS, durationMs);
        }
        editor.apply();

        if (isPlaying) {
            sIsPlaying = true;
            sLastPositionMs = positionMs;
            sPlayStartTime = SystemClock.elapsedRealtime();
            startTicker(appContext);
        } else {
            sIsPlaying = false;
            stopTicker();
        }

        executor.execute(() -> {
            try {
                // If artworkUrl is provided and differs or cache is empty, download and synthesize composites
                if (artworkUrl != null && !artworkUrl.isEmpty()) {
                    if (!artworkUrl.equals(sCachedArtworkUrl) || sCachedArtwork == null) {
                        Bitmap downloaded = downloadBitmap(artworkUrl);
                        if (downloaded != null) {
                            sCachedArtwork = downloaded;
                            sCachedArtworkUrl = artworkUrl;
                            saveBitmapToDisk(appContext, "album_art.png", sCachedArtwork);
                            sCachedAmbientGlow = createAmbientGlow(sCachedArtwork, 200, 200);
                            saveBitmapToDisk(appContext, "ambient_glow.png", sCachedAmbientGlow);
                        }
                    }
                }

                updateAllWidgets(appContext);
            } catch (Exception e) {
                Log.e(TAG, "Error in notifyPlaybackUpdate: " + e.getMessage(), e);
            }
        });
    }

    /**
     * Ticker loop intentionally disabled per user UX requirement to conserve battery
     * and eliminate any homescreen launcher frame drops. Widgets update dynamically
     * on track changes and transport actions.
     */
    public static void startTicker(Context context) {
        sIsPlaying = true;
    }

    /**
     * Stops the ticker when paused or stopped.
     */
    public static void stopTicker() {
        sIsPlaying = false;
        sTickerHandler.post(() -> {
            if (sTickerRunnable != null) {
                sTickerHandler.removeCallbacks(sTickerRunnable);
                sTickerRunnable = null;
            }
        });
    }

    /**
     * Refresh all active widgets (both 4x2 and 2x2).
     */
    public static void updateAllWidgets(Context context) {
        if (context == null) return;
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);

        // Update 4x2 widgets
        ComponentName comp4x2 = new ComponentName(context, VeenaWidgetProvider4x2.class);
        int[] ids4x2 = mgr.getAppWidgetIds(comp4x2);
        if (ids4x2 != null) {
            for (int id : ids4x2) {
                updateWidget(context, mgr, id, true);
            }
        }

        // Update 2x2 widgets
        ComponentName comp2x2 = new ComponentName(context, VeenaWidgetProvider2x2.class);
        int[] ids2x2 = mgr.getAppWidgetIds(comp2x2);
        if (ids2x2 != null) {
            for (int id : ids2x2) {
                updateWidget(context, mgr, id, false);
            }
        }
    }

    /**
     * Renders a single widget instance with RemoteViews.
     */
    public static void updateWidget(Context context, AppWidgetManager appWidgetManager, int appWidgetId, boolean is4x2) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String title = prefs.getString(PREF_TITLE, "Veena Horizon");
            String artist = prefs.getString(PREF_ARTIST, "Lossless Master");
            boolean isPlaying = prefs.getBoolean(PREF_IS_PLAYING, false);
            long positionMs = prefs.getLong(PREF_POSITION_MS, 0);
            long durationMs = prefs.getLong(PREF_DURATION_MS, 0);

            int layoutId = is4x2 ? R.layout.widget_veena_4x2 : R.layout.widget_veena_2x2;
            RemoteViews views = new RemoteViews(context.getPackageName(), layoutId);

            // 1. Text & Titles
            views.setTextViewText(R.id.widget_track_title, title);
            views.setTextViewText(R.id.widget_track_artist, artist);
            if (is4x2) {
                views.setTextViewText(R.id.widget_time_current, formatTime(positionMs));
                views.setTextViewText(R.id.widget_time_duration, formatTime(durationMs));

                int progress = 0;
                if (durationMs > 0) {
                    progress = (int) Math.min(1000, Math.max(0, (positionMs * 1000) / durationMs));
                }
                views.setProgressBar(R.id.widget_progress, 1000, progress, false);
            }

            // 2. Play/Pause Button State
            int playIconRes = isPlaying ? R.drawable.ic_widget_pause : R.drawable.ic_widget_play;
            views.setImageViewResource(R.id.widget_btn_play_pause, playIconRes);

            // 3. Vinyl Composite Bitmap (Sleeve & Emerging Vinyl rendered crisp and stationary)
            if (sCachedArtwork == null) {
                sCachedArtwork = loadBitmapFromDisk(context, "album_art.png");
            }

            float rotation = 0f;
            Bitmap vinylBmp;
            if (is4x2) {
                vinylBmp = createVinylComposite(context, sCachedArtwork, 380, 260, rotation);
            } else {
                vinylBmp = createVinylComposite(context, sCachedArtwork, 300, 200, rotation);
            }

            if (vinylBmp != null) {
                views.setImageViewBitmap(R.id.widget_vinyl_composite, vinylBmp);
            }

            // 4. Ambient Glow Bitmap
            if (sCachedAmbientGlow == null) {
                sCachedAmbientGlow = loadBitmapFromDisk(context, "ambient_glow.png");
                if (sCachedAmbientGlow == null) {
                    sCachedAmbientGlow = createAmbientGlow(sCachedArtwork, 200, 200);
                }
            }
            if (sCachedAmbientGlow != null) {
                views.setImageViewBitmap(R.id.widget_ambient_glow, sCachedAmbientGlow);
            }

            // 5. Interactive Pending Intents
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }

            // Play/Pause Action
            Intent playPauseIntent = new Intent(context, WidgetActionReceiver.class);
            playPauseIntent.setAction(WidgetActionReceiver.ACTION_PLAY_PAUSE);
            PendingIntent playPausePending = PendingIntent.getBroadcast(
                    context, appWidgetId * 10 + 1, playPauseIntent, flags
            );
            views.setOnClickPendingIntent(R.id.widget_btn_play_pause, playPausePending);

            // Next Action
            Intent nextIntent = new Intent(context, WidgetActionReceiver.class);
            nextIntent.setAction(WidgetActionReceiver.ACTION_NEXT);
            PendingIntent nextPending = PendingIntent.getBroadcast(
                    context, appWidgetId * 10 + 2, nextIntent, flags
            );
            views.setOnClickPendingIntent(R.id.widget_btn_next, nextPending);

            // Previous Action
            Intent prevIntent = new Intent(context, WidgetActionReceiver.class);
            prevIntent.setAction(WidgetActionReceiver.ACTION_PREV);
            PendingIntent prevPending = PendingIntent.getBroadcast(
                    context, appWidgetId * 10 + 3, prevIntent, flags
            );
            views.setOnClickPendingIntent(R.id.widget_btn_prev, prevPending);

            // Deep Link into FullscreenPlayer on Widget body click
            Intent openIntent = new Intent(context, MainActivity.class);
            openIntent.setAction("com.veena.music.ACTION_OPEN_FULLSCREEN");
            openIntent.putExtra("open_fullscreen", true);
            openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent openPending = PendingIntent.getActivity(
                    context, appWidgetId * 10 + 4, openIntent, flags
            );
            views.setOnClickPendingIntent(R.id.widget_root, openPending);
            views.setOnClickPendingIntent(R.id.widget_vinyl_composite, openPending);
            views.setOnClickPendingIntent(R.id.widget_track_title, openPending);

            appWidgetManager.updateAppWidget(appWidgetId, views);
        } catch (Exception e) {
            Log.e(TAG, "Failed to update widget id " + appWidgetId + ": " + e.getMessage(), e);
        }
    }

    /**
     * Backward-compatible overload.
     */
    public static Bitmap createVinylComposite(Context context, Bitmap albumArt, int size) {
        return createVinylComposite(context, albumArt, (int) (size * 1.25f), size);
    }

    public static Bitmap createVinylComposite(Context context, Bitmap albumArt, int width, int height) {
        return createVinylComposite(context, albumArt, width, height, 0f);
    }

    /**
     * Synthesizes an Apple-level physical Sleeve & Emerging Vinyl composite:
     * - Left side: Square album art sleeve jacket with rounded corners and laminated gloss sheen (stationary).
     * - Right side: Grooved circular vinyl record smoothly sliding out from within the sleeve opening, rotating in real time.
     */
    public static Bitmap createVinylComposite(Context context, Bitmap albumArt, int width, int height, float rotationDegrees) {
        Bitmap output = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(output);

        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG | Paint.FILTER_BITMAP_FLAG);

        // Geometry:
        // Square Sleeve jacket on the left side
        float sleevePadding = height * 0.05f;
        float sleeveSize = height - (sleevePadding * 2);
        float sleeveLeft = sleevePadding;
        float sleeveTop = sleevePadding;
        float sleeveRight = sleeveLeft + sleeveSize;
        float sleeveBottom = sleeveTop + sleeveSize;
        RectF sleeveRect = new RectF(sleeveLeft, sleeveTop, sleeveRight, sleeveBottom);
        float sleeveRadius = 14f;

        // Emerging Vinyl Disc on the right side
        float discRadius = (sleeveSize * 0.94f) / 2f;
        float discCy = height / 2f;
        // The disc emerges to the right; right edge is near width - sleevePadding
        float discCx = (width - sleevePadding) - discRadius;

        // 1. Draw Emerging Vinyl Disc (behind sleeve, rotating around its center)
        canvas.save();
        canvas.rotate(rotationDegrees, discCx, discCy);

        paint.setStyle(Paint.Style.FILL);
        paint.setColor(Color.parseColor("#0A0A0E"));
        canvas.drawCircle(discCx, discCy, discRadius, paint);

        // Rich outer edge chamfer
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(1.6f);
        paint.setColor(Color.parseColor("#444455"));
        canvas.drawCircle(discCx, discCy, discRadius - 0.8f, paint);

        // High-contrast silver specular edge ring
        paint.setColor(Color.parseColor("#80FFFFFF"));
        paint.setStrokeWidth(1.0f);
        canvas.drawCircle(discCx, discCy, discRadius - 2.2f, paint);

        // Subtle gold lead-in rim groove
        paint.setColor(Color.parseColor("#66D4AF37"));
        paint.setStrokeWidth(0.8f);
        canvas.drawCircle(discCx, discCy, discRadius - 4.5f, paint);

        // Physical micro-grooves (14 concentric rings with alternating high-contrast grooves)
        float labelRadius = discRadius * 0.38f;
        float grooveZoneWidth = (discRadius - 6.0f) - (labelRadius + 6.0f);
        int numGrooves = 14;
        float step = grooveZoneWidth / numGrooves;
        for (int i = 0; i < numGrooves; i++) {
            float r = (labelRadius + 6.0f) + (i * step);
            paint.setStyle(Paint.Style.STROKE);
            if (i == 4 || i == 9) {
                // Track division silence bands (rich dark trough)
                paint.setColor(Color.parseColor("#060608"));
                paint.setStrokeWidth(1.8f);
            } else if (i % 2 == 0) {
                // High-reflection groove crest
                paint.setColor(Color.parseColor("#383848"));
                paint.setStrokeWidth(1.0f);
            } else {
                // Dark groove trough
                paint.setColor(Color.parseColor("#0C0C12"));
                paint.setStrokeWidth(0.8f);
            }
            canvas.drawCircle(discCx, discCy, r, paint);
        }

        // Specular sheen across the disc (anisotropic radial glow)
        Paint sheenPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        sheenPaint.setStyle(Paint.Style.FILL);
        sheenPaint.setShader(new RadialGradient(
                discCx, discCy, discRadius,
                new int[]{Color.parseColor("#00FFFFFF"), Color.parseColor("#26FFFFFF"), Color.parseColor("#08FFFFFF"), Color.TRANSPARENT},
                new float[]{0.35f, 0.68f, 0.88f, 1.0f},
                Shader.TileMode.CLAMP
        ));
        canvas.drawCircle(discCx, discCy, discRadius, sheenPaint);

        // Inner run-out groove
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(3.2f);
        paint.setColor(Color.parseColor("#07070A"));
        canvas.drawCircle(discCx, discCy, labelRadius + 3.0f, paint);
        paint.setStrokeWidth(0.7f);
        paint.setColor(Color.parseColor("#40FFFFFF"));
        canvas.drawCircle(discCx, discCy, labelRadius + 4.5f, paint);

        // Center vinyl label
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(Color.parseColor("#141318"));
        canvas.drawCircle(discCx, discCy, labelRadius, paint);

        // Center label artwork or Veena logo
        if (albumArt != null) {
            Bitmap circularLabel = getCircularBitmap(albumArt, (int) (labelRadius * 2));
            if (circularLabel != null) {
                canvas.drawBitmap(circularLabel, discCx - labelRadius, discCy - labelRadius, null);
            }
        } else {
            try {
                Bitmap logoBmp = BitmapFactory.decodeResource(context.getResources(), R.drawable.veena_gold_logo);
                if (logoBmp != null) {
                    float logoW = labelRadius * 1.2f;
                    float logoH = logoW * ((float) logoBmp.getHeight() / (float) logoBmp.getWidth());
                    RectF dest = new RectF(discCx - (logoW / 2), discCy - (logoH / 2), discCx + (logoW / 2), discCy + (logoH / 2));
                    canvas.drawBitmap(logoBmp, null, dest, paint);
                }
            } catch (Exception ignored) {
                paint.setColor(Color.parseColor("#D4AF37"));
                paint.setTextSize(labelRadius * 0.45f);
                paint.setTextAlign(Paint.Align.CENTER);
                canvas.drawText("VEENA", discCx, discCy + (labelRadius * 0.15f), paint);
            }
        }

        // Center label gold rim
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(1.8f);
        paint.setColor(Color.parseColor("#D4AF37"));
        canvas.drawCircle(discCx, discCy, labelRadius, paint);

        // Fine gold inner accent ring
        paint.setStrokeWidth(0.8f);
        paint.setColor(Color.parseColor("#80C8A856"));
        canvas.drawCircle(discCx, discCy, labelRadius - 2.5f, paint);

        // Center spindle hole
        float spindleRadius = labelRadius * 0.22f;
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(Color.parseColor("#060608"));
        canvas.drawCircle(discCx, discCy, spindleRadius, paint);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(1.4f);
        paint.setColor(Color.parseColor("#F0D070"));
        canvas.drawCircle(discCx, discCy, spindleRadius, paint);

        canvas.restore(); // Restore before drawing stationary sleeve shadow & jacket!

        // 2. Deep drop shadow of the sleeve cast onto the emerging vinyl disc
        Paint shadowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        shadowPaint.setShader(new LinearGradient(
                sleeveRight, 0, sleeveRight + 22f, 0,
                new int[]{Color.parseColor("#D9000000"), Color.parseColor("#66000000"), Color.TRANSPARENT},
                new float[]{0.0f, 0.45f, 1.0f},
                Shader.TileMode.CLAMP
        ));
        canvas.drawRect(sleeveRight, sleeveTop, sleeveRight + 22f, sleeveBottom, shadowPaint);

        // 3. Draw Sleeve Jacket (Left side)
        canvas.save();
        Path sleevePath = new Path();
        sleevePath.addRoundRect(sleeveRect, sleeveRadius, sleeveRadius, Path.Direction.CW);
        canvas.clipPath(sleevePath);

        if (albumArt != null) {
            Rect srcRect = new Rect(0, 0, albumArt.getWidth(), albumArt.getHeight());
            canvas.drawBitmap(albumArt, srcRect, sleeveRect, paint);
        } else {
            paint.setStyle(Paint.Style.FILL);
            paint.setColor(Color.parseColor("#15151B"));
            canvas.drawRect(sleeveRect, paint);

            try {
                Bitmap logoBmp = BitmapFactory.decodeResource(context.getResources(), R.drawable.veena_gold_logo);
                if (logoBmp != null) {
                    float logoW = sleeveSize * 0.55f;
                    float logoH = logoW * ((float) logoBmp.getHeight() / (float) logoBmp.getWidth());
                    RectF dest = new RectF(
                            sleeveRect.centerX() - (logoW / 2),
                            sleeveRect.centerY() - (logoH / 2),
                            sleeveRect.centerX() + (logoW / 2),
                            sleeveRect.centerY() + (logoH / 2)
                    );
                    canvas.drawBitmap(logoBmp, null, dest, paint);
                }
            } catch (Exception ignored) {
                paint.setColor(Color.parseColor("#D4AF37"));
                paint.setTextSize(sleeveSize * 0.18f);
                paint.setTextAlign(Paint.Align.CENTER);
                canvas.drawText("VEENA", sleeveRect.centerX(), sleeveRect.centerY() + 8f, paint);
            }
        }

        // Laminated glass sheen over the sleeve jacket
        Paint glossPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        glossPaint.setShader(new LinearGradient(
                sleeveLeft, sleeveTop, sleeveRight, sleeveBottom,
                new int[]{Color.parseColor("#2CFFFFFF"), Color.parseColor("#0AFFFFFF"), Color.TRANSPARENT},
                new float[]{0.0f, 0.35f, 0.8f},
                Shader.TileMode.CLAMP
        ));
        canvas.drawRect(sleeveRect, glossPaint);

        // Realistic shadow along sleeve opening edge (right edge) to show mouth pocket depth
        Paint openingPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        openingPaint.setShader(new LinearGradient(
                sleeveRight - 10f, 0, sleeveRight, 0,
                Color.TRANSPARENT, Color.parseColor("#66000000"),
                Shader.TileMode.CLAMP
        ));
        canvas.drawRect(sleeveRight - 10f, sleeveTop, sleeveRight, sleeveBottom, openingPaint);

        canvas.restore(); // restore clip

        // Subtle specular highlight stroke around sleeve jacket
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(1.2f);
        paint.setColor(Color.parseColor("#28FFFFFF"));
        canvas.drawRoundRect(sleeveRect, sleeveRadius, sleeveRadius, paint);

        return output;
    }

    /**
     * Samples album art color and creates an ethereal ambient blur glow.
     */
    public static Bitmap createAmbientGlow(Bitmap albumArt, int width, int height) {
        Bitmap output = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(output);

        int glowColor = Color.parseColor("#40C8A856"); // Default warm champagne gold glow
        if (albumArt != null) {
            try {
                // Sample pixel at center or average
                int pixel = albumArt.getPixel(albumArt.getWidth() / 2, albumArt.getHeight() / 2);
                int r = Color.red(pixel);
                int g = Color.green(pixel);
                int b = Color.blue(pixel);
                glowColor = Color.argb(60, r, g, b);
            } catch (Exception ignored) {}
        }

        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        RadialGradient gradient = new RadialGradient(
                width * 0.4f, height * 0.5f, width * 0.65f,
                glowColor,
                Color.TRANSPARENT,
                Shader.TileMode.CLAMP
        );
        paint.setShader(gradient);
        canvas.drawRect(0, 0, width, height, paint);
        return output;
    }

    /**
     * Clips a source bitmap into a high-res anti-aliased circle.
     */
    private static Bitmap getCircularBitmap(Bitmap bitmap, int diameter) {
        if (bitmap == null || diameter <= 0) return null;
        try {
            Bitmap scaled = Bitmap.createScaledBitmap(bitmap, diameter, diameter, true);
            Bitmap output = Bitmap.createBitmap(diameter, diameter, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(output);

            Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
            Rect rect = new Rect(0, 0, diameter, diameter);
            RectF rectF = new RectF(rect);

            canvas.drawOval(rectF, paint);
            paint.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.SRC_IN));
            canvas.drawBitmap(scaled, rect, rect, paint);
            return output;
        } catch (Exception e) {
            Log.e(TAG, "Error creating circular bitmap: " + e.getMessage());
            return null;
        }
    }

    private static Bitmap downloadBitmap(String urlStr) {
        try {
            URL url = new URL(urlStr);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setDoInput(true);
            conn.setConnectTimeout(3500);
            conn.setReadTimeout(3500);
            conn.connect();
            InputStream input = conn.getInputStream();
            return BitmapFactory.decodeStream(input);
        } catch (Exception e) {
            Log.w(TAG, "Failed to download artwork bitmap: " + e.getMessage());
            return null;
        }
    }

    public static String formatTime(long ms) {
        if (ms <= 0) return "0:00";
        long totalSec = ms / 1000;
        long minutes = totalSec / 60;
        long seconds = totalSec % 60;
        return String.format(Locale.US, "%d:%02d", minutes, seconds);
    }

    private static void saveBitmapToDisk(Context context, String filename, Bitmap bitmap) {
        if (bitmap == null || context == null) return;
        try {
            File file = new File(context.getFilesDir(), filename);
            FileOutputStream fos = new FileOutputStream(file);
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, fos);
            fos.flush();
            fos.close();
        } catch (Exception e) {
            Log.w(TAG, "Failed to save bitmap to disk: " + e.getMessage());
        }
    }

    private static Bitmap loadBitmapFromDisk(Context context, String filename) {
        if (context == null) return null;
        try {
            File file = new File(context.getFilesDir(), filename);
            if (file.exists() && file.length() > 0) {
                return BitmapFactory.decodeFile(file.getAbsolutePath());
            }
        } catch (Exception ignored) {}
        return null;
    }
}
