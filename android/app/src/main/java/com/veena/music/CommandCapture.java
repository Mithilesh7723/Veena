package com.veena.music;

import android.media.AudioRecord;
import android.media.audiofx.AcousticEchoCanceler;
import android.media.MediaRecorder;
import java.io.*;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

// One post-activation utterance. No connection to the wake detector's buffers.
final class CommandCapture implements Runnable {
    interface Listener { void event(String phase,double level); void done(String text); }
    private final String origin,installation;
    private final Listener listener;
    private volatile boolean stopped,cancelled;
    private volatile HttpsURLConnection connection;
    private final int waitMs;
    private final boolean interrupt;
    CommandCapture(String origin,String installation,int wait,boolean interrupt,Listener listener){
        this.origin=origin;this.installation=installation;this.listener=listener;this.interrupt=interrupt;
        waitMs=wait>0?Math.min(wait,8000):5600;
    }
    void finish(){stopped=true;}
    void cancel(){
        cancelled=stopped=true;
        HttpsURLConnection c=connection;
        if(c!=null)new Thread(c::disconnect).start();
    }
    private byte[] record() throws IOException {
        if(interrupt&&!AcousticEchoCanceler.isAvailable())return null;
        AudioRecord mic=new AudioRecord(interrupt?MediaRecorder.AudioSource.VOICE_COMMUNICATION:
                MediaRecorder.AudioSource.VOICE_RECOGNITION,16000,16,2,
                Math.max(16000,AudioRecord.getMinBufferSize(16000,16,2)*2));
        AcousticEchoCanceler echo=null;
        try {
            if(interrupt){
                echo=AcousticEchoCanceler.create(mic.getAudioSessionId());
                if(echo==null||echo.setEnabled(true)!=0||!echo.getEnabled())return null;
            }
            if(stopped)return null;
            mic.startRecording();
            if(mic.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING)throw new IOException();
            if(!interrupt){listener.event("ready",0);listener.event("listening",0);}
            ByteArrayOutputStream pcm=new ByteArrayOutputStream();
            byte[] block=new byte[1280];
            int last=0,run=0,first=-1,window=0;
            double floor=40;
            // Keep the wait out of the uploaded audio. Speech has its own 12s bound.
            while(!stopped&&!cancelled){
                int n=mic.read(block,0,block.length);
                if(n<=0)throw new IOException();
                pcm.write(block,0,n);
                double sum=0;
                for(int i=0;i+1<n;i+=2){
                    int sample=(block[i]&255)|(block[i+1]<<8);
                    sum+=sample*(double)sample;
                }
                double rms=Math.sqrt(sum*2/n);
                int ms=pcm.size()/32;
                if(!interrupt||first>=0)listener.event("level",Math.min(1,rms/1800));
                if(first<0&&ms>(interrupt?30000:waitMs))break;
                // Ignore the ready sound for detection. The 300 ms pre-roll retains early syllables.
                if(ms<(interrupt?360:waitMs==5600?320:400)){
                    if(interrupt)floor=.85*floor+.15*rms;
                    continue;
                }
                boolean guarding=interrupt&&first<0;
                double threshold=guarding?Math.max(145,Math.min(640,floor*2.65)):Math.max(65,Math.min(350,floor*1.9));
                // Three voiced blocks out of five tolerate the gap between short syllables.
                window=((window<<1)|(rms>threshold?1:0))&31;
                if(rms>threshold){
                    run++;last=ms;
                    if(first<0&&(guarding?Integer.bitCount(window)>=3:run>=3)){
                        first=Math.max(0,pcm.size()-(guarding?14400:9600));
                        if(interrupt){
                            android.util.Log.i("VeenaFlare","Speech interruption at "+ms+"ms");
                            listener.event("interrupt",0);
                        }
                    }
                }else{
                    run=0;floor=guarding?(.96*floor+.04*rms):(.9*floor+.1*rms);
                }
                if(first>=0&&(ms-last>=1250||pcm.size()-first>=384000))break;
            }
            if(first<0||cancelled)return null;
            return java.util.Arrays.copyOfRange(pcm.toByteArray(),first,Math.min(first+384000,pcm.size()));
        }finally{if(echo!=null)echo.release();mic.release();}
    }
    public void run(){
        String result=null;
        try{
            byte[] pcm=record();
            if(pcm==null||cancelled)return;
            listener.event("processing",0);
            HttpsURLConnection c=(HttpsURLConnection)new URL(origin+"/v1/transcribe").openConnection();
            connection=c;
            if(cancelled)return;
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(3000);c.setReadTimeout(7500);
            c.setDoOutput(true);c.setFixedLengthStreamingMode(pcm.length);
            c.setRequestProperty("Content-Type","application/octet-stream");
            c.setRequestProperty("X-Veena-Install",installation);
            try(OutputStream out=c.getOutputStream()){out.write(pcm);}
            int status=c.getResponseCode();
            android.util.Log.i("VeenaFlare","transcribe HTTP "+status);
            if(status!=200||cancelled)return;
            try(BufferedReader reader=new BufferedReader(new InputStreamReader(c.getInputStream(),"UTF-8"))){
                result=new JSONObject(reader.readLine()).getString("text").trim();
            }
        }catch(Exception e){android.util.Log.w("VeenaFlare","Transcription "+e.getClass().getSimpleName());}
        finally{
            if(connection!=null)connection.disconnect();
            connection=null;
            if(!cancelled)listener.done(result);
        }
    }
}
