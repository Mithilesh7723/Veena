package com.veena.music;

final class VoiceLevel {
    // Read the active route at execution time. Even an absolute target can only
    // raise the stream one notch, and never past 60% or to its last notch.
    static int target(int min, int max, int current, int requested) {
        int ceiling = min + (int) Math.floor((max - min) * .60);
        return Math.min(requested, Math.max(current, Math.min(current + 1, ceiling)));
    }
}
