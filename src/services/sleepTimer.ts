type SleepTimerOption = number | 'end_of_track' | null;

const FADE_DURATION_SEC = 8;

class SleepTimerService {
  private option: SleepTimerOption = null;
  private targetTimestamp: number | null = null;
  private timerId: number | null = null;
  private onTriggerCallback: (() => void) | null = null;
  private onFadeCallback: ((factor: number) => void) | null = null;
  private fadeEnabled = true;
  private listeners: Set<(remainingSeconds: number | null, option: SleepTimerOption) => void> = new Set();

  setTriggerCallback(cb: () => void) {
    this.onTriggerCallback = cb;
  }

  setFadeCallback(cb: (factor: number) => void) {
    this.onFadeCallback = cb;
  }

  isFadeEnabled(): boolean {
    return this.fadeEnabled;
  }

  setFadeEnabled(enabled: boolean) {
    this.fadeEnabled = !!enabled;
    try { localStorage.setItem('veena_sleep_fade_enabled', String(this.fadeEnabled)); } catch {}
    if (!this.fadeEnabled) {
      this.onFadeCallback?.(1);
    }
    this.notify();
  }

  subscribe(listener: (remainingSeconds: number | null, option: SleepTimerOption) => void) {
    this.listeners.add(listener);
    listener(this.getRemainingSeconds(), this.option);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    const rem = this.getRemainingSeconds();
    this.listeners.forEach((l) => l(rem, this.option));
  }

  getRemainingSeconds(): number | null {
    if (this.option === 'end_of_track') return -1;
    if (!this.targetTimestamp) return null;
    const diff = Math.max(0, Math.ceil((this.targetTimestamp - Date.now()) / 1000));
    return diff;
  }

  getOption(): SleepTimerOption {
    return this.option;
  }

  private updateFadeForRemainingMs(remMs: number) {
    if (!this.fadeEnabled || !this.onFadeCallback) return;
    const fadeWindowMs = FADE_DURATION_SEC * 1000;
    if (remMs <= fadeWindowMs && remMs > 0) {
      const factor = Math.max(0.02, remMs / fadeWindowMs);
      this.onFadeCallback(factor);
    } else if (remMs > fadeWindowMs) {
      this.onFadeCallback(1);
    }
  }

  setTimer(opt: SleepTimerOption) {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }

    this.onFadeCallback?.(1);
    this.option = opt;

    if (opt === null) {
      this.targetTimestamp = null;
      this.notify();
      return;
    }

    if (opt === 'end_of_track') {
      this.targetTimestamp = null;
      this.notify();
      return;
    }

    const mins = Math.max(1, Math.min(180, Math.round(Number(opt) || 15)));
    this.option = mins;
    const durationMs = mins * 60 * 1000;
    this.targetTimestamp = Date.now() + durationMs;
    this.notify();

    this.timerId = window.setInterval(() => {
      if (!this.targetTimestamp) return;
      const remMs = this.targetTimestamp - Date.now();
      if (remMs <= 0) {
        this.clearTimer();
        if (this.onTriggerCallback) {
          this.onTriggerCallback();
        }
      } else {
        this.updateFadeForRemainingMs(remMs);
        this.notify();
      }
    }, 250);
  }

  extendTimer(extraMinutes = 5) {
    if (typeof this.option !== 'number' || !this.targetTimestamp) return;
    const extraMs = Math.max(1, extraMinutes) * 60 * 1000;
    this.targetTimestamp = Math.max(Date.now(), this.targetTimestamp) + extraMs;
    this.option = Math.min(180, Math.ceil((this.targetTimestamp - Date.now()) / 60000));
    this.onFadeCallback?.(1);
    this.notify();
  }

  onTrackEnded(): boolean {
    if (this.option === 'end_of_track') {
      this.clearTimer();
      if (this.onTriggerCallback) {
        this.onTriggerCallback();
      }
      return true;
    }
    return false;
  }

  clearTimer() {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    this.option = null;
    this.targetTimestamp = null;
    this.onFadeCallback?.(1);
    this.notify();
  }
}

export const sleepTimerService = new SleepTimerService();
export type { SleepTimerOption };
