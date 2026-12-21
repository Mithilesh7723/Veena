package com.veena.music;

import android.app.*;
import android.content.Intent;
import android.media.*;
import android.os.*;
import androidx.core.app.NotificationCompat;
import org.json.JSONObject;
import org.vosk.Model;
import org.vosk.Recognizer;
import java.io.*;
import java.net.URL;
import java.security.*;
import java.util.zip.*;

public final class WakeService extends Service {
    static volatile String state = "off";
    static volatile boolean awaiting;
    static volatile boolean searching, manual, recording;
    private volatile boolean stopped;
    static volatile boolean foreground=true, inApp, background;
    static void restore(android.content.Context c){
        android.content.SharedPreferences prefs=c.getSharedPreferences("veena-assistant",MODE_PRIVATE);
        boolean legacy=prefs.getBoolean("handsFree",false);
        inApp=prefs.getBoolean("inApp",legacy);
        background=prefs.getBoolean("background",legacy);
    }
    static void configure(android.content.Context c,boolean app,boolean bg){
        inApp=app;
        background=bg;
        c.getSharedPreferences("veena-assistant",MODE_PRIVATE).edit()
            .remove("handsFree").putBoolean("inApp",app).putBoolean("background",bg).apply();
    }
    static boolean allowed(){return foreground?inApp:background;}
    private static boolean reserved() { return searching || manual || !allowed(); }
    static void remember(android.content.Context context, boolean enabled) {
        if(!enabled)configure(context,false,false);
    }
    private Thread listener;
    private static final String MODEL = "vosk-model-small-en-us-0.15";
    private static final String GRAMMAR = "[\"hey vina\",\"hello vina\",\"hey vena\",\"hello vena\",\"[unk]\"]";
    @Override public IBinder onBind(Intent i) { return null; }
    private void publish(String value) {
        state = value;
        HandsFreePlugin.event(value);
    }
    private Notification notification(String text) {
        PendingIntent stop = PendingIntent.getService(this, 11, new Intent(this,WakeService.class).setAction("stop"),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(this,"handsfree").setSmallIcon(R.mipmap.ic_launcher)
            .setContentIntent(PendingIntent.getActivity(this,12,new Intent(this,MainActivity.class),PendingIntent.FLAG_IMMUTABLE))
            .setContentTitle("Hey Veena").setContentText(text).setOngoing(true).setOnlyAlertOnce(true)
            .addAction(0,"Stop listening",stop).build();
    }
    @Override public int onStartCommand(Intent intent,int flags,int startId) {
        if (intent == null || "stop".equals(intent.getAction())) { remember(this,false); stopSelf(); return START_NOT_STICKY; }
        if (listener != null) return START_NOT_STICKY;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(new NotificationChannel("handsfree","Hands-free listening",NotificationManager.IMPORTANCE_LOW));
        startForeground(5712,notification("Getting “Hello Veena” ready…"));
        publish("loading");
        listener = new Thread(() -> {
            try (Model model = new Model(installModel()); Recognizer rec = new Recognizer(model,16000,GRAMMAR)) {
                if (stopped) return;
                boolean waiting=false;
                while (!stopped) {
                    if(!allowed()){
                        if(!waiting){
                            waiting=true;
                            publish("standby");
                            nm.notify(5712,notification("Voice wake paused in Veena"));
                        }
                        Thread.sleep(150);continue;
                    }
                    if (reserved() || getSystemService(AudioManager.class).getMode() != AudioManager.MODE_NORMAL) {
                        Thread.sleep(500); continue;
                    }
                    if(waiting || !"ready".equals(state)){
                        waiting=false;
                        nm.notify(5712,notification("Listening for “Hey Veena” or “Hello Veena”"));
                    }
                    rec.reset();
                    if (listen(rec) && !stopped && !reserved()) {
                        awaiting = true;
                        publish("wake");
                        long end = SystemClock.elapsedRealtime()+125000;
                        while (!stopped && awaiting && SystemClock.elapsedRealtime()<end) Thread.sleep(80);
                        if(awaiting && !stopped){awaiting=false;publish("expired");}
                        Thread.sleep(350);
                    }
                }
            } catch (Exception | LinkageError e) {
                if (!stopped) {
                    android.util.Log.w("VeenaWake","Assistant stopped",e);
                    remember(this,false); publish("error"); stopSelf();
                }
            }
        },"VeenaWake");
        listener.start();
        return START_NOT_STICKY;
    }
    private boolean listen(Recognizer rec) throws Exception {
        AudioManager audio = getSystemService(AudioManager.class);
        AudioRecord mic = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION,16000,
            AudioFormat.CHANNEL_IN_MONO,AudioFormat.ENCODING_PCM_16BIT,
            Math.max(16000,AudioRecord.getMinBufferSize(16000,16,2)*2));
        try {
            recording = true;
            if (reserved() || stopped) return false;
            mic.startRecording();
            if (mic.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING) throw new IOException("Mic unavailable");
            if (stopped) return false;

            publish("ready");
            short[] data = new short[1600];
            while (!stopped && !reserved() && audio.getMode()==AudioManager.MODE_NORMAL) {
                int n = mic.read(data,0,data.length);
                if (n<=0) throw new IOException("Mic read failed");
                if(stopped||reserved())return false;
                boolean done = rec.acceptWaveForm(data,n);
                String text = new JSONObject(done ? rec.getResult() : rec.getPartialResult()).optString(done ? "text":"partial");
                if (text.matches(".*\\b(hey|hello) (vina|vena)\\b.*")) return true;
            }
            return false;
        } finally { mic.release(); recording = false; }
    }
    private String installModel() throws Exception {
        File root = getNoBackupFilesDir(), target = new File(root,MODEL);
        if (new File(target,"complete").exists()) return target.getPath();
        File zip = new File(root,"wake.zip");
        try {
            java.net.URLConnection conn = new URL("https://alphacephei.com/vosk/models/"+MODEL+".zip").openConnection();
            conn.setConnectTimeout(12000); conn.setReadTimeout(25000);
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[65536];
            try (InputStream in = conn.getInputStream(); OutputStream out = new FileOutputStream(zip)) {
                int n,total=0;
                while ((n=in.read(buf))!=-1) {
                    if (stopped || (total+=n)>45000000) throw new IOException("Download interrupted");
                    digest.update(buf,0,n); out.write(buf,0,n);
                }
            }
            if (!new java.math.BigInteger(1,digest.digest()).toString(16).equals("30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498"))
                throw new IOException("Unexpected model");
            try (ZipInputStream in = new ZipInputStream(new FileInputStream(zip))) {
                ZipEntry e;
                while ((e=in.getNextEntry())!=null) {
                    if (e.isDirectory()) continue;
                    File f = new File(root,e.getName());
                    if (stopped || !f.getCanonicalPath().startsWith(target.getCanonicalPath()+"/")) throw new IOException();
                    f.getParentFile().mkdirs();
                    try (OutputStream out = new FileOutputStream(f)) {
                        int n; while ((n=in.read(buf))!=-1) out.write(buf,0,n);
                    }
                }
            }
            new File(target,"complete").createNewFile();
            return target.getPath();
        } finally { zip.delete(); }
    }
    @Override public void onDestroy() {
        stopped=true; awaiting=false;
        if (listener!=null) listener.interrupt();
        publish("off");
        super.onDestroy();
    }
}
