package com.veena.music;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Random;

/** Standalone JVM regression test for native PCM processing. */
public final class VeenaDspTest {
    static ByteBuffer buffer(int size){return ByteBuffer.allocate(size).order(ByteOrder.LITTLE_ENDIAN);}
    static void check(boolean condition,String message){if(!condition)throw new AssertionError(message);}
    static VeenaDsp.Settings settings(boolean karaoke,double width,double... gains){
        return new VeenaDsp.Settings(karaoke,width,gains.length==0?new double[6]:gains);
    }
    public static void main(String[] args){
        for(int sr:new int[]{32000,44100,48000,96000}){
            VeenaDsp dsp=new VeenaDsp(sr);
            Random rng=new Random(7);
            VeenaDsp.Settings dry=settings(false,0),wet=settings(true,0);
            ByteBuffer a=buffer(8192),b=buffer(8192);
            int frame=0;
            double peak=0;
            for(int pass=0;pass<24;pass++){
                VeenaDsp.Settings config=pass%4==0?wet:pass%4==2?settings(true,6,7,5,2,0,-1,-2):dry;
                int count=0;
                while(count<sr/2){
                    int size=1+rng.nextInt(2048);
                    a.clear();b.clear();
                    for(int i=0;i<size;i++){
                        short x=(short)(12500*Math.sin(2*Math.PI*1400*frame++/sr));
                        a.putShort(x).putShort(x);
                    }
                    a.flip();dsp.process(a,b,config,2);
                    check(!a.hasRemaining() && b.position()==size*4,"frame count");
                    if(count>sr*.35){
                        if(config==dry)check(a.rewind().equals(b.flip()),"residual processing");
                        if(config==wet)for(int i=0;i<size*4;i+=2)peak=Math.max(peak,Math.abs((int)b.getShort(i)));
                    }
                    count+=size;
                }
            }
            check(peak<2700,"vocal suppression");
            for(int channels:new int[]{1,2}){
                rng.nextBytes(a.array());a.clear();b.clear();
                dsp.process(a,b,dry,channels);
                check(a.rewind().equals(b.flip()),"full-scale bypass");
            }
            System.out.println(sr+" Hz, sample continuity, repeated toggles, bypass and vocal suppression passed");
        }
    }
}
