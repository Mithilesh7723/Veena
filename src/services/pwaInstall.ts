// ============================================================
// VEENA — PWA Desktop & Web Install Service
// Captures beforeinstallprompt to enable 1-click desktop installation
// on Windows, macOS, Linux, and ChromeOS.
// ============================================================

import { Capacitor } from '@capacitor/core';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

class PwaInstallService {
  private deferredPrompt: BeforeInstallPromptEvent | null = null;
  private listeners: Set<(canInstall: boolean) => void> = new Set();
  private installed = false;

  constructor() {
    if (typeof window === 'undefined') return;

    // Check if already in standalone display mode
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true ||
      document.referrer.includes('android-app://');

    this.installed = isStandalone;

    // Listen for install prompt on web browsers
    window.addEventListener('beforeinstallprompt', (e: Event) => {
      // Do not handle if running inside native Android wrapper
      if (Capacitor.isNativePlatform()) return;

      e.preventDefault();
      this.deferredPrompt = e as BeforeInstallPromptEvent;
      this.notifyListeners();
    });

    window.addEventListener('appinstalled', () => {
      this.deferredPrompt = null;
      this.installed = true;
      this.notifyListeners();
    });
  }

  public isNative(): boolean {
    return Capacitor.isNativePlatform();
  }

  public isInstalled(): boolean {
    return this.installed || this.isNative();
  }

  public canInstall(): boolean {
    if (this.isNative() || this.installed) return false;
    return this.deferredPrompt !== null;
  }

  public async promptInstall(): Promise<boolean> {
    if (!this.deferredPrompt) return false;

    try {
      await this.deferredPrompt.prompt();
      const choice = await this.deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        this.installed = true;
        return true;
      }
    } catch (err) {
      console.warn('[PWA] Install prompt failed:', err);
    } finally {
      this.deferredPrompt = null;
      this.notifyListeners();
    }
    return false;
  }

  public subscribe(listener: (canInstall: boolean) => void): () => void {
    this.listeners.add(listener);
    listener(this.canInstall());
    return () => this.listeners.delete(listener);
  }

  private notifyListeners() {
    const available = this.canInstall();
    this.listeners.forEach((fn) => fn(available));
  }
}

export const pwaInstallService = new PwaInstallService();
