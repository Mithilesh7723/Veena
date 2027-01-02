package com.veena.music;

import androidx.media3.common.C;
import androidx.media3.common.audio.BaseAudioProcessor;
import java.nio.ByteBuffer;

final class VeenaProcessor extends BaseAudioProcessor {
    volatile VeenaDsp.Settings settings = new VeenaDsp.Settings(false,0,new double[6]);
    private VeenaDsp dsp;

    @Override protected AudioFormat onConfigure(AudioFormat f) throws UnhandledAudioFormatException {
        if(f.encoding!=C.ENCODING_PCM_16BIT || f.channelCount<1 || f.channelCount>2)
            throw new UnhandledAudioFormatException(f);
        return f;
    }
    @Override protected void onFlush(){
        dsp=inputAudioFormat.sampleRate>0?new VeenaDsp(inputAudioFormat.sampleRate):null;
    }
    @Override public void queueInput(ByteBuffer input){
        ByteBuffer output=replaceOutputBuffer(input.remaining());
        dsp.process(input,output,settings,inputAudioFormat.channelCount);
        output.flip();
    }
}
