import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { Capacitor } from '@capacitor/core';
import { NativeMediaNotification as MediaNotification } from './mediaNotification';

// Preference Management: Persisted in localStorage
export function isHapticsEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return localStorage.getItem('veena_haptics_enabled') !== 'false';
  } catch {
    return true;
  }
}

export function setHapticsEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem('veena_haptics_enabled', String(enabled));
    window.dispatchEvent(new CustomEvent('veena_haptics_changed', { detail: { enabled } }));
  } catch {}
}

// Web Audio subtle mechanical click synthesizer for desktop/browsers
let audioCtx: AudioContext | null = null;

export function playVoiceSearchCue(volume: number) {
  if (volume <= 0) return;
  try {
    const context = audioCtx ??= new AudioContext();
    if (context.state === 'suspended') void context.resume().catch(() => {});
    const now = context.currentTime;
    // A short rising fifth with rounded attacks and a quiet tail.
    for (const [delay, frequency, peak] of [[0, 440, .15], [.105, 659.25, .105]]) {
      const tone = context.createOscillator();
      const envelope = context.createGain();
      const start = now + delay;
      tone.frequency.value = frequency;
      envelope.gain.setValueAtTime(0, start);
      envelope.gain.linearRampToValueAtTime(peak * volume, start + .026);
      envelope.gain.exponentialRampToValueAtTime(.0001, start + .35);
      tone.connect(envelope).connect(context.destination);
      tone.onended = () => {
        tone.disconnect();
        envelope.disconnect();
      };
      tone.start(start);
      tone.stop(start + .36);
    }
  } catch {
    // Voice input remains available when Web Audio is unavailable.
  }
}

function playMechanicalTick(freq = 900, duration = 0.008, vol = 0.04) {
  if (!isHapticsEnabled()) return;
  try {
    if (!audioCtx) {
      const AudioCtxClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtxClass) {
        audioCtx = new AudioCtxClass();
      }
    }
    if (!audioCtx || audioCtx.state === 'suspended') {
      audioCtx?.resume().catch(() => {});
      return;
    }
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);

    gain.gain.setValueAtTime(vol, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + duration);

    osc.connect(gain);
    gain.connect(audioCtx.destination);

    osc.start();
    osc.stop(audioCtx.currentTime + duration);
  } catch {}
}

let lastVibeTime = 0;
let lastExplicitHapticTime = 0;
const VIBE_DEBOUNCE_MS = 35;

export async function hapticLight(): Promise<void> {
  if (!isHapticsEnabled()) return;
  const now = Date.now();
  lastExplicitHapticTime = now;
  if (now - lastVibeTime < VIBE_DEBOUNCE_MS) return;
  lastVibeTime = now;

  // 1. On Android / Native: Use native KEYBOARD_TAP (instant ~5ms hardware linear click, NO motor buzz)
  if (Capacitor.isNativePlatform()) {
    try {
      await MediaNotification.performTick({ type: 3 }); // 3 = KEYBOARD_TAP
      return;
    } catch {
      Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    }
  }

  // 2. Desktop / Browser: Subtle acoustic mechanical tick
  playMechanicalTick(950, 0.006, 0.025);
}

/**
 * Ultra-subtle mechanical tick specifically for numeric keypads and PIN entry.
 * Uses Android CLOCK_TICK (type 4) for an instantaneous ~2ms non-intrusive click.
 */
export async function hapticKeyTick(): Promise<void> {
  if (!isHapticsEnabled()) return;
  const now = Date.now();
  lastExplicitHapticTime = now;
  if (now - lastVibeTime < 20) return;
  lastVibeTime = now;

  if (Capacitor.isNativePlatform()) {
    try {
      await MediaNotification.performTick({ type: 4 }); // 4 = CLOCK_TICK
      return;
    } catch {
      Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    }
  }

  playMechanicalTick(1100, 0.005, 0.02);
}

export async function hapticMedium(): Promise<void> {
  if (!isHapticsEnabled()) return;
  const now = Date.now();
  lastExplicitHapticTime = now;
  if (now - lastVibeTime < VIBE_DEBOUNCE_MS) return;
  lastVibeTime = now;

  if (Capacitor.isNativePlatform()) {
    try {
      await MediaNotification.performTick({ type: 1 }); // 1 = VIRTUAL_KEY
      return;
    } catch {
      Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
    }
  }

  playMechanicalTick(750, 0.010, 0.045);
}

