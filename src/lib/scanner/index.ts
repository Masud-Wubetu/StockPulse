"use client";

/**
 * Hardware HID Keyboard-Wedge Scanner Burst Listener + 1500ms Debounce (FR-QR-01, FR-QR-02)
 */

export function createDebounceGuard(windowMs = 1500) {
  let lastCode = "";
  let lastTime = 0;
  return (code: string, rapidMode = false): boolean => {
    if (rapidMode) return true;
    const now = Date.now();
    if (code === lastCode && now - lastTime < windowMs) {
      return false;
    }
    lastCode = code;
    lastTime = now;
    return true;
  };
}

export function playScanBeep(ok = true): void {
  try {
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = ok ? 920 : 280;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (ok ? 0.07 : 0.18));
    if (navigator.vibrate) {
      navigator.vibrate(ok ? 35 : [80, 40, 80]);
    }
  } catch {
    // Ignore audio context errors on restricted devices
  }
}

export function attachWedgeListener(
  onCode: (raw: string) => void,
  maxBurstGapMs = 45
): () => void {
  let buffer = "";
  let lastTs = 0;

  const onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable)
    ) {
      return;
    }

    const now = performance.now();
    if (e.key === "Enter") {
      if (buffer.length >= 4 && now - lastTs <= 120) {
        const scanned = buffer.trim();
        buffer = "";
        onCode(scanned);
      } else {
        buffer = "";
      }
      return;
    }

    if (e.key.length === 1) {
      if (now - lastTs > maxBurstGapMs && buffer.length > 0) {
        buffer = "";
      }
      buffer += e.key;
      lastTs = now;
    }
  };

  window.addEventListener("keydown", onKeyDown);
  return () => window.removeEventListener("keydown", onKeyDown);
}
