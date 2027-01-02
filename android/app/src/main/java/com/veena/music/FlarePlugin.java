package com.veena.music;

import android.security.keystore.*;
import android.util.Base64;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import java.net.URL;
import java.security.*;
import java.security.spec.MGF1ParameterSpec;
import java.util.concurrent.*;
import javax.crypto.Cipher;
import javax.crypto.spec.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;
import static java.nio.charset.StandardCharsets.UTF_8;

@CapacitorPlugin(name="Flare")
public class FlarePlugin extends Plugin {
    private static final String ALIAS = "VeenaFlareV1";
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private KeyStore store;
    private JSONObject encrypted;
    private volatile JSONObject config=new JSONObject();
    private boolean checkedConfig;
    private synchronized void loadConfigOnce(){
        if(checkedConfig)return;
        checkedConfig=true;
        String url=getContext().getString(R.string.veena_flare_config);
        if(url.isEmpty())return;
        network.execute(()->{
            HttpsURLConnection c=null;
            try{
                c=(HttpsURLConnection)new URL(url).openConnection();
                c.setInstanceFollowRedirects(false);
                c.setReadTimeout(2000);c.setConnectTimeout(2000);
                if(c.getResponseCode()!=200)return;
                JSONObject data=new JSONObject(new String(read(c.getInputStream(),2048),UTF_8));
                if(data.optInt("version")!=1)return;
                // Never accept endpoint URLs, headers, secrets or prompt text from config.
                if(!data.optString("gemini","gemini-default").matches("gemini-[a-zA-Z0-9.-]{1,55}")||
                    !data.optString("voice","EXAVITQu4vr4xnSDxMaL").matches("[a-zA-Z0-9]{20}")||
                    !data.optString("sarvam","bulbul:v4-flash").matches("bulbul:v[0-9]+(-flash)?")||
                    !data.optString("elevenlabs","eleven_turbo_v2_5").matches("eleven_[a-z0-9_]{1,48}"))return;
                config=data;
            }catch(Exception ignored){ /* Keep bundled defaults. */ }
            finally{if(c!=null)c.disconnect();}
        });
    }
    private final ExecutorService network=Executors.newFixedThreadPool(2);
    private final ConcurrentMap<String,Job> jobs=new ConcurrentHashMap<>();
    private static final class Job {
        volatile HttpsURLConnection connection;
        volatile boolean cancelled;
        void stop(){
            cancelled=true;
            HttpsURLConnection current=connection;
            if(current!=null)current.disconnect();
        }
    }

