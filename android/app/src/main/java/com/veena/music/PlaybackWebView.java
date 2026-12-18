package com.veena.music;

import android.content.Context;
import android.util.AttributeSet;
import com.getcapacitor.CapacitorWebView;

/** Let Chromium restart its audio sink for an explicit media-session command.
 * The Activity stays stopped. Restore normal background throttling after startup. */
public final class PlaybackWebView extends CapacitorWebView {
    public PlaybackWebView(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    private final Runnable restoreVisibility = () -> {
        if (isAttachedToWindow()) super.onWindowVisibilityChanged(getWindowVisibility());
    };

    void wakeForPlayback() {
        if (!isAttachedToWindow() || getWindowVisibility() == VISIBLE) return;
        removeCallbacks(restoreVisibility);
        super.onWindowVisibilityChanged(VISIBLE);
        postDelayed(restoreVisibility, 3000);
    }

    @Override protected void onDetachedFromWindow() {
        removeCallbacks(restoreVisibility);
        super.onDetachedFromWindow();
    }
}
