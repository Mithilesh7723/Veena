package com.veena.music;

import androidx.media3.common.C;
import androidx.media3.common.audio.BaseAudioProcessor;
import java.nio.ByteBuffer;

final class VeenaProcessor extends BaseAudioProcessor {
    volatile VeenaDsp.Settings settings = new VeenaDsp.Settings(false,0,new double[6]);
    private VeenaDsp dsp;
    private final int[] samples=new int[128];
    private volatile long measured;
    void meter(com.getcapacitor.JSObject e){
        if(measured==0)return;
        org.json.JSONArray wave=new org.json.JSONArray(),bins=new org.json.JSONArray();
        for(int k=0;k<64;k++){
            wave.put(128+(samples[2*k]>>8));
            double a=0,b=0,x=1,y=0,c=Math.cos(k*Math.PI/64),s=Math.sin(k*Math.PI/64);
            for(int n=0;n<128;n++){
                a+=samples[n]*x;b+=samples[n]*y;
                double tmp=x*c-y*s;y=x*s+y*c;x=tmp;
            }
            bins.put(Math.min(255,(int)(32*Math.log1p(Math.hypot(a,b)/120))));
        }
        e.put("wave",wave);e.put("bins",bins);
    }

    @Override protected AudioFormat onConfigure(AudioFormat f) throws UnhandledAudioFormatException {
        if(f.encoding!=C.ENCODING_PCM_16BIT || f.channelCount<1 || f.channelCount>2)
            throw new UnhandledAudioFormatException(f);
        return f;
    }
    @Override protected void onFlush(){
        measured=0;
        dsp=inputAudioFormat.sampleRate>0?new VeenaDsp(inputAudioFormat.sampleRate):null;
    }
    @Override public void queueInput(ByteBuffer input){
        ByteBuffer output=replaceOutputBuffer(input.remaining());
        dsp.process(input,output,settings,inputAudioFormat.channelCount);
        output.flip();
        int stride=inputAudioFormat.channelCount*2;
        long time=android.os.SystemClock.elapsedRealtime();
        if(time-measured>=(settings.karaoke?30:80) && output.remaining()>=128*stride){
            for(int i=0;i<128;i++)samples[i]=output.getShort(i*stride);
            measured=time;
        }
    }
}