    @Override public void load() {
        worker.execute(() -> {
            try {
                store = KeyStore.getInstance("AndroidKeyStore");
                store.load(null);
                if (!store.containsAlias(ALIAS)) {
                    KeyPairGenerator g = KeyPairGenerator.getInstance("RSA","AndroidKeyStore");
                    g.initialize(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_DECRYPT)
                        .setKeySize(2048).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP)
                        .setDigests("SHA-256","SHA-1").build());
                    g.generateKeyPair();
                }
                byte[] pub = store.getCertificate(ALIAS).getPublicKey().getEncoded();
                try(FileOutputStream out = new FileOutputStream(new File(getContext().getExternalFilesDir(null),"flare-public.der"))) {
                    out.write(pub);
                }
                android.util.Log.i("VeenaFlare", "Public fingerprint " + Base64.encodeToString(
                    MessageDigest.getInstance("SHA-256").digest(pub),Base64.NO_WRAP));
            } catch(Exception ignored) { android.util.Log.w("VeenaFlare","Device setup unavailable"); }
        });
    }
    private byte[] read(InputStream in,int limit) throws IOException {
        try(InputStream stream=in; ByteArrayOutputStream out=new ByteArrayOutputStream()) {
            byte[] bytes=new byte[8192];
            int n;
            while((n=stream.read(bytes))!=-1) {
                if(out.size()+n>limit) throw new IOException();
                out.write(bytes,0,n);
            }
            return out.toByteArray();
        }
    }
    private String decrypt(JSONObject envelope,String name) throws Exception {
        Cipher c=Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding");
        c.init(Cipher.DECRYPT_MODE,store.getKey(ALIAS,null),new OAEPParameterSpec(
            "SHA-256","MGF1",MGF1ParameterSpec.SHA1,PSource.PSpecified.DEFAULT));
        String key=new String(c.doFinal(Base64.decode(envelope.getString(name),Base64.DEFAULT)),UTF_8);
        if(!key.matches("[!-~]{10,190}")) throw new IOException();
        return key;
    }
    private synchronized JSONObject credentials() throws Exception {
        if(encrypted!=null)return encrypted;
        File target=new File(getContext().getNoBackupFilesDir(),"flare.json");
        File install=new File(getContext().getExternalFilesDir(null),"flare-install.json");
        if(!target.exists() && install.isFile()) {
            byte[] bytes=read(new FileInputStream(install),4096);
            JSONObject envelope=new JSONObject(new String(bytes,UTF_8));
            for(String name:new String[]{"gemini","elevenlabs","sarvam"}) decrypt(envelope,name);
            File tmp=new File(target.getParentFile(),"flare.tmp");
            try(FileOutputStream out=new FileOutputStream(tmp)){out.write(bytes);}
            if(!tmp.renameTo(target)) throw new IOException();
            install.delete();
            android.util.Log.i("VeenaFlare","Credentials installed");
        }
        return encrypted=new JSONObject(new String(read(new FileInputStream(target),4096),UTF_8));
    }
    // Personal credentials are entered only in a native secure window, never in the WebView.
    static synchronized String installation(android.content.Context context){
        android.content.SharedPreferences prefs=context.getSharedPreferences("veena_usage",0);
        String id=prefs.getString("installation",null);
        if(id==null){
            id=java.util.UUID.randomUUID().toString().replace("-","");
            prefs.edit().putString("installation",id).apply();
        }
        return id;
    }
    private String sharedOrigin(){return getContext().getString(R.string.veena_flare_worker);}
    private JSONObject saved() throws Exception {
        try{return credentials();}catch(FileNotFoundException absent){return new JSONObject();}
    }
    private static final String[] PROVIDERS={"gemini","sarvam","elevenlabs"};
    private static final String[] LABELS={"Gemini","Sarvam (optional)","ElevenLabs (optional)"};
    private synchronized void saveKeys(String[] values) throws Exception {
        JSONObject next;
        try {next=new JSONObject(credentials().toString());}
        catch(FileNotFoundException absent){next=new JSONObject();}
        PublicKey pub=KeyFactory.getInstance("RSA").generatePublic(new java.security.spec.X509EncodedKeySpec(
            store.getCertificate(ALIAS).getPublicKey().getEncoded()));
        for(int i=0;i<values.length;i++){
            if(values[i].isEmpty())continue;
            if(values[i].equals("-")){next.remove(PROVIDERS[i]);continue;}
            if(!values[i].matches("[!-~]{10,190}"))throw new IOException();
            Cipher c=Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding");
            c.init(Cipher.ENCRYPT_MODE,pub,new OAEPParameterSpec("SHA-256","MGF1",MGF1ParameterSpec.SHA1,PSource.PSpecified.DEFAULT));
            next.put(PROVIDERS[i],Base64.encodeToString(c.doFinal(values[i].getBytes(UTF_8)),Base64.NO_WRAP));
            decrypt(next,PROVIDERS[i]);
        }
        if(sharedOrigin().isEmpty()&&!next.has("gemini"))throw new IOException();
        File folder=getContext().getNoBackupFilesDir();
        File tmp=new File(folder,"flare.tmp");
        try(FileOutputStream out=new FileOutputStream(tmp)){out.write(next.toString().getBytes(UTF_8));}
        if(!tmp.renameTo(new File(folder,"flare.json")))throw new IOException();
        encrypted=next;
    }
    @PluginMethod public void configure(PluginCall call){
        getActivity().runOnUiThread(()->{
            android.app.Activity a=getActivity();
            if(a==null||!a.hasWindowFocus()){call.reject("Open Veena first");return;}
            android.widget.LinearLayout box=new android.widget.LinearLayout(a);
            box.setOrientation(android.widget.LinearLayout.VERTICAL);
            int pad=(int)(20*a.getResources().getDisplayMetrics().density);
            box.setPadding(pad,0,pad,0);
            android.widget.EditText[] fields=new android.widget.EditText[3];
            for(int i=0;i<fields.length;i++){
                android.widget.EditText field=fields[i]=new android.widget.EditText(a);
                field.setHint(i==0&&!sharedOrigin().isEmpty()?"Gemini (optional)":LABELS[i]);field.setSingleLine(true);field.setSaveEnabled(false);
                field.setInputType(android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
                if(android.os.Build.VERSION.SDK_INT>=26){
                    field.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_NO);
                    field.setImeOptions(android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
                }
                box.addView(field);
            }
            android.widget.ScrollView scroll=new android.widget.ScrollView(a);
            scroll.addView(box);
            android.app.AlertDialog dialog=new android.app.AlertDialog.Builder(a)
                .setTitle("Personal keys")
                .setMessage("Use your own accounts for answers and voice. Your providers may charge for usage. Leave blank to keep a key. Enter a single dash to remove it." + (sharedOrigin().isEmpty()?" Gemini is required.":" Missing keys use Veena’s shared service."))
                .setView(scroll).setNegativeButton("Cancel",(d,i)->call.reject("Cancelled"))
                .setOnCancelListener(d->call.reject("Cancelled"))
                .setPositiveButton("Save",(d,i)->{
                    String[] values=new String[fields.length];
                    for(int j=0;j<fields.length;j++){values[j]=fields[j].getText().toString().trim();fields[j].setText("");}
                    worker.execute(()->{
                        try{saveKeys(values);call.resolve();}
                        catch(Exception e){call.reject("Check your keys and try again.");}
                        finally{java.util.Arrays.fill(values,null);}
                    });
                }).create();
            dialog.getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
            dialog.show();
        });
    }
    @PluginMethod public void status(PluginCall call) {
        worker.execute(()->{
            try {
                JSONObject keys=saved();
                if(!keys.has("gemini")&&sharedOrigin().isEmpty()){call.reject("Setup needed");return;}
                JSObject options=new JSObject();
                for(String provider:PROVIDERS)options.put(provider,keys.has(provider));
                call.resolve(options);
            }catch(Exception e){call.reject("Setup needed");}
        });
    }
    @PluginMethod public void cancel(PluginCall call){
        Job job=jobs.remove(call.getString("id",""));
        if(job!=null){job.cancelled=true;worker.execute(job::stop);}
        call.resolve();
    }
    @PluginMethod public void request(PluginCall call) {
        String id=call.getString("id","");
        Job job=new Job();
        if(id.isEmpty() || jobs.size()>=6 || jobs.putIfAbsent(id,job)!=null){
            call.reject("Busy");return;
        }
        final long started=android.os.SystemClock.elapsedRealtime();
        // Queue after key initialization, without serializing the network requests.
        worker.execute(()->network.execute(()->{
            HttpsURLConnection conn=null;
            try {
                if(job.cancelled)throw new IOException();
                String name=call.getString("provider","");
                // Shared speech and reasoning never use personal credentials.
                JSONObject keys=("gpt".equals(name)||"voice".equals(name)||"usage".equals(name))
                    ? new JSONObject() : saved();
                boolean personal=keys.has(name);
                if(personal)loadConfigOnce();
                else if(sharedOrigin().isEmpty())throw new IOException();
                JSONObject models=config;
                String endpoint,header;
                switch(name) {
                    case "usage":
                    case "gpt":
                    case "voice": endpoint="";header="";break;
                    case "gemini":
                        endpoint="https://generativelanguage.googleapis.com/v1beta/models/"+models.optString("gemini","gemini-3.1-flash-lite")+":generateContent";
                        header="x-goog-api-key"; break;
                    case "sarvam":
                        endpoint="https://api.sarvam.ai/text-to-speech";
                        header="api-subscription-key"; break;
                    case "elevenlabs":
                        endpoint="https://api.elevenlabs.io/v1/text-to-speech/"+models.optString("voice","EXAVITQu4vr4xnSDxMaL")+"?output_format=mp3_44100_128";
                        header="xi-api-key"; break;
                    default: throw new IOException();
                }
                boolean ai=name.equals("gemini")||name.equals("gpt");
                String body=call.getString("body","");
                if(body.length()>32000 || (!ai && !name.equals("usage") && new JSONObject(body).getString("text").length()>350)) throw new IOException();
                if(!personal){
                    endpoint=sharedOrigin()+"/v1/"+(ai?"gemini":name);
                    body=call.getString("sharedBody","");
                    if(body.isEmpty()||body.getBytes(UTF_8).length>12288)throw new IOException();
                }else if(!ai&&models.has(name))body=new JSONObject(body).put(name.equals("sarvam")?"model":"model_id",models.getString(name)).toString();
                conn=(HttpsURLConnection)new URL(endpoint).openConnection();
                job.connection=conn;
                if(job.cancelled)throw new IOException();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(3500);
                conn.setReadTimeout(name.equals("voice")?15500:(ai?10000:5500)+(personal?0:3000));
                conn.setRequestMethod("POST");
                conn.setRequestProperty("Content-Type","application/json");
                if(personal)conn.setRequestProperty(header,decrypt(keys,name));
                else conn.setRequestProperty("X-Veena-Install",installation(getContext()));
                if(job.cancelled)throw new IOException();
                conn.setDoOutput(true);
                try(OutputStream out=conn.getOutputStream()){out.write(body.getBytes(UTF_8));}
                int code=conn.getResponseCode();
                android.util.Log.i("VeenaFlare",name+" HTTP "+code+" "+conn.getHeaderField("X-Flare-Provider")+" in "+(android.os.SystemClock.elapsedRealtime()-started)+"ms");
                JSObject result=new JSObject();
                result.put("status",code);
                if(code==200) {
                    byte[] bytes=read(conn.getInputStream(),ai?65536:2500000);
                    result.put("data",(name.equals("voice")||name.equals("elevenlabs"))?Base64.encodeToString(bytes,Base64.NO_WRAP):new String(bytes,UTF_8));
                }
                call.resolve(result);
            } catch(Exception e){
                String code=job.cancelled?"CANCELLED":
                    e instanceof java.net.SocketTimeoutException?"TIMEOUT":
                    e instanceof java.net.UnknownHostException?"DNS":
                    e instanceof javax.net.ssl.SSLException?"TLS":
                    e instanceof GeneralSecurityException?"KEY":
                    e instanceof IOException?"NETWORK":"INTERNAL";
                // Do not log the request, response, endpoint, or exception message.
                android.util.Log.w("VeenaFlare",code+" "+e.getClass().getSimpleName()+" "+
                    (android.os.SystemClock.elapsedRealtime()-started)+"ms");
                call.reject("Veena is unavailable",code);
            }
            finally { jobs.remove(id,job); if(conn!=null) conn.disconnect(); }
        }));
    }
    @Override protected void handleOnDestroy(){
        for(Job job:jobs.values()){job.cancelled=true;worker.execute(job::stop);}
        worker.execute(()->{network.shutdownNow(); encrypted=null;});
        worker.shutdown();
    }
}
