package com.veena.music;

import android.media.AudioRecord;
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
    CommandCapture(String origin,String installation,int wait,Listener listener){
        this.origin=origin;this.installation=installation;this.listener=listener;
        waitMs=wait>0?Math.min(wait,8000):5600;
    }
    void finish(){stopped=true;}
    void cancel(){
        cancelled=stopped=true;
        HttpsURLConnection c=connection;
        if(c!=null)new Thread(c::disconnect).start();
    }
    private byte[] record() throws IOException {
        AudioRecord mic=new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION,16000,16,2,
                Math.max(16000,AudioRecord.getMinBufferSize(16000,16,2)*2));
        try {
            if(stopped)return null;
            mic.startRecording();
            if(mic.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING)throw new IOException();
            listener.event("ready",0);listener.event("listening",0);
            ByteArrayOutputStream pcm=new ByteArrayOutputStream();
            byte[] block=new byte[1280];
            int last=0,run=0,first=-1;
            boolean pausedMidSentence=false;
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
                listener.event("level",Math.min(1,rms/1800));
                if(first<0&&ms>waitMs)break;
                // Ignore the ready sound for detection. The 300 ms pre-roll retains early syllables.
                if(ms<(waitMs==5600?320:400))continue;
                double threshold=Math.max(65,Math.min(350,floor*1.9));
                if(rms>threshold){
                    if(first>=0 && ms-last>=400)pausedMidSentence=true;
                    run++;last=ms;
                    if(first<0&&run>=3)first=Math.max(0,pcm.size()-9600);
                }else{
                    run=0;floor=.9*floor+.1*rms;
                }
                // Keep a pause within a sentence, but don't upload the entire quiet tail.
                int silenceMs=pausedMidSentence || ms-first/32>4500 ? 1120 : 920;
                if(first>=0&&(ms-last>=silenceMs||pcm.size()-first>=384000))break;
            }
            if(first<0||cancelled)return null;
            return java.util.Arrays.copyOfRange(pcm.toByteArray(),first,Math.min(first+384000,Math.min(pcm.size(),(last+280)*32)));
        }finally{mic.release();}
    }
    public void run(){
        String result=null;
        try{
            byte[] pcm=record();
            if(pcm==null||cancelled)return;
            listener.event("processing",0);
            long start=android.os.SystemClock.elapsedRealtime();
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
            android.util.Log.i("VeenaFlare","transcribe HTTP "+status+" in "+(android.os.SystemClock.elapsedRealtime()-start)+"ms");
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
