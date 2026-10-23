import { useEffect, useSyncExternalStore } from "react";
import { android } from "../platform/android";
import { can } from "../platform/can";

const subscribe = (l: () => void) => {
  document.addEventListener("fullscreenchange", l);
  return () => document.removeEventListener("fullscreenchange", l);
};

export function useFullscreen() {
  return useSyncExternalStore(subscribe, () => !!document.fullscreenElement);
}

/** A phone, held either way: what turns sideways for the picture. Tablets and laptops stay as they're held. */
export const isPhone = () => matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 600;

// lock() is missing from TypeScript's DOM types: only Chromium on Android has it, and only in full screen.
type Lockable = ScreenOrientation & { lock?: (orientation: "landscape") => Promise<void> };

/**
 * Turns a phone sideways, as a streaming app does when you press full screen. Elsewhere, and on iPhones, nothing. A
 * WebView has no lock(), so the Android app holds the phone itself.
 */
export function lockLandscape() {
  if (!isPhone()) return;
  if (android) android.setOrientation("landscape");
  else void (screen.orientation as Lockable | undefined)?.lock?.("landscape").catch(() => {});
}

export function unlockOrientation() {
  android?.setOrientation("any");
  try {
    screen.orientation?.unlock();
  } catch {
    // Never locked, or a browser without the API.
  }
}

/** `landscape` turns a phone sideways once it's full screen; leaving full screen lets it turn freely again. */
export function toggleFullscreen({ landscape = false } = {}) {
  // Refused without a click or key (or by the browser's own settings): nothing to tell anyone, it just stays as it was.
  if (document.fullscreenElement) {
    unlockOrientation();
    void document.exitFullscreen().catch(() => {});
  } else {
    void document.documentElement
      .requestFullscreen({ navigationUI: "hide" })
      .then(() => landscape && lockLandscape())
      .catch(() => {});
  }
}

/** F from anywhere outside the player (which has its own) switches full screen, as it does there. */
export function useFullscreenShortcut() {
  useEffect(() => {
    if (!can.fullscreen()) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== "f") return;
      if (document.querySelector("dialog[open]")) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
      e.preventDefault();
      toggleFullscreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/** Full screen came from pressing Play, so leaving the player leaves it too. */
let forPlayer = false;

/**
 * Pressing Play on a phone goes full screen and turns the phone sideways at once, as Netflix does, while the press
 * still counts as one (browsers only allow full screen from a press). Where that's refused (iPhones), the player
 * turns itself instead (sideways.ts).
 */
export function enterPlayerLandscape() {
  if (!isPhone() || !can.fullscreen() || document.fullscreenElement) return;
  void document.documentElement
    .requestFullscreen({ navigationUI: "hide" })
    .then(() => {
      forPlayer = true;
      lockLandscape();
    })
    .catch(() => {});
}

/** Leaving the player: the phone turns freely again, and full screen that Play started ends. */
export function leavePlayerLandscape() {
  unlockOrientation();
  if (forPlayer && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  forPlayer = false;
}
