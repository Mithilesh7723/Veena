package com.veena.music;

import android.content.Intent;
import android.media.AudioAttributes;
import android.media.SoundPool;
import java.util.HashMap;
import androidx.core.content.ContextCompat;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;

@CapacitorPlugin(name="HandsFree")
public class HandsFreePlugin extends Plugin {
    private static volatile WeakReference<HandsFreePlugin> ref = new WeakReference<>(null);
    private final HashMap<String,Integer> cues = new HashMap<>();
    private SoundPool sounds;
    @Override public void load() {
        ref = new WeakReference<>(this);
        sounds = new SoundPool.Builder().setMaxStreams(1).setAudioAttributes(
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()).build();
        cues.put("wake",sounds.load(getContext(), R.raw.veena_wake,1));
        cues.put("done",sounds.load(getContext(), R.raw.veena_done,1));
        cues.put("miss",sounds.load(getContext(), R.raw.veena_miss,1));
        cues.put("off",sounds.load(getContext(), R.raw.veena_off,1));
        cues.put("ready",sounds.load(getContext(), R.raw.veena_ready,1));
    }
    @PluginMethod public void cue(PluginCall call) {
        Integer id = cues.get(call.getString("name"));
        float level = Math.max(0f, Math.min(1f, call.getFloat("level",1f)));
        if (id != null && level > 0 && sounds != null) sounds.play(id,level,level,1,0,1);
        call.resolve();
    }
    static void event(String state) {
        HandsFreePlugin p = ref.get();
        if (p == null || p.getActivity() == null) return;
        p.getActivity().runOnUiThread(() -> {
            if ("wake".equals(state) && p.getBridge().getWebView() instanceof PlaybackWebView)
                ((PlaybackWebView)p.getBridge().getWebView()).wakeForPlayback();
            JSObject data = new JSObject();
            data.put("state",state);
            p.notifyListeners("wakeState",data);
        });
    }
    @PluginMethod public void status(PluginCall call) {
        JSObject data = new JSObject();
        data.put("state", WakeService.state);
        data.put("granted", ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.RECORD_AUDIO)
            == android.content.pm.PackageManager.PERMISSION_GRANTED);
        data.put("enabled", getContext().getSharedPreferences("veena-assistant", 0)
            .getBoolean("handsFree", false));
        call.resolve(data);
    }
    @PluginMethod public void enable(PluginCall call) {
        try {
            ContextCompat.startForegroundService(getContext(), new Intent(getContext(),WakeService.class));
            call.resolve();
        } catch (Exception e) { call.reject("Open Veena and allow microphone access."); }
    }
    @PluginMethod public void reserve(PluginCall call) {
        boolean hold = call.getBoolean("hold", false);
        if ("search".equals(call.getString("owner"))) WakeService.searching = hold;
        else WakeService.manual = hold;
        if (!hold || !WakeService.recording) { call.resolve(); return; }
        // Wait for AudioRecord.release before handing the mic to speech recognition.
        new Thread(() -> {
            for (int i=0; i<60 && WakeService.recording; i++) {
                android.os.SystemClock.sleep(15);
            }
            if (WakeService.recording) call.reject("Microphone busy");
            else call.resolve();
        }, "VeenaMicHandoff").start();
    }
    @PluginMethod public void disable(PluginCall call) {
        WakeService.remember(getContext(), false);
        getContext().stopService(new Intent(getContext(),WakeService.class));
        call.resolve();
    }
    @PluginMethod public void resumeWake(PluginCall call) {
        WakeService.awaiting = false;
        call.resolve();
    }
    @Override protected void handleOnDestroy() {
        if (sounds != null) { sounds.release(); sounds = null; }
        if (ref.get() == this) {
            WakeService.manual = WakeService.searching = false;
            getContext().stopService(new Intent(getContext(),WakeService.class));
        }
    }
}
