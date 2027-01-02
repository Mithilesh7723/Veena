package com.veena.music;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(MediaNotificationPlugin.class);
        registerPlugin(NativeDeckPlugin.class);
        registerPlugin(LauncherShortcutsPlugin.class);
        registerPlugin(SongRecognitionPlugin.class);
        registerPlugin(VoiceSearchPlugin.class);
        registerPlugin(FlarePlugin.class);
        registerPlugin(HandsFreePlugin.class);
        registerPlugin(OfflineFilesPlugin.class);
        super.onCreate(savedInstanceState);

        // Immersive fullscreen: hide status/notification bar in landscape & portrait
        try {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                android.view.WindowInsetsController c = getWindow().getInsetsController();
                if (c != null) {
                    c.hide(android.view.WindowInsets.Type.statusBars() | android.view.WindowInsets.Type.navigationBars());
                    c.setSystemBarsBehavior(android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                }
            } else {
                getWindow().getDecorView().setSystemUiVisibility(
                        android.view.View.SYSTEM_UI_FLAG_FULLSCREEN
                        | android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | android.view.View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | android.view.View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
            }
            getWindow().setFlags(android.view.WindowManager.LayoutParams.FLAG_FULLSCREEN,
                    android.view.WindowManager.LayoutParams.FLAG_FULLSCREEN);
        } catch (Exception ignored) {}

        // Request highest refresh rate (120Hz/144Hz) for ultra smooth 120 FPS
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.M) {
            try {
                android.view.Window window = getWindow();
                android.view.WindowManager.LayoutParams params = window.getAttributes();
                android.view.Display display = null;
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                    display = getDisplay();
                } else {
                    display = getWindowManager().getDefaultDisplay();
                }
                if (display != null) {
                    android.view.Display.Mode[] modes = display.getSupportedModes();
                    android.view.Display.Mode maxMode = null;
                    float maxRate = 60.0f;
                    for (android.view.Display.Mode mode : modes) {
                        if (mode.getRefreshRate() > maxRate) {
                            maxRate = mode.getRefreshRate();
                            maxMode = mode;
                        }
                    }
                    if (maxMode != null) {
                        params.preferredDisplayModeId = maxMode.getModeId();
                    }
                    if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) {
                        params.layoutInDisplayCutoutMode = android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                    }
                    window.setAttributes(params);
                }
            } catch (Exception ignored) {
            }
        }

        // Configure WebView for maximum 120 FPS performance and media permissions
        if (getBridge() != null && getBridge().getWebView() != null) {
            // Note: Do NOT call setLayerType(LAYER_TYPE_HARDWARE) on WebView -
            // AndroidManifest hardwareAccelerated="true" already engages Chromium's
            // Direct Compositor. An offscreen View layer forces full-screen bitmap copying,
            // which degrades 120 FPS performance to 30-40 FPS.
            getBridge().getWebView().setLayerType(android.view.View.LAYER_TYPE_NONE, null);
            getBridge().getWebView().setBackgroundColor(android.graphics.Color.BLACK);
            getBridge().getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
            // Keep the attached player ready to paint when returning from the lock screen.
            getBridge().getWebView().getSettings().setOffscreenPreRaster(true);
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                try {
                    getBridge().getWebView().setRendererPriorityPolicy(android.webkit.WebView.RENDERER_PRIORITY_IMPORTANT, false);
                } catch (Exception ignored) {}
            }
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.LOLLIPOP) {
                getBridge().getWebView().getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            }
            getBridge().getWebView().setWebChromeClient(new com.getcapacitor.BridgeWebChromeClient(getBridge()) {
                @Override
                public boolean onConsoleMessage(android.webkit.ConsoleMessage cm) {
                    if (cm != null && cm.message() != null && cm.message().contains("[VEENA")) {
                        android.util.Log.i("VEENA_JS", cm.message());
                    }
                    return super.onConsoleMessage(cm);
                }

                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    if (request == null) return;
                    runOnUiThread(() -> {
                        if (isFinishing() || isDestroyed()) return;
                        try {
                            String[] requested = request.getResources();
                            if (requested == null || requested.length == 0) {
                                request.deny();
                                return;
                            }
                            java.util.List<String> grantedResources = new java.util.ArrayList<>();
                            for (String res : requested) {
                                if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) {
                                    if (androidx.core.content.ContextCompat.checkSelfPermission(
                                            MainActivity.this,
                                            android.Manifest.permission.CAMERA) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                                        grantedResources.add(res);
                                    }
                                } else if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                                    android.net.Uri origin = request.getOrigin();
                                    android.net.Uri app = android.net.Uri.parse(getBridge().getAppUrl());
                                    if (origin != null && java.util.Objects.equals(origin.getScheme(), app.getScheme())
                                            && java.util.Objects.equals(origin.getEncodedAuthority(), app.getEncodedAuthority())
                                            && ContextCompat.checkSelfPermission(MainActivity.this,
                                                Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                                        grantedResources.add(res);
                                    }
                                } else {
                                    grantedResources.add(res);
                                }
                            }
                            if (!grantedResources.isEmpty()) {
                                request.grant(grantedResources.toArray(new String[0]));
                            } else {
                                request.deny();
                            }
                        } catch (Exception ignored) {
                            try { request.deny(); } catch (Exception ignored2) {}
                        }
                    });
                }
            });
        }

        checkFullscreenIntent(getIntent());
        checkVoiceSearchIntent(getIntent());
        dispatchLauncherShortcut(getIntent());
    }

    @Override
    protected void load() {
        if (getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK)
                || (getIntent() != null && getIntent().hasCategory(Intent.CATEGORY_LEANBACK_LAUNCHER))) {
            android.webkit.WebView webView = findViewById(com.getcapacitor.android.R.id.webview);
            if (webView != null) {
                android.webkit.WebSettings settings = webView.getSettings();
                settings.setUserAgentString(settings.getUserAgentString() + " VeenaAndroidTV");
            }
        }
        super.load();
    }

    @Override
    protected void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        checkFullscreenIntent(intent);
        checkVoiceSearchIntent(intent);
        dispatchLauncherShortcut(intent);
    }

    @Override
    public void onPause() {
        super.onPause();
        // Keep Chromium WebView timers active in background while a media session is active
        // so Play/Pause from Control Panel or lock screen executes immediately without waiting for Activity resume.
        if ((MediaNotificationPlugin.isPlaybackOrLoadingActive() || MediaNotificationPlugin.hasActiveSession())
                && getBridge() != null && getBridge().getWebView() != null) {
            try {
                getBridge().getWebView().resumeTimers();
            } catch (Exception ignored) {}
        }
    }

    @Override
    public void onStop() {
        super.onStop();
        if ((MediaNotificationPlugin.isPlaybackOrLoadingActive() || MediaNotificationPlugin.hasActiveSession())
                && getBridge() != null && getBridge().getWebView() != null) {
            try {
                getBridge().getWebView().resumeTimers();
            } catch (Exception ignored) {}
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        if (getBridge() != null && getBridge().getWebView() != null) {
            try {
                getBridge().getWebView().resumeTimers();
            } catch (Exception ignored) {}
        }
        checkFullscreenIntent(getIntent());
        checkVoiceSearchIntent(getIntent());
    }

    private void checkVoiceSearchIntent(android.content.Intent intent) {
        if (intent == null) return;
        if (intent.getBooleanExtra("veena_from_session_search", false)) {
            intent.removeExtra("veena_from_session_search");
            return;
        }
        com.getcapacitor.JSObject payload = VoicePlayIntent.consumeActivityIntent(intent);
        if (payload == null) return;
        MediaNotificationPlugin.queuePendingVoicePlay(payload);
        if (getBridge() != null && getBridge().getWebView() != null) {
            final String json = VoicePlayIntent.toJsonLiteral(payload);
            final String js = "window.__veenaPendingVoicePlay=" + json
                    + ";window.dispatchEvent(new CustomEvent('veena:media_action',{detail:" + json + "}));";
            getBridge().getWebView().post(() -> {
                try { getBridge().getWebView().evaluateJavascript(js, null); } catch (Exception ignored) {}
            });
            getBridge().getWebView().postDelayed(() -> {
                try { getBridge().getWebView().evaluateJavascript(js, null); } catch (Exception ignored) {}
            }, 600);
        }
    }

    private void dispatchLauncherShortcut(Intent intent) {
        if (intent == null || intent.getAction() == null || getBridge() == null) return;
        String shortcut;
        switch (intent.getAction()) {
            case "com.veena.music.shortcut.NEEDLE": shortcut = "needle"; break;
            case "com.veena.music.shortcut.PLAYLISTS": shortcut = "playlists"; break;
            case "com.veena.music.shortcut.SEARCH": shortcut = "search"; break;
            case "com.veena.music.shortcut.DOCK": shortcut = "dock"; break;
            default: return;
        }
        intent.setAction(Intent.ACTION_MAIN);
        LauncherShortcutsPlugin plugin =
                (LauncherShortcutsPlugin) getBridge().getPlugin("LauncherShortcuts").getInstance();
        if (plugin != null) plugin.dispatch(shortcut);
    }

    private void checkFullscreenIntent(android.content.Intent intent) {
        if (intent == null) return;
        boolean openFs = intent.getBooleanExtra("open_fullscreen", false);
        String widgetAct = intent.getStringExtra("widget_action");
        if (!openFs && (widgetAct == null || widgetAct.isEmpty())) return;

        if (openFs) intent.removeExtra("open_fullscreen");
        if (widgetAct != null) intent.removeExtra("widget_action");

        if (getBridge() != null && getBridge().getWebView() != null) {
            final String token = String.valueOf(System.nanoTime());
            final String js;
            if (openFs) {
                js = "if(window.__veenaLastIntentToken!=='" + token + "'){window.__veenaLastIntentToken='" + token + "';window.__veenaPendingFullscreen=true;window.dispatchEvent(new CustomEvent('veena:open_fullscreen'));}";
            } else {
                String quoted = org.json.JSONObject.quote(widgetAct);
                js = "if(window.__veenaLastIntentToken!=='" + token + "'){window.__veenaLastIntentToken='" + token + "';window.__veenaPendingWidgetAction=" + quoted + ";window.dispatchEvent(new CustomEvent('veena:widget_action',{detail:" + quoted + "}));}";
            }
            getBridge().getWebView().post(() -> {
                try { getBridge().getWebView().evaluateJavascript(js, null); } catch (Exception ignored) {}
            });
            getBridge().getWebView().postDelayed(() -> {
                try { getBridge().getWebView().evaluateJavascript(js, null); } catch (Exception ignored) {}
            }, 600);
        }
    }
}
