package com.veena.music;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.*;
import android.os.SystemClock;
import android.text.TextUtils;
import android.view.*;
import android.view.animation.PathInterpolator;
import android.widget.*;

/** A small non-focusable surface. The foreground app keeps its keyboard and focus. */
final class HaloPanel extends LinearLayout {
    interface Callback { void accept(String value); }
    private final WindowManager manager;
    private final TextView status, answer;
    private final ScrollView scroll;
    private final Jewel jewel;
    private final Runnable cancel;
    private final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF bounds=new RectF();
    private final Matrix drift=new Matrix();
    private final Path wave=new Path();
    private final float unit=getResources().getDisplayMetrics().density;
    private final boolean motion=android.os.Build.VERSION.SDK_INT<26 || ValueAnimator.areAnimatorsEnabled();
    private Shader surface, rim, aurora, ink;
    private float down,energy,target,time,activity;
    private long last;
    private boolean dragging,closing;
    private String state="starting";
    private int dp(float v){return Math.round(v*unit);}
    private TextView label(float size,int color){
        TextView t=new TextView(getContext());
        t.setTextSize(size);
        t.setShadowLayer(0,0,0,Color.TRANSPARENT);
        t.setTextColor(color);
        t.setIncludeFontPadding(true);
        t.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);
        return t;
    }

    HaloPanel(Context c,Callback event){
        super(c);
        manager=c.getSystemService(WindowManager.class);
        cancel=()->event.accept("dismiss");
        setOrientation(HORIZONTAL);
        setGravity(Gravity.CENTER_VERTICAL);
        setWillNotDraw(false);
        setPadding(dp(10),dp(13),dp(8),dp(19));
        setMinimumHeight(dp(108));
        jewel=new Jewel(c);
        jewel.setOnClickListener(v->event.accept("toggle"));
        addView(jewel,new LayoutParams(dp(76),dp(76)));
        LinearLayout copy=new LinearLayout(c);
        copy.setOrientation(VERTICAL);
        copy.setPadding(dp(7),dp(3),dp(3),dp(3));
        status=label(13,0xffc9c6d9);
        status.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        status.setMaxLines(1);
        status.setEllipsize(TextUtils.TruncateAt.END);
        copy.addView(status,new LayoutParams(-1,-2));
        answer=label(18,0xfff9f9ff);
        answer.setLineSpacing(dp(2),1);
        answer.setBreakStrategy(android.text.Layout.BREAK_STRATEGY_SIMPLE);
        answer.setHyphenationFrequency(android.text.Layout.HYPHENATION_FREQUENCY_NONE);
        scroll=new ScrollView(c){
            @Override protected void onMeasure(int w,int h){
                int max=Math.min(dp(168),getResources().getDisplayMetrics().heightPixels/3);
                super.onMeasure(w,MeasureSpec.makeMeasureSpec(max,MeasureSpec.AT_MOST));
            }
        };
        scroll.setVerticalScrollBarEnabled(false);
        scroll.setOverScrollMode(OVER_SCROLL_NEVER);
        scroll.addView(answer,new ScrollView.LayoutParams(-1,-2));
        copy.addView(scroll,new LayoutParams(-1,-2));
        addView(copy,new LayoutParams(0,-2,1));
        View close=new View(c){
            @Override protected void onDraw(Canvas canvas){
                float x=getWidth()/2f,y=getHeight()/2f,d=unit*4.6f;
                paint.setShader(null);paint.setStyle(Paint.Style.FILL);
                paint.setColor(isPressed()?0x38ffffff:0x12ffffff);
                canvas.drawCircle(x,y,unit*15,paint);
                paint.setColor(0xffd1cedb);paint.setStrokeCap(Paint.Cap.ROUND);paint.setStrokeWidth(1.5f*unit);
                canvas.drawLine(x-d,y-d,x+d,y+d,paint);canvas.drawLine(x+d,y-d,x-d,y+d,paint);
            }
        };
        close.setContentDescription("Close Veena");
        close.setOnClickListener(v->cancel.run());
        LayoutParams button=new LayoutParams(dp(48),dp(48));
        button.gravity=Gravity.CENTER_VERTICAL;
        addView(close,button);
        update("starting","","Listening…");
        setAlpha(0);setTranslationY(dp(36));
    }

    @Override protected void onSizeChanged(int w,int h,int oldW,int oldH){
        bounds.set(dp(3),dp(3),w-dp(3),h-dp(3));
        surface=new LinearGradient(0,0,w,h,0xfd191821,0xfc0b0c12,Shader.TileMode.CLAMP);
        rim=new LinearGradient(0,0,w,h,new int[]{0x99dddfff,0x24ffffff,0x22ffffff,0x72e0c8ff},null,Shader.TileMode.CLAMP);
        aurora=new RadialGradient(0,0,1,new int[]{0xffa38aff,0x887751f2,0x00121236},null,Shader.TileMode.CLAMP);
        ink=new LinearGradient(.065f*w,0,.935f*w,0,new int[]{0x0065dcff,0xff7bcaff,0xffb49aff,0xffff97bb,0x00ffc89a},null,Shader.TileMode.CLAMP);
    }

    @Override protected void onDraw(Canvas c){
        long now=SystemClock.uptimeMillis();
        float dt=Math.min(80,now-last)/1000f;last=now;
        energy+=(target-energy)*(1-(float)Math.exp(-dt*(target>energy?15:5)));
        target*=Math.exp(-dt*4);
        float desired=state.equals("speaking")?.72f:state.equals("processing")?.42f:.08f;
        activity+=(desired-activity)*Math.min(1,dt*6);
        if(motion)time+=dt;
        float w=getWidth(),h=getHeight(),radius=unit*33;
        paint.setStyle(Paint.Style.FILL);paint.setShader(surface);paint.setAlpha(255);
        c.drawRoundRect(bounds,radius,radius,paint);
        paint.setStyle(Paint.Style.STROKE);paint.setStrokeWidth(unit*.85f);paint.setShader(rim);
        c.drawRoundRect(bounds,radius,radius,paint);
        // Diffused light stays inside the lower lip, away from the text.
        float lift=(float)Math.sin(time*1.6);
        drift.setScale(w*.44f,unit*(54+energy*20));
        drift.postTranslate(w*(.46f+.14f*lift),h+dp(11));
        aurora.setLocalMatrix(drift);
        paint.setStyle(Paint.Style.FILL);paint.setShader(aurora);paint.setAlpha((int)(94+energy*65));
        c.drawRoundRect(bounds,radius,radius,paint);
        paint.setShader(ink);paint.setStyle(Paint.Style.STROKE);
        for(int i=0;i<7;i++){
            float k=i/6f;
            float height=unit*(7+energy*8+activity*5);
            float base=h-unit*8;
            wave.reset();wave.moveTo(w*.065f,base-unit*7);
            wave.cubicTo(.24f*w,base-height*(1+lift*.5f)*k,.31f*w,base+unit*3,
                .5f*w,base-height*(1-k)*.65f);
            wave.cubicTo(.71f*w,base-height*(1-lift*.5f)*(1-k),.76f*w,base+unit*2,.935f*w,base-unit*7);
            paint.setStrokeWidth(unit*(i==0?1.15f:.6f));paint.setAlpha(i==0?165:48);
            c.drawPath(wave,paint);
        }
        if(motion && !closing && isShown()){
            jewel.invalidate();
            if(state.equals("idle"))postInvalidateDelayed(60);
            else if(state.equals("processing"))postInvalidateDelayed(28);
            else postInvalidateOnAnimation();
        }
    }

    @Override public boolean dispatchTouchEvent(MotionEvent event){
        if(event.getActionMasked()==MotionEvent.ACTION_OUTSIDE){cancel.run();return true;}
        return super.dispatchTouchEvent(event);
    }

    void showPanel(){
        int width=Math.min(dp(444),getResources().getDisplayMetrics().widthPixels-dp(20));
        WindowManager.LayoutParams p=new WindowManager.LayoutParams(width,-2,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE|WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH|WindowManager.LayoutParams.FLAG_SECURE,
            PixelFormat.TRANSLUCENT);
        p.gravity=Gravity.BOTTOM|Gravity.CENTER_HORIZONTAL;
        p.y=dp(12);
        manager.addView(this,p);
        setScaleX(.93f);setScaleY(.93f);
        animate().alpha(1).translationY(0).scaleX(1).scaleY(1).setDuration(motion?380:0)
            .setInterpolator(new PathInterpolator(.16f,1,.3f,1)).start();
    }
    void update(String phase,String text,String message){
        if(closing)return;
        boolean changed=!phase.equals(state);
        state=phase;
        boolean listening=phase.equals("listening")||phase.equals("starting");
        boolean interim=phase.equals("processing")&&
            (message.equals("One moment…")||message.equals("Finishing up…"));
        boolean live=(listening||interim)&&!text.isEmpty();
        String line=live?text:message;
        String heading=listening&&!live?"Veena":live?(listening?"Listening":"Thinking…"):
            (!text.isEmpty()&&!text.equals(line)&&!line.equals("Done")?text:"Veena");
        status.setText(heading);
        answer.setTextSize(live||line.length()<34?19:16);
        if(!line.contentEquals(answer.getText())){
            answer.setText(line);
            scroll.post(()->scroll.scrollTo(0,live?answer.getHeight():0));
            if(changed && motion && !live){
                answer.animate().cancel();
                answer.setAlpha(.45f);answer.setTranslationY(dp(4));
                answer.animate().alpha(1).translationY(0).setDuration(210).start();
            }
        }
        jewel.setContentDescription(phase.equals("idle")?"Tap to speak":listening?"Stop listening":"Stop Veena");
        jewel.invalidate();invalidate();
        removeCallbacks(cancel);
        postDelayed(cancel,phase.equals("idle")?8500:65000);
    }
    void level(float v){target=Math.max(0,Math.min(1,v));}
    void hidePanel(boolean immediate){
        closing=true;removeCallbacks(cancel);animate().cancel();
        Runnable remove=()->{if(getParent()!=null)manager.removeViewImmediate(this);};
        if(immediate||!motion)remove.run();
        else animate().alpha(0).translationY(dp(35)).scaleX(.97f).scaleY(.97f).setDuration(190).withEndAction(remove).start();
    }
    @Override public boolean onInterceptTouchEvent(MotionEvent e){
        if(e.getActionMasked()==MotionEvent.ACTION_DOWN){down=e.getRawY();dragging=false;}
        if(e.getActionMasked()==MotionEvent.ACTION_MOVE && e.getRawY()-down>dp(9)
            && !scroll.canScrollVertically(-1))dragging=true;
        return dragging;
    }
    @Override public boolean onTouchEvent(MotionEvent e){
        float dy=Math.max(0,e.getRawY()-down);
        if(e.getActionMasked()==MotionEvent.ACTION_MOVE)setTranslationY(dy*.75f);
        if(e.getActionMasked()==MotionEvent.ACTION_UP||e.getActionMasked()==MotionEvent.ACTION_CANCEL){
            if(dy>dp(45)&&e.getActionMasked()==MotionEvent.ACTION_UP)cancel.run();
            else animate().translationY(0).setDuration(190).start();
        }
        return true;
    }

    private final class Jewel extends View {
        final Paint pen=new Paint(Paint.ANTI_ALIAS_FLAG);
        final Matrix spin=new Matrix();
        final Path ribbon=new Path();
        final Shader bloom=new RadialGradient(0,0,unit*38,new int[]{0xff12142b,0xff30265a,0x994a42b2,0x008584ff},
            new float[]{0,.48f,.69f,1},Shader.TileMode.CLAMP);
        final Shader silk=new SweepGradient(0,0,new int[]{0xffb6f6ff,0xff708aff,0xffc5a3ff,0xffff91bc,0xffffdcca,0xffb6f6ff},null);
        Jewel(Context c){super(c);setFocusable(true);}
        @Override protected void onDraw(Canvas c){
            c.translate(getWidth()*.5f,getHeight()*.5f);
            float amp=energy+activity*.35f;
            float scale=(isPressed()?.93f:1f)+.065f*amp;
            c.scale(scale,scale);
            pen.setShader(bloom);pen.setStyle(Paint.Style.FILL);pen.setAlpha(255);
            c.drawCircle(0,0,unit*38,pen);
            spin.setRotate(time*42);silk.setLocalMatrix(spin);
            pen.setShader(silk);pen.setStyle(Paint.Style.STROKE);
            // A family of cubic curves folds around the clear centre of the Halo.
            for(int i=0;i<17;i++){
                float k=i/16f,t=time*1.9f+k*2.8f;
                float r=unit*(19+7*k),a=unit*(3+5*amp);
                float x=(float)Math.sin(t)*a,y=(float)Math.cos(t*1.21f)*a;
                float b=r*.56f;
                ribbon.reset();ribbon.moveTo(0,-r);
                ribbon.cubicTo(b+x,-r-y,r,-b,r,0);
                ribbon.cubicTo(r,b+x,b-y,r,0,r);
                ribbon.cubicTo(-b,r+x,-r-y,b,-r,0);
                ribbon.cubicTo(-r,-b+y,-b,-r,0,-r);
                ribbon.close();
                c.save();c.rotate(time*21+k*77);
                pen.setStrokeWidth(unit*(i%8==0?1.2f:.8f));pen.setAlpha(i%8==0?218:105);
                c.drawPath(ribbon,pen);c.restore();
            }
            pen.setShader(null);pen.setStyle(Paint.Style.FILL);pen.setColor(0xff10101c);
            c.drawCircle(0,0,unit*17,pen);
            pen.setColor(0xfff5f3ff);pen.setStrokeWidth(2*unit);pen.setStrokeCap(Paint.Cap.ROUND);
            if(state.equals("idle")){
                pen.setStyle(Paint.Style.STROKE);
                c.drawRoundRect(-3*unit,-8*unit,3*unit,2*unit,3*unit,3*unit,pen);
                c.drawArc(-6*unit,-6*unit,6*unit,6*unit,0,180,false,pen);
                c.drawLine(0,6*unit,0,9*unit,pen);
            }else if(state.equals("speaking")){
                c.drawRoundRect(-5*unit,-5*unit,5*unit,5*unit,unit*1.6f,unit*1.6f,pen);
            }else for(int j=-2;j<=2;j++){
                float v=state.equals("processing")?1:1+(2-Math.abs(j))*(1.4f+2.4f*energy);
                float offset=state.equals("processing")?unit*2*(float)Math.sin(time*6-j):0;
                c.drawLine(j*unit*3.5f,offset-unit*v,j*unit*3.5f,offset+unit*v,pen);
            }
        }
    }
}
