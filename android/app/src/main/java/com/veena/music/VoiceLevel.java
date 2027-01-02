package com.veena.music;

final class VoiceLevel {
    // Explicit amounts use the current output route, including Bluetooth.
    static int percent(int min, int max, int current, int amount, boolean relative) {
        int range = max - min;
        int steps = (int) Math.round(range * Math.abs((double) amount) / 100);
        int requested = relative ? current + Integer.signum(amount) * steps : min + steps;
        int ceiling = min + (int) Math.floor(range * .60);
        return Math.max(min, Math.min(requested, Math.max(current, ceiling)));
    }

    // Unspecified requests can only
    // raise the stream one notch, and never past 60% or to its last notch.
    static int target(int min, int max, int current, int requested) {
        int ceiling = min + (int) Math.floor((max - min) * .60);
        return Math.min(requested, Math.max(current, Math.min(current + 1, ceiling)));
    }
}
