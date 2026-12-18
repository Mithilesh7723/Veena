package com.veena.music;

import org.junit.Test;
import static org.junit.Assert.*;

public class KaraokeMemoryTest {
    @Test public void gatesByDeviceClassAndPhysicalMemory() {
        for (int gb : new int[]{2, 3, 4, 5, 6, 8, 12}) {
            long size = gb * 1_000_000_000L;
            long usable = size - 450_000_000L;
            assertEquals(gb >= 6, KaraokeMemory.supported(size, usable, false, true));
            assertEquals(gb >= 6, KaraokeMemory.supported(0, usable, false, true));
            assertFalse(KaraokeMemory.supported(size, usable, true, true));
            assertFalse(KaraokeMemory.supported(size, usable, false, false));
        }
        assertFalse(KaraokeMemory.supported(0, 0, false, true));
    }
}
