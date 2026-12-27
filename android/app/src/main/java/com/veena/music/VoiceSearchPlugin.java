package com.veena.music;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.os.SystemClock;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.JSArray;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;

@CapacitorPlugin(name = "VoiceSearch")
public class VoiceSearchPlugin extends Plugin {
    private SpeechRecognizer recognizer;
    private PluginCall pending;
    private int session;
    private SearchInput input;
    private CommandCapture command;

    // Android 13+ recognizers can receive a PCM stream instead of opening their own microphone.
    private static final class SearchInput implements java.io.Closeable {
        final android.os.ParcelFileDescriptor[] pipe=android.os.ParcelFileDescriptor.createPipe();
        final android.media.AudioRecord mic;
        volatile boolean stopped;
        SearchInput() throws java.io.IOException {
            try {
                mic=new android.media.AudioRecord(android.media.MediaRecorder.AudioSource.VOICE_RECOGNITION,
                    16000,android.media.AudioFormat.CHANNEL_IN_MONO,android.media.AudioFormat.ENCODING_PCM_16BIT,
                    Math.max(16000,android.media.AudioRecord.getMinBufferSize(16000,16,2)*2));
            }catch(RuntimeException error){closePipe();throw error;}
        }
        void start(Intent intent){
            intent.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE,pipe[0]);
            intent.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT,1);
            intent.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE,16000);
            intent.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING,android.media.AudioFormat.ENCODING_PCM_16BIT);
            mic.startRecording();
            if(mic.getRecordingState()!=android.media.AudioRecord.RECORDSTATE_RECORDING)throw new IllegalStateException();
            new Thread(()->{
                try(java.io.OutputStream out=new android.os.ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])){
                    byte[] data=new byte[1600];
                    int remaining=16000*2*10;
                    while(!stopped && remaining>0){
                        int n=mic.read(data,0,data.length);
                        if(n<=0||stopped)break;
                        remaining-=n;
                        out.write(data,0,n);
                    }
                }catch(java.io.IOException|RuntimeException ignored){}
                finally{mic.release();}
            },"VeenaSearchCapture").start();
        }
        void finish(){ stopped=true; }
        void closePipe(){
            for(android.os.ParcelFileDescriptor fd:pipe)try{fd.close();}catch(java.io.IOException ignored){}
        }
        public void close(){
            stopped=true;
            try{mic.stop();}catch(RuntimeException ignored){}
            closePipe();
        }
    }

    @PluginMethod
    public void start(PluginCall call) {
        getActivity().runOnUiThread(() -> startOnMainThread(call));
    }

    private void startOnMainThread(PluginCall call) {
        if (pending != null) {
            call.reject("Voice search is already listening.");
            return;
        }
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            call.reject("Allow microphone access to search by voice.");
            return;
        }
        String origin=getContext().getString(R.string.veena_flare_worker);
        if(call.getBoolean("assistant",false)&&call.getBoolean("cloudSpeech",false)&&
                !call.getBoolean("fallback",false)&&origin.startsWith("https://")){
            session=call.getInt("session",0);
            pending=call;
            android.os.Handler main=new android.os.Handler(android.os.Looper.getMainLooper());
            command=new CommandCapture(origin,FlarePlugin.installation(getContext()),call.getInt("waitMs",0),call.getBoolean("interrupt",false),new CommandCapture.Listener(){
                public void event(String phase,double level){
                    main.post(()->{
                        if(pending!=call)return;
                        JSObject event=new JSObject();
                        event.put("session",session);event.put("phase",phase);event.put("level",level);
                        if(phase.equals("level"))HandsFreePlugin.soundLevel((float)level);
                        notifyListeners("speech",event);
                    });
                }
                public void done(String text){
                    main.post(()->{
                        if(pending!=call)return;
                        command=null;pending=null;
                        if(text==null||text.isEmpty()){call.reject("Try again","RETRY_SERVICE");return;}
                        JSObject out=new JSObject();out.put("text",text);call.resolve(out);
                    });
                }
            });
            new Thread(command,"VeenaCommand").start();
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
            call.reject("This device has no speech recognition service.");
            return;
        }
        session = call.getInt("session", 0);
        pending = call;
        try {
            boolean assistant = call.getBoolean("assistant", false);
            boolean retry = call.getBoolean("fallback", false);
            // Prefer the system multilingual service for the assistant. Retry locally.
            recognizer = retry && android.os.Build.VERSION.SDK_INT >= 31
                    && SpeechRecognizer.isOnDeviceRecognitionAvailable(getContext())
                    ? SpeechRecognizer.createOnDeviceSpeechRecognizer(getContext())
                    : SpeechRecognizer.createSpeechRecognizer(getContext());
            recognizer.setRecognitionListener(new RecognitionListener() {
                private long lastLevel;
                private String partial="";
                private long lastChange, lastVoice;
                private boolean ended, ready;
                private final android.os.Handler main=new android.os.Handler(android.os.Looper.getMainLooper());
                private final Runnable finishSearch=()->{
                    if(pending!=call || input==null)return;
                    input.finish();
                    try{recognizer.stopListening();}catch(RuntimeException ignored){}
                };
                private final Runnable shortCommand=new Runnable(){
                    @Override public void run(){
                        if(pending!=call||ended||partial.isEmpty())return;
                        long now=SystemClock.elapsedRealtime();
                        long wait=Math.max(lastChange+900,lastVoice+720)-now;
                        if(wait>0){main.postDelayed(this,wait);return;}
                        // Ask the recognizer to finalize; never execute a partial result.
                        if(recognizer!=null)try{recognizer.stopListening();}catch(RuntimeException ignored){}
                    }
                };
                private final ArrayList<String> segments = new ArrayList<>();
                private Bundle firstSegment;
                private final ArrayList<ArrayList<String>> readings = new ArrayList<>();
                private ArrayList<String> candidates(Bundle b){
                    ArrayList<String> choices=b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    return choices==null?new ArrayList<>():new ArrayList<>(choices);
                }

                @Override public void onSegmentResults(Bundle results) {
                    if (pending != call) return;
                    String part = firstMatch(results);
                    if (part.isEmpty()) return;
                    if (segments.isEmpty()) firstSegment = new Bundle(results);
                    main.removeCallbacks(shortCommand);
                    segments.add(part);
                    readings.add(candidates(results));
                    emit("listening", android.text.TextUtils.join(" ", segments), -1);
                }

                @Override public void onEndOfSegmentedSession() {
                    if (pending != call) return;
                    if (segments.size() == 1) {
                        onResults(firstSegment);
                        return;
                    }
                    Bundle combined = new Bundle();
                    ArrayList<String> matches = new ArrayList<>();
                    matches.add(android.text.TextUtils.join(" ", segments));
                    combined.putStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION, matches);
                    onResults(combined);
                }

                private void emit(String phase, String transcript, double level) {
                    if (pending != call) return;
                    JSObject event = new JSObject();
                    event.put("session", session);
                    event.put("phase", phase);
                    if (transcript != null) event.put("transcript", transcript);
                    if (level >= 0) event.put("level", level);
                    notifyListeners("speech", event);
                }

                @Override public void onReadyForSpeech(Bundle params) {
                    if(assistant && !ready)emit("ready",null,-1);
                    ready=true;
                    emit("listening",null,-1);
                }
                @Override public void onBeginningOfSpeech() { emit("listening", null, -1); }
                @Override public void onEndOfSpeech() { ended=true; main.removeCallbacks(shortCommand); emit("processing", null, -1); }
                @Override public void onBufferReceived(byte[] buffer) {}
                @Override public void onEvent(int eventType, Bundle params) {}

                @Override public void onRmsChanged(float rms) {
                    long now = SystemClock.elapsedRealtime();
                    if (now - lastLevel < 44) return;
                    lastLevel = now;
                    if(rms>3.5f)lastVoice=now;
                    if(assistant)HandsFreePlugin.soundLevel(Math.max(0,Math.min(1,(rms+2)/12)));
                    emit("level", null, Math.max(0, Math.min(1, (rms + 2) / 12)));
                }

                @Override public void onPartialResults(Bundle results) {
                    if(pending!=call)return;
                    String prefix = segments.isEmpty() ? "" : android.text.TextUtils.join(" ", segments) + " ";
                    String update = firstMatch(results);
                    if(input!=null && !update.isEmpty() && !update.equals(partial)){
                        partial=update;
                        main.removeCallbacks(finishSearch);
                        main.postDelayed(finishSearch,1500);
                    }
                    if(assistant && !update.equals(partial)){
                        main.removeCallbacks(shortCommand);
                        lastChange=SystemClock.elapsedRealtime();
                        partial=update;
                        if(segments.isEmpty() && update.toLowerCase(java.util.Locale.ROOT).matches(
                            "pause|pause music|next song|next track|previous song|resume music|volume (up|down)|open dock mode|अगला गाना|गाना रोक दो|पिछला गाना"))
                            main.postDelayed(shortCommand,900);
                    }
                    if (update.isEmpty()) return;
                    emit("transcript", prefix + update, -1);
                }

                @Override public void onResults(Bundle results) {
                    if (pending != call) return;
                    String text = firstMatch(results);
                    // Some providers discard their last transcript at external audio EOF.
                    // Search may use that text, but never execute assistant actions with it.
                    if(!assistant && input!=null && text.isEmpty())text=partial;
                    // Some services send committed segments followed by a separate final tail.
                    if (assistant && !segments.isEmpty()) {
                        String prefix = android.text.TextUtils.join(" ", segments);
                        if (text.isEmpty() || prefix.endsWith(text)) text = prefix;
                        else if (!text.startsWith(prefix)) text = prefix + " " + text;
                    }
                    clearRecognizer();
                    if (text.isEmpty()) {
                        call.reject("I didn’t catch that. Try saying a song or artist name.", "NO_MATCH");
                        return;
                    }
                    JSObject result = new JSObject();
                    result.put("text", text);
                    java.util.LinkedHashSet<String> alternatives=new java.util.LinkedHashSet<>();
                    String prefix=android.text.TextUtils.join(" ",segments);
                    if(prefix.isEmpty() || text.equals(firstMatch(results))) alternatives.addAll(candidates(results));
                    if(assistant && !prefix.isEmpty() && text.startsWith(prefix)){
                        String tail=text.substring(prefix.length());
                        for(int i=0;i<segments.size();i++){
                            for(String variant:readings.get(i)){
                                if(variant==null || variant.trim().isEmpty())continue;
                                ArrayList<String> sentence=new ArrayList<>(segments);
                                sentence.set(i,variant.trim());
                                alternatives.add(android.text.TextUtils.join(" ",sentence)+tail);
                            }
                        }
                        if(!tail.isEmpty() && !text.equals(firstMatch(results)))
                            for(String end:candidates(results))alternatives.add(prefix+" "+end);
                    }
                    alternatives.remove(text);
                    result.put("alternatives",new JSArray(new ArrayList<>(alternatives)));
                    call.resolve(result);
                }

                @Override public void onError(int error) {
                    if (pending != call) return;
                    main.removeCallbacks(shortCommand);
                    if(!assistant && input!=null && !partial.isEmpty() &&
                       (error==SpeechRecognizer.ERROR_NO_MATCH || error==SpeechRecognizer.ERROR_SPEECH_TIMEOUT)){
                        onResults(new Bundle());return;
                    }
                    if(assistant && !segments.isEmpty() &&
                       (error==SpeechRecognizer.ERROR_NO_MATCH || error==SpeechRecognizer.ERROR_SPEECH_TIMEOUT)){
                        onEndOfSegmentedSession();return;
                    }
                    if(assistant)android.util.Log.i("VeenaSpeech","Recognition ended, code "+error+", ready "+ready+", retry "+retry+", had partial "+!partial.isEmpty());
                    clearRecognizer();
                    if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY || error == SpeechRecognizer.ERROR_SERVER ||
                            error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED || error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ||
                            error == SpeechRecognizer.ERROR_NETWORK || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT) {
                        call.reject("Speech service unavailable. Try again.", "RETRY_SERVICE");
                        return;
                    }
                    switch (error) {
                        case SpeechRecognizer.ERROR_NO_MATCH:
                        case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                            call.reject("I didn’t catch that. Try saying a song or artist name.", "NO_MATCH");
                            break;
                        case SpeechRecognizer.ERROR_NETWORK:
                        case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                            call.reject("Speech recognition couldn’t connect. Check your connection and try again.");
                            break;
                        default:
                            call.reject("Voice search was interrupted. Try again.");
                    }
                }
            });
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, assistant ? 6 : 4);
            if (assistant) {
                intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 600L);
                intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2050L);
                intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1600L);
                if (android.os.Build.VERSION.SDK_INT >= 33) {
                    if (!retry) {
                        intent.putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION,
                            RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS);
                    }
                    ArrayList<String> hints=
                        new ArrayList<>(java.util.Arrays.asList("Pause","Pause music","Resume","Next song","Previous song","Stop music","गाना रोक दो","पॉज़","Dock Mode", "Open Dock Mode", "Veena",
                            "Auto Queue", "Up Next", "Karaoke", "lyrics", "fullscreen", "sleep timer",
                            "डॉक मोड", "अगला गाना", "पीछे करो", "लिरिक्स दिखाओ", "गाने चलाओ", "सुनना है", "आवाज़ कम करो", "प्लेलिस्ट",
                            "sitar", "सितार", "sarod", "सरोद", "tabla", "तबला", "bansuri", "बांसुरी",
                            "santoor", "संतूर", "tanpura", "तानपुरा", "sarangi", "सारंगी", "ghazal",
                            "ग़ज़ल", "qawwali", "कव्वाली", "raaga", "राग", "bhajan", "भजन"));
                    JSArray extra=call.getArray("hints");
                    if(extra!=null)for(int i=0;i<Math.min(8,extra.length());i++){
                        String hint=extra.optString(i,"").trim();
                        if(!hint.isEmpty() && hint.length()<=60)hints.add(hint);
                    }
                    intent.putStringArrayListExtra(RecognizerIntent.EXTRA_BIASING_STRINGS,hints);
                }
            }
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, call.getString("locale", java.util.Locale.getDefault().toLanguageTag()));
            if (android.os.Build.VERSION.SDK_INT >= 34) {
                if (assistant && !retry) {
                    ArrayList<String> languages = new ArrayList<>(java.util.Arrays.asList("hi-IN", "en-IN"));
                    intent.putStringArrayListExtra(RecognizerIntent.EXTRA_LANGUAGE_DETECTION_ALLOWED_LANGUAGES, languages);
                    intent.putStringArrayListExtra(RecognizerIntent.EXTRA_LANGUAGE_SWITCH_ALLOWED_LANGUAGES, languages);
                }
                if (!assistant || !retry) {
                    intent.putExtra(RecognizerIntent.EXTRA_ENABLE_LANGUAGE_DETECTION, true);
                    intent.putExtra(RecognizerIntent.EXTRA_ENABLE_LANGUAGE_SWITCH, RecognizerIntent.LANGUAGE_SWITCH_BALANCED);
                }
            }
            if(!assistant&&!retry&&android.os.Build.VERSION.SDK_INT>=33){
                try{
                    input=new SearchInput();
                    input.start(intent);
                }catch(java.io.IOException|RuntimeException failed){
                    if(input!=null){input.close();input.mic.release();input=null;}
                    intent.removeExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE);
                }
            }
            recognizer.startListening(intent);
        } catch (RuntimeException error) {
            clearRecognizer();
            call.reject("Couldn’t start your device’s speech recognizer.");
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if(command!=null&&session==call.getInt("session",0))command.finish();
            if (recognizer != null && session == call.getInt("session", 0)) {
                if(input!=null)input.finish();
                recognizer.stopListening();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (session == call.getInt("session", 0)) cancelRecognition();
            call.resolve();
        });
    }

    @Override protected void handleOnPause() {
        cancelRecognition();
    }

    @Override protected void handleOnDestroy() {
        cancelRecognition();
    }

    private void cancelRecognition() {
        PluginCall call = pending;
        clearRecognizer();
        if (call != null) call.reject("Voice search canceled.", "CANCELED");
    }

    private void clearRecognizer() {
        if(command!=null){command.cancel();command=null;}
        if(input!=null){input.close();input=null;}
        pending = null;
        if (recognizer != null) {
            recognizer.destroy();
            recognizer = null;
        }
    }

    private static String firstMatch(Bundle results) {
        ArrayList<String> matches = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        return matches == null || matches.isEmpty() ? "" : matches.get(0).trim();
    }
}