export async function hapticHeavy(): Promise<void> {
  if (!isHapticsEnabled()) return;
  const now = Date.now();
  lastExplicitHapticTime = now;
  if (now - lastVibeTime < VIBE_DEBOUNCE_MS) return;
  lastVibeTime = now;

  if (Capacitor.isNativePlatform()) {
    try {
      await MediaNotification.performTick({ type: 0 }); // 0 = LONG_PRESS
      return;
    } catch {
      Haptics.impact({ style: ImpactStyle.Heavy }).catch(() => {});
    }
  }

  playMechanicalTick(550, 0.014, 0.06);
}

export async function hapticSelection(): Promise<void> {
  return hapticLight();
}

export async function hapticSuccess(): Promise<void> {
  if (!isHapticsEnabled()) return;
  const now = Date.now();
  lastExplicitHapticTime = now;
  lastVibeTime = now;

  if (Capacitor.isNativePlatform()) {
    try {
      await MediaNotification.performTick({ type: 3 });
      setTimeout(() => {
        MediaNotification.performTick({ type: 3 }).catch(() => {});
      }, 70);
      return;
    } catch {
      Haptics.notification({ type: NotificationType.Success }).catch(() => {});
    }
  }

  playMechanicalTick(1200, 0.012, 0.05);
}

export async function hapticError(): Promise<void> {
  if (!isHapticsEnabled()) return;
  const now = Date.now();
  lastExplicitHapticTime = now;
  lastVibeTime = now;

  if (Capacitor.isNativePlatform()) {
    try {
      await MediaNotification.performTick({ type: 1 });
      setTimeout(() => {
        MediaNotification.performTick({ type: 1 }).catch(() => {});
      }, 100);
      return;
    } catch {
      Haptics.notification({ type: NotificationType.Error }).catch(() => {});
    }
  }

  playMechanicalTick(350, 0.025, 0.07);
}

export async function hapticImpact(style: 'light' | 'medium' | 'heavy' = 'light'): Promise<void> {
  if (style === 'heavy') return hapticHeavy();
  if (style === 'medium') return hapticMedium();
  return hapticLight();
}

const milestoneTrackers = new Map<string, number>();

/**
 * Discrete Milestone Haptic Engine:
 * Scales intensity dynamically as value increases (low -> high):
 * - Boundary (min or max reached): CONFIRM (16) hardware click
 * - Low range (0% - 30%): CLOCK_TICK (4) ultra-subtle mechanical click
 * - Mid range (31% - 70%): KEYBOARD_TAP (3) crisp tactile tap
 * - High range (71% - 100%): CONTEXT_CLICK (6) solid punchy tick
 *
 * Fires strictly when transitioning between milestone intervals (e.g., every 5% for volume).
 */
export async function hapticMilestone(
  currentVal: number,
  min: number,
  max: number,
  stepSize: number,
  trackerKey: string
): Promise<void> {
  if (!isHapticsEnabled()) return;

  const clamped = Math.max(min, Math.min(max, currentVal));
  const currentMilestone = Math.round((clamped - min) / stepSize);
  const lastMilestone = milestoneTrackers.get(trackerKey);

  if (lastMilestone === undefined) {
    milestoneTrackers.set(trackerKey, currentMilestone);
    return;
  }

  if (currentMilestone === lastMilestone) {
    return;
  }

  milestoneTrackers.set(trackerKey, currentMilestone);

  const range = max - min;
  const ratio = range > 0 ? (clamped - min) / range : 0;

  if (Capacitor.isNativePlatform()) {
    try {
      let tickType: number;
      if (clamped <= min || clamped >= max) {
        tickType = 16; // CONFIRM
      } else if (ratio <= 0.30) {
        tickType = 4; // CLOCK_TICK
      } else if (ratio <= 0.70) {
        tickType = 3; // KEYBOARD_TAP
      } else {
        tickType = 6; // CONTEXT_CLICK
      }
      await MediaNotification.performTick({ type: tickType });
      return;
    } catch {
      Haptics.impact({ style: ratio > 0.7 ? ImpactStyle.Medium : ImpactStyle.Light }).catch(() => {});
      return;
    }
  }

  // Desktop / Browser Web Audio dynamic acoustic tick
  const freq = 750 + Math.round(ratio * 450); // 750Hz to 1200Hz
  const vol = 0.02 + ratio * 0.035;
  playMechanicalTick(freq, 0.007, vol);
}

export function resetMilestone(trackerKey: string): void {
  milestoneTrackers.delete(trackerKey);
}

/**
 * Universal Haptic Engine:
 * - Touch & click aware: Never vibrates on scrolling or dragging!
 * - Overscroll / page end haptic bump
 * - Slider scrubbing ticks
 * - Controlled by user toggle in Profile menu
 */
let isGlobalHapticsInitialized = false;

