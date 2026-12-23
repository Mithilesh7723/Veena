package com.veena.music;

final class WakePhrase {
    private WakePhrase() {}

    static boolean matches(String greeting, String name, double greetingScore, double nameScore,
                           double start, double split, double next, double end) {
        boolean hello = "hello".equals(greeting);
        boolean clearPair = greetingScore >= .68 && nameScore >= .46 && greetingScore + nameScore >= 1.30;
        boolean softHello = hello && greetingScore >= .52 && nameScore >= .40
            && greetingScore + nameScore >= 1.17 && split - start >= .15;
        return ("hey".equals(greeting) || "hello".equals(greeting))
            && ("vina".equals(name) || "vena".equals(name))
            && (clearPair || softHello)
            && split - start >= .075 && end - next >= (hello ? .13 : .16)
            && next - split <= (hello ? .60 : .45) && end - start <= 2.1;
    }
}
