// Compensate for the overlapping vocal cuts at the edges of the center band.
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

  // Tame bass on both paths and cut vocal mids only in the center.
  const center = filterChannel(mid, centerBands);
  const edges = filterChannel(side, sideBands);
  const output = context.createChannelMerger(2);
  center.last.connect(output, 0, 0);
  center.last.connect(output, 0, 1);
  edges.last.connect(output, 0, 0);
  const invertSide = context.createGain();
  invertSide.gain.value = -1;
  edges.last.connect(invertSide);
  invertSide.connect(output, 0, 1);
  input.connect(stereo);

  return {
    output,
    setWidth(level: number, smooth = true) {
      const gain = .5 * (1 + (level / 10) * 1.6);
      if (smooth) side.gain.setTargetAtTime(gain, context.currentTime, .018);
      else side.gain.value = gain;
    },
    setKaraoke(enabled: boolean, smooth = true) {
      for (const { filter, gain } of [...center.filters, ...edges.filters]) {
        const level = enabled ? gain : 0;
        if (smooth) {
          filter.gain.cancelScheduledValues(context.currentTime);
          filter.gain.setTargetAtTime(level, context.currentTime, .025);
        } else {
          filter.gain.value = level;
        }
      }
    },
  };
}
