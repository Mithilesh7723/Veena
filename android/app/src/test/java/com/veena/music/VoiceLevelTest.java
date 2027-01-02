package com.veena.music;

import static org.junit.Assert.assertEquals;
import org.junit.Test;

public class VoiceLevelTest {
    @Test public void explicitPercentagesUseRouteSteps() {
        assertEquals(25, VoiceLevel.percent(0,100,4,25,false));
        assertEquals(45, VoiceLevel.percent(0,100,20,25,true));
        assertEquals(15, VoiceLevel.percent(0,100,40,-25,true));
        assertEquals(60, VoiceLevel.percent(0,100,50,25,true));
        assertEquals(80, VoiceLevel.percent(0,100,80,25,true));
        assertEquals(4, VoiceLevel.percent(0,15,1,25,false));
        assertEquals(1, VoiceLevel.percent(1,16,2,-25,true));
    }
    @Test public void neverJumpOrRaiseAboveCeiling() {
        for (int min : new int[]{0, 1, 3}) {
            for (int max : new int[]{5, 7, 10, 15, 25, 30, 100, 150}) {
                for (int current = min; current <= max; current++) {
                    for (int request = min; request <= max; request++) {
                        boolean canRaise = 5 * (current + 1 - min) <= 3 * (max - min);
                        int expected = request <= current ? request : current + (canRaise ? 1 : 0);
                        assertEquals(expected, VoiceLevel.target(min, max, current, request));
                    }
                }
            }
        }
    }
}
