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
        WakeService.restore(getContext());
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
    @PluginMethod public void openWakeSettings(PluginCall call) {
        try {
            getActivity().startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                android.net.Uri.parse("package:" + getContext().getPackageName())));
            call.resolve();
        } catch (RuntimeException e) { call.reject("Settings unavailable"); }
    }
    private HaloPanel panel;
    private void hidePanel(boolean instant) {
        if(panel!=null){panel.hidePanel(instant);panel=null;}
    }
    private void showOnWake() {
        android.app.Activity a=getActivity();
        if(a==null || a.hasWindowFocus() || a.isDestroyed() || a.isFinishing()
            || !a.getSystemService(android.os.PowerManager.class).isInteractive()
            || a.getSystemService(android.app.KeyguardManager.class).isKeyguardLocked())return;
        if(android.os.Build.VERSION.SDK_INT<26 || !android.provider.Settings.canDrawOverlays(a)){
            return;
        }
        hidePanel(true);
        try {
            panel=new HaloPanel(new android.view.ContextThemeWrapper(a,R.style.HaloOverlay),action->{
                if("dismiss".equals(action))hidePanel(false);
                JSObject event=new JSObject();
                event.put("action",action);
                notifyListeners("panelAction",event);
            });
            panel.showPanel();
        } catch(RuntimeException ignored){hidePanel(true);}
    }
    static void soundLevel(float value){
        HandsFreePlugin p=ref.get();
        if(p!=null && p.panel!=null)p.panel.level(value);
    }
    @PluginMethod public void renderPanel(PluginCall call){
        getActivity().runOnUiThread(()->{
            if(panel!=null){
                if(call.getBoolean("open",false))panel.update(call.getString("phase","idle"),
                    call.getString("text",""),call.getString("message",""));
                else hidePanel(false);
            }
            call.resolve();
        });
    }
    @PluginMethod public void foreground(PluginCall call){
        getActivity().runOnUiThread(()->{hidePanel(true);openApp();call.resolve();});
    }
    @Override protected void handleOnPause(){
        WakeService.foreground=false;
        if(!WakeService.background)getContext().stopService(new Intent(getContext(),WakeService.class));
    }
    @Override protected void handleOnResume(){
        WakeService.foreground=true;
        hidePanel(true);
        if((WakeService.inApp||WakeService.background)&&ContextCompat.checkSelfPermission(getContext(),android.Manifest.permission.RECORD_AUDIO)==0){
            try{ContextCompat.startForegroundService(getContext(),new Intent(getContext(),WakeService.class));}
            catch(RuntimeException ignored){event("error");}
        }
    }
    private void openApp() {
        android.app.Activity a = getActivity();
        if (a == null || a.hasWindowFocus() || a.isFinishing() || a.isDestroyed()
            || !a.getSystemService(android.os.PowerManager.class).isInteractive()
            || a.getSystemService(android.app.KeyguardManager.class).isKeyguardLocked()) return;
        try {
            a.startActivity(new Intent(a,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT));
        } catch (RuntimeException ignored) { /* Voice control remains available via notification. */ }
    }
    static void event(String state) {
        HandsFreePlugin p = ref.get();
        if (p == null || p.getActivity() == null) return;
        p.getActivity().runOnUiThread(() -> {
            if("wake".equals(state)&&!WakeService.allowed()){WakeService.awaiting=false;return;}
            if ("wake".equals(state)) p.showOnWake();
            if ("off".equals(state)||"expired".equals(state)) p.hidePanel(true);
            if ("wake".equals(state) && p.getBridge().getWebView() instanceof PlaybackWebView)
                ((PlaybackWebView)p.getBridge().getWebView()).wakeForPlayback();
            JSObject data = new JSObject();
            data.put("state",state);
            data.put("inApp",WakeService.inApp);
            data.put("background",WakeService.background);
            data.put("floating",p.panel!=null);
            p.notifyListeners("wakeState",data);
        });
    }
    @PluginMethod public void status(PluginCall call) {
        JSObject data = new JSObject();
        data.put("state", WakeService.state);
        data.put("percent",WakeService.downloadPercent);
        data.put("canOpen", android.provider.Settings.canDrawOverlays(getContext()));
        data.put("granted", ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.RECORD_AUDIO)
            == android.content.pm.PackageManager.PERMISSION_GRANTED);
        data.put("inApp",WakeService.inApp);
        data.put("background",WakeService.background);
        data.put("enabled",WakeService.inApp||WakeService.background);
        call.resolve(data);
    }
    @PluginMethod public void enable(PluginCall call) {
        boolean app=call.getBoolean("inApp",true), bg=call.getBoolean("background",false);
        boolean priorApp=WakeService.inApp,priorBg=WakeService.background;
        try {
            WakeService.configure(getContext(),app,bg);
            if(app)ContextCompat.startForegroundService(getContext(),new Intent(getContext(),WakeService.class));
            else getContext().stopService(new Intent(getContext(),WakeService.class));
            call.resolve();
        } catch (Exception e) { WakeService.configure(getContext(),priorApp,priorBg); call.reject("Open Veena and allow microphone access."); }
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
        hidePanel(true);
        if (sounds != null) { sounds.release(); sounds = null; }
        if (ref.get() == this) {
            WakeService.manual = WakeService.searching = false;
            getContext().stopService(new Intent(getContext(),WakeService.class));
        }
    }
}
