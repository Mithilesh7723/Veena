package com.veena.music;

import static org.junit.Assert.*;
import org.junit.Test;

public class WakePhraseTest {
    @Test public void acceptsBothGreetingsAndPronunciations() {
        for (String greeting : new String[]{"hey","hello"})
            for (String name : new String[]{"vina","vena"})
                assertTrue(WakePhrase.matches(greeting,name,.95,.57,0,.25,.30,.72));
    }

    @Test public void toleratesSoftHelloButRequiresTheName() {
        assertTrue(WakePhrase.matches("hello","vina",.61,.63,0,.25,.30,.75));
        assertTrue(WakePhrase.matches("hello","vena",.95,.42,0,.26,.80,.95));
        assertFalse(WakePhrase.matches("hello","vina",.54,.42,0,.25,.30,.75));
        assertFalse(WakePhrase.matches("hello","everyone",1,1,0,.25,.30,.75));
        assertFalse(WakePhrase.matches("hello","vina",1,.3,0,.25,.30,.75));
        assertFalse(WakePhrase.matches("hello","vina",1,1,0,.25,.95,1.5));
    }

    @Test public void rejectsLookalikesAndUncertainSpeech() {
        for (String name : new String[]{"nina","tina","google","there","[unk]",""})
            assertFalse(WakePhrase.matches("hey",name,1,1,0,.25,.30,.72));
        assertFalse(WakePhrase.matches("hey","vina",1,.32,0,.25,.30,.72));
        assertFalse(WakePhrase.matches("hey","vina",.5,1,0,.25,.30,.72));
        assertFalse(WakePhrase.matches("hey","vina",1,1,0,.25,1.0,1.5));
        assertFalse(WakePhrase.matches("hey","vina",1,1,0,.25,.30,.39));
    }
}
