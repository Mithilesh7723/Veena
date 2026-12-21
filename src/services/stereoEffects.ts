// Compensate for center vocal cuts when AudioWorklet fallback is used.
const centerBands = [
  { frequency: 235, q: .7, gain: -1.75, type: 'lowshelf' },
  { frequency: 390, q: 1.85, gain: -8 },
  { frequency: 710, q: 1.1, gain: -17 },
  { frequency: 1450, q: .98, gain: -20.5 },
  { frequency: 2850, q: 1.16, gain: -16.5 },
  { frequency: 4100, q: 2, gain: -4 },
  { frequency: 5900, q: .7, gain: 5.25, type: 'highshelf' },
] as const;

const sideBands = [
  { frequency: 180, q: .7, gain: -1.5, type: 'lowshelf' },
  { frequency: 6500, q: .7, gain: 3, type: 'highshelf' },
] as const;

const WORKLET_URL = '/worklets/karaoke-dsp-processor.js';
const WORKLET_NAME = 'karaoke-dsp-processor';
const registeredWorklets = new WeakMap<BaseAudioContext, Promise<boolean>>();

function ensureKaraokeDspWorklet(context: BaseAudioContext): Promise<boolean> {
  if (!('audioWorklet' in context) || typeof AudioWorkletNode === 'undefined') {
    return Promise.resolve(false);
  }
  const existing = registeredWorklets.get(context);
  if (existing) return existing;
  const loading = context.audioWorklet
    .addModule(WORKLET_URL)
    .then(() => true)
    .catch(() => false);
  registeredWorklets.set(context, loading);
  return loading;
}

