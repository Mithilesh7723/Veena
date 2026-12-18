package com.veena.music;

import android.Manifest;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(name = "SongRecognition", permissions = {
    @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO })
})
public class SongRecognitionPlugin extends Plugin {
    @PluginMethod
    public void requestMicrophone(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            resolveMicrophone(call);
        } else {
            requestPermissionForAlias("microphone", call, "resolveMicrophone");
        }
    }

    @PermissionCallback
    private void resolveMicrophone(PluginCall call) {
        JSObject response = new JSObject();
        response.put("granted", getPermissionState("microphone") == PermissionState.GRANTED);
        call.resolve(response);
    }
}
