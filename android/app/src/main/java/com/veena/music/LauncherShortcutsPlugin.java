package com.veena.music;

import android.content.Context;
import android.view.inputmethod.InputMethodManager;
import android.webkit.WebView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "LauncherShortcuts")
public class LauncherShortcutsPlugin extends Plugin {
    void dispatch(String shortcut) {
        JSObject data = new JSObject();
        data.put("action", shortcut);
        getBridge().execute(() -> notifyListeners("shortcut", data, true));
    }

    @PluginMethod
    public void showSearchKeyboard(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            WebView webView = getBridge().getWebView();
            InputMethodManager keyboard =
                    (InputMethodManager) getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
            if (webView != null && keyboard != null) {
                webView.requestFocus();
                keyboard.showSoftInput(webView, InputMethodManager.SHOW_IMPLICIT);
            }
            call.resolve();
        });
    }
}
