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
    private float nominal;
    private long published;
    private boolean publishedPlaying;
    private String control;
    private String lastKey="";
    private org.json.JSONObject item(){
        MediaItem m=player.getCurrentMediaItem();
        return m!=null && m.localConfiguration!=null && m.localConfiguration.tag instanceof org.json.JSONObject
            ? (org.json.JSONObject)m.localConfiguration.tag:null;
    }
    private MediaItem media(org.json.JSONObject o){
        String url=o.optString("url");
        if(!url.startsWith("https://") && !url.startsWith("http://127.0.0.1:") && !url.startsWith("veena-offline:"))throw new IllegalArgumentException("Unsupported media URI");
        if(url.startsWith("veena-offline:")){
            try{url=android.net.Uri.fromFile(OfflineFilesPlugin.songFile(service,"song:"+android.net.Uri.decode(url.substring(14)))).toString();}
            catch(Exception ex){throw new IllegalArgumentException(ex);}
        }
        return new MediaItem.Builder().setUri(url).setMediaId(o.optString("key")).setTag(o).build();
    }
    private void queue(JSObject data){
        if(item()==null || !item().optString("key").equals(data.optString("key")))return;
        JSONArray list=data.optJSONArray("items");
        java.util.List<MediaItem> next=new java.util.ArrayList<>();
        for(int i=0;list!=null && i<list.length();i++)next.add(media(list.optJSONObject(i)));
        int start=player.getCurrentMediaItemIndex()+1;
        // Extending Auto-Queue must not discard the buffered next recording.
        int common=0;
        while(common<next.size() && start+common<player.getMediaItemCount()){
            MediaItem old=player.getMediaItemAt(start+common),fresh=next.get(common);
            if(!old.mediaId.equals(fresh.mediaId) || old.localConfiguration==null ||
                !old.localConfiguration.uri.equals(fresh.localConfiguration.uri))break;
            common++;
        }
        if(start+common<player.getMediaItemCount() || common<next.size())
            player.replaceMediaItems(start+common,player.getMediaItemCount(),next.subList(common,next.size()));
        // The engine owns history. Bound ExoPlayer memory during long sessions.
        if(start>2)player.removeMediaItems(0,start-2);
        player.setRepeatMode(data.optBoolean("repeat")?Player.REPEAT_MODE_ONE:Player.REPEAT_MODE_OFF);
    }
    boolean skip(){
        if(!active||!player.hasNextMediaItem())return false;
        player.seekToNextMediaItem();
        return true;
    }
    void seek(long pos){if(active && player.isCurrentMediaItemSeekable())player.seekTo(pos);}
    boolean ended(){return player.getPlaybackState()==Player.STATE_ENDED;}
    boolean running(){return player.isPlaying();}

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
                nominal=level;
                player.setMediaItem(media(data.optJSONObject("item")));
                player.prepare();
                break;
            case "play": active=true;player.play();break;
            case "pause": player.pause();break;
            case "seek":
                seekSequence=data.optInt("seq");
                player.seekTo(data.optLong("value"));
                state();
                break;
            case "karaokeFade":karaokeFade(data.optString("phase"));break;
            case "volume":volume(data);break;
            case "queue":queue(data);break;
            case "nominal":nominal=(float)data.optDouble("value",0);break;
            case "rate":player.setPlaybackSpeed((float)data.optDouble("value"));break;
            case "effects":effects(data);refreshMeter();break;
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
    // Finish the fade even if the WebView is suspended during the transition.
    private float cueGain=1;
    private Runnable cueRamp;
    private void karaokeFade(String phase){
        if(cueRamp!=null)main.removeCallbacks(cueRamp);
        final float initial=cueGain;
        final long start=android.os.SystemClock.uptimeMillis();
        final boolean cancel="cancel".equals(phase), exit="exit".equals(phase);
        final int hold=exit?870:1480, end=cancel?180:exit?1480:2350;
        cueRamp=new Runnable(){
            public void run(){
                if(released)return;
                long t=android.os.SystemClock.uptimeMillis()-start;
                cueGain=t>=end?1f:cancel?initial+(1f-initial)*t/end:
                    t<180?initial+(.24f-initial)*t/180f:
                    t<=hold?.24f:.24f+.76f*(t-hold)/(end-hold);
                player.setVolume(level*duckFactor*cueGain);
                if(t<end)main.postDelayed(this,t>=180 && t<hold?hold-t:16);
            }
        };
        cueRamp.run();
    }
    private void volume(JSObject data){
        level=(float)data.optDouble("value",0);
        player.setVolume(level*duckFactor*cueGain);
    }
    void duck(boolean on){
        duckFactor=on?.2f:1f;
        player.setVolume(level*duckFactor*cueGain);
    }
    boolean wantsPlayback(){
        return player.getPlayWhenReady() && player.getPlaybackState()!=Player.STATE_ENDED && player.getPlayerError()==null;
    }
    void transport(String action){
        if(!active)return;
        if("pause".equals(action)){control="pause";player.pause();state();return;}
        if(!active || released || player.getPlaybackState()==Player.STATE_ENDED)return;
        if("play".equals(action)){
            control="play";level=nominal;player.setVolume(level*duckFactor*cueGain);player.play();state();
        }
    }
    @Override public void onEvents(Player ignored,Player.Events events){
        if(released)return;
        if(events.contains(Player.EVENT_IS_PLAYING_CHANGED))
            Log.i("VeenaDeck","playing="+player.isPlaying()+" session="+player.getAudioSessionId());
        state();
    }
    // Keep visual samples separate from playback and notification events.
    private final Runnable spectrum=new Runnable(){
        public void run(){
            if(released || !bridge.visible() || !active || !player.isPlaying() || !processor.settings.karaoke)return;
            JSObject sample=new JSObject();
            sample.put("id",id);
            processor.meter(sample);
            if(sample.has("bins"))bridge.spectrum(sample);
            main.postDelayed(this,40);
        }
    };
    private void refreshMeter(){
        main.removeCallbacks(spectrum);
        if(active && bridge.visible() && processor.settings.karaoke && player.isPlaying())
            main.post(spectrum);
    }
    @Override public void run(){state();}
    private void state(){
        main.removeCallbacks(this);
        if(released)return;
        JSObject e=new JSObject();
        e.put("id",id);
        e.put("sentAt",System.currentTimeMillis());
        e.put("position",player.getCurrentPosition());
        e.put("duration",Math.max(0,player.getDuration()));
        e.put("seq",seekSequence);
        e.put("state",player.getPlaybackState());
        e.put("playing",player.isPlaying());
        e.put("error",player.getPlayerError()!=null);
        if(player.getPlayerError()!=null)Log.w("VeenaDeck",player.getPlayerError().getErrorCodeName());
        org.json.JSONObject now=item();
        if(now!=null){
            String key=now.optString("key");
            boolean changed=!key.equals(lastKey);
            if(changed || control!=null)e.put("item",now);
            lastKey=key;
            if(active && (changed || publishedPlaying!=player.isPlaying() || published==0 || android.os.SystemClock.elapsedRealtime()-published>=3000 || !player.isPlaying() || control!=null)){
                published=android.os.SystemClock.elapsedRealtime();
                boolean advancing=player.isPlaying();
                publishedPlaying=advancing;
                if(player.getPlaybackState()!=Player.STATE_BUFFERING || !player.getPlayWhenReady())
                    MediaNotificationPlugin.nativeState(now,advancing,player.getCurrentPosition(),player.getDuration());
            }
        }
        if(control!=null){e.put("control",control);control=null;}
        refreshMeter();
        if(bridge.visible() && player.isPlaying() && !processor.settings.karaoke)processor.meter(e);
        bridge.emit(e);
        if(player.isPlaying())main.postDelayed(this,bridge.visible() || player.getDuration()-player.getCurrentPosition()<15000?250:1500);
        else if(active && !wantsPlayback())service.dropIdleFocus();
    }
    void release(){
        released=true;
        if(cueRamp!=null)main.removeCallbacks(cueRamp);
        main.removeCallbacks(spectrum);
        main.removeCallbacks(this);
        player.removeListener(this);
        player.release();
    }
}
