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
        if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
            call.reject("This device has no speech recognition service.");
            return;
        }
        session = call.getInt("session", 0);
        pending = call;
        try {
            recognizer = !call.getBoolean("fallback", false) && android.os.Build.VERSION.SDK_INT >= 31
                    && SpeechRecognizer.isOnDeviceRecognitionAvailable(getContext())
                    ? SpeechRecognizer.createOnDeviceSpeechRecognizer(getContext())
                    : SpeechRecognizer.createSpeechRecognizer(getContext());
            recognizer.setRecognitionListener(new RecognitionListener() {
                private long lastLevel;

                private void emit(String phase, String transcript, double level) {
                    if (pending != call) return;
                    JSObject event = new JSObject();
                    event.put("session", session);
                    event.put("phase", phase);
                    if (transcript != null) event.put("transcript", transcript);
                    if (level >= 0) event.put("level", level);
                    notifyListeners("speech", event);
                }

                @Override public void onReadyForSpeech(Bundle params) { emit("listening", null, -1); }
                @Override public void onBeginningOfSpeech() { emit("listening", null, -1); }
                @Override public void onEndOfSpeech() { emit("processing", null, -1); }
                @Override public void onBufferReceived(byte[] buffer) {}
                @Override public void onEvent(int eventType, Bundle params) {}

                @Override public void onRmsChanged(float rms) {
                    long now = SystemClock.elapsedRealtime();
                    if (now - lastLevel < 44) return;
                    lastLevel = now;
                    emit("level", null, Math.max(0, Math.min(1, (rms + 2) / 12)));
                }

                @Override public void onPartialResults(Bundle results) {
                    emit("transcript", firstMatch(results), -1);
                }

                @Override public void onResults(Bundle results) {
                    if (pending != call) return;
                    String text = firstMatch(results);
                    clearRecognizer();
                    if (text.isEmpty()) {
                        call.reject("I didn’t catch that. Try saying a song or artist name.", "NO_MATCH");
                        return;
                    }
                    JSObject result = new JSObject();
                    result.put("text", text);
                    ArrayList<String> alternatives = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    if (alternatives != null) result.put("alternatives", new JSArray(alternatives));
                    call.resolve(result);
                }

                @Override public void onError(int error) {
                    if (pending != call) return;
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
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 4);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, call.getString("locale", java.util.Locale.getDefault().toLanguageTag()));
            if (android.os.Build.VERSION.SDK_INT >= 34) {
                intent.putExtra(RecognizerIntent.EXTRA_ENABLE_LANGUAGE_DETECTION, true);
                intent.putExtra(RecognizerIntent.EXTRA_ENABLE_LANGUAGE_SWITCH, RecognizerIntent.LANGUAGE_SWITCH_BALANCED);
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
            if (recognizer != null && session == call.getInt("session", 0)) recognizer.stopListening();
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
