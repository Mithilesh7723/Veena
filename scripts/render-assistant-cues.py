"""Render Veena's original short plucked-string motifs as Android PCM resources."""
import math, wave, pathlib, struct
from array import array

rate = 48000
folder = pathlib.Path(__file__).resolve().parents[1] / 'android/app/src/main/res/raw'
folder.mkdir(exist_ok=True)
# Duration, peak, then (attack time, MIDI pitch, relative strength).
scores = {
    'wake': (.32,.32,[(0,62,.8),(.059,69,.72),(.119,76,.55)]),
    'done': (.39,.24,[(0,76,.42),(.068,69,.62),(.14,62,.83)]),
    'miss': (.33,.20,[(0,66,.58),(.102,64,.62)]),
    'off': (.42,.21,[(0,69,.45),(.082,62,.72),(.15,57,.52)]),
    'ready': (.37,.23,[(0,57,.68),(.091,62,.8),(.137,69,.42)])
}
for name,(duration, peak, notes) in scores.items():
    samples = array('d',[0])*round(rate*duration)
    for start, midi, gain in notes:
        freq = 440*2**((midi-69)/12)
        for i in range(round(start*rate),len(samples)):
            t=i/rate-start
            # Soft pitch scoop and paired strings with a slightly detuned sympathetic resonance.
            phase=math.tau*freq*(t-.00084*(1-math.exp(-t/.021)))
            body=math.sin(phase)+.27*math.sin(phase*1.004)+.14*math.sin(phase*.5)
            attack=(.23*math.sin(phase*2.002)+.085*math.sin(phase*3.008))*math.exp(-38*t)
            env=(1-math.exp(-t/.005))**2*math.exp(-12*t)*min(1,(duration-i/rate)/.055)**2
            samples[i]+=gain*env*(body+attack)
    scale=32767*peak/max(map(abs,samples))
    with wave.open(str(folder/('veena_'+name+'.wav')),'wb') as f:
        f.setparams((1,2,rate,0,'NONE',''))
        f.writeframes(struct.pack('<%dh'%len(samples),*(round(v*scale) for v in samples)))
