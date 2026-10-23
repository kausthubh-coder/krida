/**
 * Krida for Windows (desktop/ in this repo): this site in an app window, with mpv playing the picture under the page.
 * The app says it's there with `window.kridaDesktop` and lends Tauri's calls on `window.__TAURI__`; a browser has
 * neither.
 */

/** Each command `mpv.rs` defines and `main.rs` registers, with its arguments. */
export type DesktopCommands = {
  mpv_frame_light: { level: number };
  mpv_load: { url: string; start: number; paused: boolean; aid?: number; title?: string };
  mpv_seek: { time: number };
  mpv_set: { name: string; value: unknown };
  mpv_stop: undefined;
};
export const DESKTOP_COMMANDS = {
  mpv_frame_light: ["level"],
  mpv_load: ["url", "start", "paused", "aid", "title"],
  mpv_seek: ["time"],
  mpv_set: ["name", "value"],
  mpv_stop: [],
} as const satisfies { [C in keyof DesktopCommands]: readonly (keyof NonNullable<DesktopCommands[C]>)[] };

/** The Tauri events the app emits. */
export const DESKTOP_EVENTS = { mpv: true } as const;

/** What `main.rs`'s BRIDGE script puts on `window.kridaDesktop`. */
export type DesktopGlobal = { version: string; home: string; fullscreen: (on: boolean) => Promise<void> };
export const DESKTOP_GLOBAL = { version: true, home: true, fullscreen: true } as const satisfies Record<keyof DesktopGlobal, true>;

export type DesktopApp = {
  core: {
    invoke<T = void, C extends keyof DesktopCommands = keyof DesktopCommands>(
      command: C,
      ...args: DesktopCommands[C] extends undefined ? [] : [DesktopCommands[C]]
    ): Promise<T>;
  };
  event: {
    listen<T>(event: keyof typeof DESKTOP_EVENTS, handler: (event: { payload: T }) => void): Promise<() => void>;
  };
};

declare global {
  interface Window {
    kridaDesktop?: DesktopGlobal;
    __TAURI__?: DesktopApp;
  }
}

/** The app's calls, or null in a browser. */
export const desktopApp = (): DesktopApp | null => (window.kridaDesktop && window.__TAURI__) || null;

/** Whether the app's version, as "major.minor.patch", is `version` or later. False in a browser. */
export function desktopAtLeast(version: string) {
  const have = window.kridaDesktop?.version.split(".").map(Number);
  if (!have) return false;
  const want = version.split(".").map(Number);
  for (let i = 0; i < want.length; i++) {
    const a = have[i] ?? 0;
    if (a !== want[i]) return a > want[i]!;
  }
  return true;
}
