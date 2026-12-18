package com.veena.music;

final class KaraokeMemory {
    private KaraokeMemory() {}

    static boolean supported(long advertised, long physical, boolean lowRam, boolean is64Bit) {
        if (lowRam || !is64Bit || physical <= 0) return false;
        // Marketing capacity excludes virtual RAM. Older Android reports only
        // usable physical bytes, so allow headroom for hardware reservations.
        return advertised > 0 ? advertised >= 6_000_000_000L : physical >= 5_500_000_000L;
    }
}