export function initGlobalHaptics(): void {
  if (isGlobalHapticsInitialized || typeof window === 'undefined') return;
  isGlobalHapticsInitialized = true;

  let touchStartX = 0;
  let touchStartY = 0;
  let touchStartTime = 0;
  let touchMoved = false;
  let activeInteractiveEl: HTMLElement | null = null;
  let lastTapHapticTime = 0;

  function findInteractiveElement(target: HTMLElement | null): HTMLElement | null {
    if (!target) return null;
    if (target.closest('[data-no-global-haptic="true"]')) return null;
    const interactive = target.closest<HTMLElement>(
      'button, [role="button"], a, input[type="checkbox"], input[type="radio"], input[type="button"], input[type="submit"], [data-haptic], .cursor-pointer'
    );
    if (interactive) {
      if (
        (interactive as HTMLButtonElement).disabled ||
        interactive.getAttribute('aria-disabled') === 'true' ||
        interactive.getAttribute('data-no-global-haptic') === 'true' ||
        (interactive.tagName === 'INPUT' && (interactive as HTMLInputElement).type === 'text')
      ) {
        return null;
      }
      return interactive;
    }
    return null;
  }

  function triggerElementHaptic(el: HTMLElement) {
    if (!isHapticsEnabled()) return;
    // Skip global fallback haptic when component already fired its own explicit haptic on this gesture
    if (Date.now() - lastExplicitHapticTime < 160) return;
    const customStyle = el.getAttribute('data-haptic');
    if (customStyle === 'heavy') {
      hapticHeavy();
    } else if (customStyle === 'medium') {
      hapticMedium();
    } else if (customStyle === 'success') {
      hapticSuccess();
    } else {
      hapticLight();
    }
  }

  // 1. Touch start: capture candidate element without vibrating (prevents buzzing when touching to scroll)
  window.addEventListener(
    'pointerdown',
    (e: PointerEvent) => {
      touchStartX = e.clientX;
      touchStartY = e.clientY;
      touchStartTime = Date.now();
      touchMoved = false;
      activeInteractiveEl = findInteractiveElement(e.target as HTMLElement);
    },
    { passive: true, capture: true }
  );

  // 2. Touch move: if finger moves > 8px, it is a scroll or drag gesture -> cancel haptic
  window.addEventListener(
    'pointermove',
    (e: PointerEvent) => {
      if (!touchMoved) {
        const dx = Math.abs(e.clientX - touchStartX);
        const dy = Math.abs(e.clientY - touchStartY);
        if (dx > 8 || dy > 8) {
          touchMoved = true;
          activeInteractiveEl = null;
        }
      }
    },
    { passive: true, capture: true }
  );

  // 3. Touch cancel: WebView handled scroll
  window.addEventListener(
    'pointercancel',
    () => {
      touchMoved = true;
      activeInteractiveEl = null;
    },
    { passive: true, capture: true }
  );

  // 4. Pointer up: trigger haptic only if finger did NOT move (deliberate tap)
  window.addEventListener(
    'pointerup',
    () => {
      if (!touchMoved && activeInteractiveEl && Date.now() - touchStartTime < 800) {
        lastTapHapticTime = Date.now();
        triggerElementHaptic(activeInteractiveEl);
      }
      activeInteractiveEl = null;
      touchMoved = false;
    },
    { passive: true, capture: true }
  );

  // 5. Desktop click or keyboard Enter fallback
  window.addEventListener(
    'click',
    (e: MouseEvent) => {
      if (Date.now() - lastTapHapticTime < 150) return;
      const el = findInteractiveElement(e.target as HTMLElement);
      if (el) {
        triggerElementHaptic(el);
      }
    },
    { passive: true, capture: true }
  );

  // 6. Discrete milestone mechanical ticks when scrubbing range sliders (5% increments)
  window.addEventListener(
    'input',
    (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target && target.tagName === 'INPUT' && (target as HTMLInputElement).type === 'range') {
        const rangeEl = target as HTMLInputElement;
        if (rangeEl.getAttribute('data-no-global-haptic') === 'true') {
          return;
        }
        const min = parseFloat(rangeEl.min) || 0;
        const max = parseFloat(rangeEl.max) || 100;
        const val = parseFloat(rangeEl.value) || 0;
        const step = (max - min) * 0.05; // 5% milestone tick
        const id = rangeEl.id || rangeEl.name || rangeEl.getAttribute('aria-label') || 'slider';
        hapticMilestone(val, min, max, step, `input_range_${id}`);
      }
    },
    { passive: true, capture: true }
  );

  // 7. Instant Overscroll & Page End Tactile Bumps with cached scroll bounds
  // Measures scrollHeight/clientHeight at most once per gesture (~600ms TTL) so 120Hz scroll frames only read scrollTop.
  interface ScrollBoundaryState {
    atTop: boolean;
    atBottom: boolean;
    lastEdgeTime: number;
    maxScroll: number;
    measuredAt: number;
  }
  const scrollStates = new WeakMap<Element, ScrollBoundaryState>();
  const pendingScrollTargets = new Set<Element>();
  let scrollRafId: number | null = null;
  let lastGlobalEdgeHaptic = 0;

  const checkScrollEdge = (target: Element, forceMeasure = false) => {
    if (!isHapticsEnabled()) return;

    const now = Date.now();
    const isDoc = target === document.documentElement || target === document.body;
    const scrollTop = isDoc ? (window.scrollY || document.documentElement.scrollTop) : target.scrollTop;

    let state = scrollStates.get(target);
    if (!state || forceMeasure || now - state.measuredAt > 600) {
      const scrollHeight = isDoc ? document.documentElement.scrollHeight : target.scrollHeight;
      const clientHeight = isDoc ? window.innerHeight : target.clientHeight;
      const maxScroll = Math.max(0, scrollHeight - clientHeight);
      if (!state) {
        state = {
          atTop: scrollTop <= 3,
          atBottom: maxScroll > 40 ? scrollTop >= maxScroll - 6 : true,
          lastEdgeTime: 0,
          maxScroll,
          measuredAt: now,
        };
        scrollStates.set(target, state);
        return;
      }
      state.maxScroll = maxScroll;
      state.measuredAt = now;
    }

    // Only monitor elements with meaningful scrollable room (> 40px)
    if (state.maxScroll <= 40) return;

    const isAtTop = scrollTop <= 3;
    const isAtBottom = scrollTop >= state.maxScroll - 6;

    // Hit top edge of page or container immediately
    if (isAtTop) {
      if (!state.atTop && now - state.lastEdgeTime > 320 && now - lastGlobalEdgeHaptic > 320) {
        state.atTop = true;
        state.lastEdgeTime = now;
        lastGlobalEdgeHaptic = now;
        hapticLight();
      }
    } else if (scrollTop > 20) {
      state.atTop = false;
    }

    // Hit bottom edge of page or container immediately
    if (isAtBottom) {
      if (!state.atBottom && now - state.lastEdgeTime > 320 && now - lastGlobalEdgeHaptic > 320) {
        state.atBottom = true;
        state.lastEdgeTime = now;
        lastGlobalEdgeHaptic = now;
        hapticLight();
      }
    } else if (scrollTop < state.maxScroll - 20) {
      state.atBottom = false;
    }
  };

  (window as Window).addEventListener(
    'scroll',
    (e: Event) => {
      if (!isHapticsEnabled()) return;
      const target = (e.target === document ? document.documentElement : e.target) as Element;
      if (!target || !(target instanceof HTMLElement || target === document.documentElement)) return;
      pendingScrollTargets.add(target);
      if (scrollRafId === null) {
        scrollRafId = window.requestAnimationFrame(() => {
          scrollRafId = null;
          pendingScrollTargets.forEach((el) => checkScrollEdge(el, false));
          pendingScrollTargets.clear();
        });
      }
    },
    { passive: true, capture: true }
  );

  if ('onscrollend' in window) {
    (window as Window).addEventListener(
      'scrollend',
      (e: Event) => {
        if (!isHapticsEnabled()) return;
        const target = (e.target === document ? document.documentElement : e.target) as Element;
        if (!target || !(target instanceof HTMLElement || target === document.documentElement)) return;
        checkScrollEdge(target, true);
      },
      { passive: true, capture: true }
    );
  }
}

// Auto-initialize when module is loaded in browser/WebView environment
if (typeof window !== 'undefined') {
  initGlobalHaptics();
}


export async function hapticVolumeTick(level: number): Promise<void> {
  // 1 tick per 10% slide; intensity scales with volume level
  if (!isHapticsEnabled()) return;
  const clamped = Math.max(0, Math.min(1, level));
  const style = clamped < 0.33 ? ImpactStyle.Light : clamped < 0.66 ? ImpactStyle.Medium : ImpactStyle.Heavy;
  try {
    if (Capacitor.isNativePlatform()) {
      await Haptics.impact({ style });
    } else {
      playMechanicalTick(700 + clamped * 600, 0.006, 0.02 + clamped * 0.04);
    }
  } catch {}
}

export async function hapticEQTtick(): Promise<void> {
  // Premium soft tick per 10% slide, no jitter
  if (!isHapticsEnabled()) return;
  try {
    if (Capacitor.isNativePlatform()) {
      await Haptics.impact({ style: ImpactStyle.Light });
    } else {
      playMechanicalTick(1100, 0.004, 0.018);
    }
  } catch {}
}
