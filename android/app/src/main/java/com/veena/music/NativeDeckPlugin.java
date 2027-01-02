package com.veena.music;

import android.content.*;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayDeque;

@CapacitorPlugin(name="NativeDeck")
public final class NativeDeckPlugin extends Plugin implements ServiceConnection {
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ArrayDeque<PluginCall> pending=new ArrayDeque<>();
    private MediaPlaybackService service;
    private boolean bound, destroyed;
    private final Runnable timeout=()->disconnect(false);

    @PluginMethod public void command(PluginCall call){
        main.post(()->{
            if(destroyed){call.reject("Closed");return;}
            if(service!=null){execute(call);return;}
            pending.add(call);
            if(bound)return;
            Context ctx=getContext().getApplicationContext();
            try {bound=ctx.bindService(new Intent(ctx,MediaPlaybackService.class),this,Context.BIND_AUTO_CREATE);}
            catch(RuntimeException ignored){bound=false;}
            if(bound)main.postDelayed(timeout,2500);
            else disconnect(false);
        });
    }
    private void execute(PluginCall call){
        try{
            service.deckCommand(call.getData(),this);
            call.resolve();
        } catch(RuntimeException e){call.reject("Native playback unavailable");}
    }
    @Override public void onServiceConnected(ComponentName name,IBinder binder){
        if(!bound||destroyed)return;
        main.removeCallbacks(timeout);
        service=((MediaPlaybackService.LocalBinder)binder).service();
        while(!pending.isEmpty())execute(pending.remove());
    }
    @Override public void onServiceDisconnected(ComponentName name){disconnect(false);}
    @Override public void onBindingDied(ComponentName name){disconnect(false);}
    @Override public void onNullBinding(ComponentName name){disconnect(false);}
    private boolean visible=true;
    boolean visible(){return visible && !destroyed;}
    @Override protected void handleOnPause(){visible=false;}
    @Override protected void handleOnResume(){
        visible=true;
        main.post(()->{if(visible() && service!=null)service.refreshDecks(this);});
    }
    void spectrum(JSObject data){if(visible())notifyListeners("spectrum",data);}
    void emit(JSObject state){if(!destroyed)notifyListeners("state",state);}
    private void disconnect(boolean closing){
        main.removeCallbacks(timeout);
        if(service!=null)service.releaseDecks(this);
        service=null;
        if(bound){
            bound=false;
            try{getContext().getApplicationContext().unbindService(this);}catch(IllegalArgumentException ignored){}
        }
        while(!pending.isEmpty())pending.remove().reject("Service unavailable");
        if(!closing)notifyListeners("lost",new JSObject());
    }
    @Override protected void handleOnDestroy(){
        main.post(()->{destroyed=true;disconnect(true);});
        super.handleOnDestroy();
    }
}
