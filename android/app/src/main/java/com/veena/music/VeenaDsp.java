package com.veena.music;

import java.nio.ByteBuffer;
import java.util.Arrays;

/** Single-clock PCM path. Control changes never flush the decoder or replace the audio sink. */
final class VeenaDsp {
    static final class Settings {
        final boolean karaoke;
        final double width;
        final double[] gains;
        Settings(boolean karaoke, double spatial, double[] gains) {
            this.karaoke = karaoke;
            width = spatial * .065;
            this.gains = gains.clone();
        }
    }
    private static final int[] HZ = {32,64,250,1000,4000,16000};
    private final int rate;
    private final Filter[] mid, side, left = new Filter[6], right = new Filter[6];
    private Settings current;
    private double mix, width, midEnv=.05, sideEnv=.02, center=.055;
    private final double envStep, blendStep, widthStep, fadeStep;
    private boolean eq;
    private int settling;

    VeenaDsp(int sr) {
        rate=sr;
        envStep=1-Math.exp(-1/(sr*.14));
        blendStep=1-Math.exp(-1/(sr*.22));
        widthStep=1-Math.exp(-1/(sr*.018));
        fadeStep=1/(sr*.075);
        // Same M/S filters and adaptive center as karaoke-dsp-processor.js.
        mid=new Filter[]{filter(-1,145,.75,-1.6),filter(0,510,.96,-16.5),
            filter(0,1400,.65,-24),filter(0,3150,.95,-14),filter(1,6500,.75,2.6)};
        side=new Filter[]{filter(-1,155,.707,-.5),filter(0,1800,.65,1.5),filter(1,6200,.707,2)};
        for(int i=0;i<6;i++){left[i]=new Filter();right[i]=new Filter();}
    }

    private Filter filter(int type,int hz,double q,double db) {
        Filter f=new Filter();
        f.set(type,hz,q,db,rate,0);
        return f;
    }

    private void update(Settings s) {
        if(current==null || !Arrays.equals(current.gains,s.gains)){
            settling=current==null?0:rate/50;
            eq=false;
            for(int i=0;i<6;i++){
                int type=i==0?-1:i==5?1:0;
                left[i].set(type,HZ[i],1.4,s.gains[i],rate,settling);
                right[i].set(type,HZ[i],1.4,s.gains[i],rate,settling);
                eq |= s.gains[i]!=0;
            }
        }
        if(current==null){width=s.width;mix=s.karaoke?1:0;}
        current=s;
    }

    void process(ByteBuffer in, ByteBuffer out, Settings s, int channels) {
        if(current!=s)update(s);
        while(in.hasRemaining()){
            if(!eq && settling==0 && !s.karaoke && mix==0 && width==0 && s.width==0){
                out.put(in); // exact bypass, no residual filter state in the output
                break;
            }
            double l=in.getShort()/32768., r=channels==2?in.getShort()/32768.:l;
            if(eq || settling>0){
                for(int i=0;i<6;i++){l=left[i].tick(l);r=right[i].tick(r);}
                if(settling>0)settling--;
            }
            width+=(s.width-width)*widthStep;
            if(Math.abs(s.width-width)<1e-6)width=s.width;
            double m=(l+r)*.5, x=(l-r)*.5*(1+width);
            l=m+x; r=m-x;
            if(s.karaoke || mix>0){
                mix=s.karaoke?Math.min(1,mix+fadeStep):Math.max(0,mix-fadeStep);
                midEnv+=envStep*(m*m-midEnv);
                sideEnv+=envStep*(x*x-sideEnv);
                center+=blendStep*(.045+.115/(1+(sideEnv+1e-9)/((midEnv+1e-9)*.065*.065))-center);
                double a=m,b=x;
                for(Filter f:mid)a=f.tick(a);
                for(Filter f:side)b=f.tick(b);
                a+=center*(m-a);
                l+=mix*(peak(.83*(a+b))-l);
                r+=mix*(peak(.83*(a-b))-r);
                if(mix==0){
                    for(Filter f:mid)f.clear();
                    for(Filter f:side)f.clear();
                    midEnv=.05;sideEnv=.02;center=.055;
                }
            }
            out.putShort(pcm(l));
            if(channels==2)out.putShort(pcm(r));
        }
    }

    private static short pcm(double x){
        if(Math.abs(x)>.96)x=Math.copySign(.96+.039*Math.tanh((Math.abs(x)-.96)/.039),x);
        return (short)Math.round(x*32768);
    }
    private static double peak(double x){
        return Math.abs(x)<=.78?x:Math.copySign(.78+.18*Math.tanh((Math.abs(x)-.78)/.18),x);
    }

    private static final class Filter {
        double b0=1,b1,b2,a1,a2,z1,z2,d0,d1,d2,e1,e2;
        int remaining;
        void clear(){z1=z2=0;}
        double tick(double x){
            if(remaining>0){b0+=d0;b1+=d1;b2+=d2;a1+=e1;a2+=e2;remaining--;}
            double y=b0*x+z1;
            z1=b1*x-a1*y+z2;
            z2=b2*x-a2*y;
            return y;
        }
        void set(int type,int hz,double q,double db,int rate,int frames){
            double w=2*Math.PI*Math.min(rate*.44,hz)/rate,c=Math.cos(w),alpha=Math.sin(w)/(2*q);
            double a=Math.pow(10,db/40),p=a+1,n=a-1,h=2*Math.sqrt(a)*alpha;
            double u,v,w2,t,y,z;
            if(type==0){
                u=1+alpha*a;v=y=-2*c;w2=1-alpha*a;t=1+alpha/a;z=1-alpha/a;
            }else{
                u=a*(p+type*n*c+h);v=-2*a*(type*n+p*c);w2=a*(p+type*n*c-h);
                t=p-type*n*c+h;y=2*(type*n-p*c);z=p-type*n*c-h;
            }
            remaining=frames;
            if(frames==0){b0=u/t;b1=v/t;b2=w2/t;a1=y/t;a2=z/t;}
            else {d0=(u/t-b0)/frames;d1=(v/t-b1)/frames;d2=(w2/t-b2)/frames;
                e1=(y/t-a1)/frames;e2=(z/t-a2)/frames;}
        }
    }
}
