import { useSyncExternalStore } from "react";
import { STORAGE } from "../data/storageKeys";

/**
 * Solid surfaces: glass becomes the plain overlay colour, for anyone who finds it hard to read or wants the GPU
 * back. Browsers only offer prefers-reduced-transparency in Chromium, so Krida has its own switch. It's kept per
 * device, because it's about the screen and the machine, not the profile.
 */
const KEY = STORAGE.surfaces;
const listeners = new Set<() => void>();

const read = () => {
  try {
    return localStorage.getItem(KEY) === "solid";
  } catch {
    return false;
  }
};

/** Applies the saved choice to the page. Call once at startup. */
export function applySurfaces() {
  document.documentElement.dataset.surfaces = read() ? "solid" : "glass";
}

export function useSolidSurfaces() {
  const solid = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    read,
  );
  const set = (next: boolean) => {
    try {
      localStorage.setItem(KEY, next ? "solid" : "glass");
    } catch {
      // Private mode: the choice lasts for this visit.
    }
    document.documentElement.dataset.surfaces = next ? "solid" : "glass";
    listeners.forEach((l) => l());
  };
  return [solid, set] as const;
}
