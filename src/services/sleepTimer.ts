type SleepTimerOption = 15 | 30 | 45 | 60 | 'end_of_track' | null;

class SleepTimerService {
  private option: SleepTimerOption = null;
  private targetTimestamp: number | null = null;
  private timerId: number | null = null;
  private onTriggerCallback: (() => void) | null = null;
  private listeners: Set<(remainingSeconds: number | null, option: SleepTimerOption) => void> = new Set();

  setTriggerCallback(cb: () => void) {
    this.onTriggerCallback = cb;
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

  setTimer(opt: SleepTimerOption) {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }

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

    const durationMs = opt * 60 * 1000;
    this.targetTimestamp = Date.now() + durationMs;
    this.notify();

    this.timerId = window.setInterval(() => {
      const rem = this.getRemainingSeconds();
      if (rem !== null && rem <= 0) {
        this.clearTimer();
        if (this.onTriggerCallback) {
          this.onTriggerCallback();
        }
      } else {
        this.notify();
      }
    }, 1000);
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
    this.notify();
  }
}

export const sleepTimerService = new SleepTimerService();
export type { SleepTimerOption };