export function createStereoEffects(context: BaseAudioContext, input: AudioNode) {
  // The gain node upmixes mono to dual mono before the discrete splitter.
  const stereo = context.createGain();
  stereo.channelCount = 2;
  stereo.channelCountMode = 'explicit';
  stereo.channelInterpretation = 'speakers';
  const splitter = context.createChannelSplitter(2);
  stereo.connect(splitter);

  const mid = context.createGain();
  mid.gain.value = .5;
  splitter.connect(mid, 0);
  splitter.connect(mid, 1);

  const side = context.createGain();
  side.gain.value = .5;
  const invertRight = context.createGain();
  invertRight.gain.value = -1;
  splitter.connect(side, 0);
  splitter.connect(invertRight, 1);
  invertRight.connect(side);

  function filterChannel(node: AudioNode, bands: readonly {
    frequency: number;
    q: number;
    gain: number;
    type?: BiquadFilterType;
  }[]) {
    let last = node;
    const filters = bands.map(({ frequency, q, gain, type = 'peaking' }) => {
      const filter = context.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      filter.Q.value = q;
      last.connect(filter);
      last = filter;
      return { filter, gain };
    });
    return { last, filters };
  }

  // Fallback M/S EQ path (active only until AudioWorklet attaches)
  const center = filterChannel(mid, centerBands);
  const edges = filterChannel(side, sideBands);
  const eqStage = context.createChannelMerger(2);
  center.last.connect(eqStage, 0, 0);
  center.last.connect(eqStage, 0, 1);
  edges.last.connect(eqStage, 0, 0);
  const invertSide = context.createGain();
  invertSide.gain.value = -1;
  edges.last.connect(invertSide);
  invertSide.connect(eqStage, 0, 1);

  // Clean wide-stage merge feeding the AudioWorklet when ready
  const cleanStage = context.createChannelMerger(2);
  mid.connect(cleanStage, 0, 0);
  mid.connect(cleanStage, 0, 1);
  side.connect(cleanStage, 0, 0);
  const invertCleanSide = context.createGain();
  invertCleanSide.gain.value = -1;
  side.connect(invertCleanSide);
  invertCleanSide.connect(cleanStage, 0, 1);

  const output = context.createGain();
  const bypassGain = context.createGain();
  bypassGain.gain.value = 1;
  input.connect(bypassGain);
  bypassGain.connect(output);

  const widthMix = context.createGain();
  widthMix.gain.value = 0;
  cleanStage.connect(widthMix);
  widthMix.connect(output);

  const eqMixGain = context.createGain();
  eqMixGain.gain.value = 0;
  eqStage.connect(eqMixGain);
  eqMixGain.connect(output);

  let karaokeActive = false;
  let spatialLevel = 0;
  let stereoConnected = false;
  let workletNode: AudioWorkletNode | null = null;
  const workletMixGain = context.createGain();
  workletMixGain.gain.value = 0;
  workletMixGain.connect(output);

  let cleanup: ReturnType<typeof setTimeout> | undefined;
  function retireAfterFade(deadline:number) {
    clearTimeout(cleanup);
    const retire=()=>{
      if(karaokeActive)return;
      if(context.state==='running' && context.currentTime<deadline){
        cleanup=setTimeout(retire,25);
        return;
      }
      const node=workletNode;
      if(node){
        workletNode=null;
        node.onprocessorerror=null;
        node.port.postMessage('retire');
        try {cleanStage.disconnect(node);} catch {}
        node.disconnect();
      }
      // A previous setTargetAtTime can otherwise reapply the vocal cuts.
      applyLegacyEq(false,false);
      if(!spatialLevel&&stereoConnected){
        input.disconnect(stereo);
        stereoConnected=false;
      }
    };
    cleanup=setTimeout(retire,Math.max(0,(deadline-context.currentTime)*1000+15));
  }

  const syncGraphBypass = (smooth: boolean) => {
    const needEffect = karaokeActive || spatialLevel > 0;
    if (needEffect && !stereoConnected) {
      input.connect(stereo);
      stereoConnected = true;
    }
    const useWorklet = karaokeActive && !!workletNode;
    const targetBypass = needEffect ? 0 : 1;
    const targetEq = karaokeActive && !useWorklet ? 1 : 0;
    // Use one audio-clock envelope. All branches sum to unity, even
    // when a width change interrupts a karaoke transition.
    const dur = smooth ? .075 : 0;
    const now = context.currentTime;
    for (const [gain, value] of [
      [bypassGain.gain, targetBypass],
      [eqMixGain.gain, targetEq],
      [widthMix.gain, !karaokeActive && spatialLevel > 0 ? 1 : 0],
      [workletMixGain.gain, useWorklet ? 1 : 0],
    ] as const) {
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(gain.value, now);
      if (dur > 0) gain.linearRampToValueAtTime(value, now + dur);
      else gain.setValueAtTime(value, now);
    }
    if (!karaokeActive) retireAfterFade(now+dur);
  };

  const applyLegacyEq = (enabled: boolean, smooth: boolean) => {
    for (const { filter, gain } of [...center.filters, ...edges.filters]) {
      const level = enabled && !workletNode ? gain : 0;
      filter.gain.cancelScheduledValues(context.currentTime);
      if (smooth) {
        filter.gain.setTargetAtTime(level, context.currentTime, .025);
      } else {
        filter.gain.setValueAtTime(level,context.currentTime);
      }
    }
  };

  let registered=false;
  const attachProcessor=()=>{
    if(!registered||!karaokeActive||workletNode)return;
    try {
      const node = new AudioWorkletNode(context, WORKLET_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      node.onprocessorerror = () => {
        if (workletNode !== node) return;
        workletNode = null;
        node.disconnect();
        try { cleanStage.disconnect(node); } catch {}
        applyLegacyEq(karaokeActive, false);
        syncGraphBypass(false);
      };
      workletNode = node;
      cleanStage.connect(node);
      node.connect(workletMixGain);
    } catch {
      // Fallback EQ branch remains active seamlessly.
    }
  };
  void ensureKaraokeDspWorklet(context).then(ok=>{
    registered=ok;
    if(!ok||!karaokeActive)return;
    attachProcessor();
    if(workletNode){
      applyLegacyEq(false,true);
      syncGraphBypass(true);
    }
  });

  return {
    output,
    setWidth(level: number, smooth = true) {
      if (level === spatialLevel) return;
      const changeRoute = !level !== !spatialLevel;
      spatialLevel = level;
      if (changeRoute && !karaokeActive) syncGraphBypass(smooth);
      const gain = .5 * (1 + (level / 10) * .65);
      if (smooth) side.gain.setTargetAtTime(gain, context.currentTime, .018);
      else side.gain.value = gain;
    },
    setKaraoke(enabled: boolean, smooth = true) {
      karaokeActive = enabled;
      clearTimeout(cleanup);
      if(enabled)attachProcessor();
      applyLegacyEq(enabled,smooth);
      syncGraphBypass(smooth);
    },
  };
}
