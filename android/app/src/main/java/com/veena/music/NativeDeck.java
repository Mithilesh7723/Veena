package com.veena.music;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import androidx.media3.common.*;
import androidx.media3.common.audio.AudioProcessor;
import androidx.media3.exoplayer.*;
import androidx.media3.exoplayer.audio.AudioSink;
import androidx.media3.exoplayer.audio.DefaultAudioSink;
import com.getcapacitor.JSObject;
import org.json.JSONArray;

/** Owned by MediaPlaybackService. One deck for playback and an optional preload deck. */
final class NativeDeck implements Player.Listener, Runnable {
    private final String id;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final VeenaProcessor processor = new VeenaProcessor();
    private final ExoPlayer player;
    final NativeDeckPlugin bridge;
    private boolean released;
    private int seekSequence;
    private float level, duckFactor=1;
    private final MediaPlaybackService service;
    boolean active;

    NativeDeck(MediaPlaybackService context,String id,NativeDeckPlugin bridge) {
        this.id=id;
        service=context;
        this.bridge=bridge;
        DefaultRenderersFactory factory=new DefaultRenderersFactory(context){
            @Override protected AudioSink buildAudioSink(Context ctx,boolean floating,boolean speed){
                return new DefaultAudioSink.Builder(ctx)
                    .setAudioProcessors(new AudioProcessor[]{processor}).build();
            }
        };
        player=new ExoPlayer.Builder(context,factory)
            .setLoadControl(new DefaultLoadControl.Builder()
                .setBufferDurationsMs(8000,25000,650,1500).build())
            .build();
        // The service shares focus across players. MediaNotificationPlugin owns the session.
        player.setAudioAttributes(AudioAttributes.DEFAULT,false);
        player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_VIDEO,true).build());
        player.addListener(this);
        player.addAnalyticsListener(new androidx.media3.exoplayer.analytics.AnalyticsListener(){
            @Override public void onAudioUnderrun(EventTime event,int size,long length,long elapsed){
                Log.w("VeenaDeck","Audio underrun elapsed="+elapsed);
            }
        });
    }
    void command(JSObject data) {
        String op=data.optString("op");
        switch(op){
            case "load":
                effects(data);
                volume(data);
                player.setMediaItem(MediaItem.fromUri(data.optString("url")));
                player.prepare();
                break;
            case "play": active=true;player.play();break;
            case "pause": player.pause();break;
            case "seek":
                seekSequence=data.optInt("seq");
                player.seekTo(data.optLong("value"));
                state();
                break;
            case "volume":volume(data);break;
            case "rate":player.setPlaybackSpeed((float)data.optDouble("value"));break;
            case "effects":effects(data);break;
            default:throw new IllegalArgumentException();
        }
    }
    private void effects(JSObject data){
        double[] gains=new double[6];
        JSONArray values=data.optJSONArray("gains");
        if(values!=null)for(int i=0;i<6;i++)gains[i]=Math.max(-12,Math.min(24,values.optDouble(i,0)));
        Log.i("VeenaDeck","karaoke="+data.optBoolean("karaoke")+" width="+data.optDouble("width")+" gains="+java.util.Arrays.toString(gains));
        processor.settings=new VeenaDsp.Settings(data.optBoolean("karaoke"),
            Math.max(0,Math.min(10,data.optDouble("width",0))),gains);
    }
    private void volume(JSObject data){
        level=(float)data.optDouble("value",0);
        player.setVolume(level*duckFactor);
    }
    void duck(boolean on){
        duckFactor=on?.2f:1f;
        player.setVolume(level*duckFactor);
    }
    boolean wantsPlayback(){
        return player.getPlayWhenReady() && player.getPlaybackState()!=Player.STATE_ENDED && player.getPlayerError()==null;
    }
    void transport(String action){
        if("pause".equals(action)){player.pause();return;}
        if(!active || released || player.getPlaybackState()==Player.STATE_ENDED)return;
        if("play".equals(action))player.play();
    }
    @Override public void onEvents(Player ignored,Player.Events events){
        if(released)return;
        if(events.contains(Player.EVENT_IS_PLAYING_CHANGED))
            Log.i("VeenaDeck","playing="+player.isPlaying()+" session="+player.getAudioSessionId());
        state();
    }
    @Override public void run(){state();}
    private void state(){
        main.removeCallbacks(this);
        if(released)return;
        JSObject e=new JSObject();
        e.put("id",id);
        e.put("position",player.getCurrentPosition());
        e.put("duration",Math.max(0,player.getDuration()));
        e.put("seq",seekSequence);
        e.put("state",player.getPlaybackState());
        e.put("playing",player.isPlaying());
        e.put("error",player.getPlayerError()!=null);
        if(player.getPlayerError()!=null)Log.w("VeenaDeck",player.getPlayerError().getErrorCodeName());
        bridge.emit(e);
        if(player.isPlaying())main.postDelayed(this,250);
        else if(!wantsPlayback())service.dropIdleFocus();
    }
    void release(){
        released=true;
        main.removeCallbacks(this);
        player.removeListener(this);
        player.release();
    }
}
