/// <reference types="vite/client" />
import { describe, expect, test } from "vitest";
import bridgeKt from "../android/app/src/main/java/tv/krida/app/Bridge.kt?raw";
import mainActivityKt from "../android/app/src/main/java/tv/krida/app/MainActivity.kt?raw";
import mainRs from "../desktop/src-tauri/src/main.rs?raw";
import mpvRs from "../desktop/src-tauri/src/mpv.rs?raw";
import bridgeMd from "../docs/bridge.md?raw";
import { ANDROID_EVENT, ANDROID_EVENTS, ANDROID_METHODS, ANDROID_PAGE_HOOKS } from "../src/platform/android";
import { DESKTOP_COMMANDS, DESKTOP_EVENTS, DESKTOP_GLOBAL } from "../src/platform/desktop";

const all = (source: string, pattern: RegExp) => [...source.matchAll(pattern)].map((m) => m[1]!);
const sorted = (names: Iterable<string>) => [...new Set(names)].sort();

const SHIPPED_ANDROID_METHODS = [
  "canPictureInPicture", "enterPictureInPicture", "getBrightness", "getVolume", "haptic", "insets", "resetBrightness",
  "setBrightness", "setOrientation", "setPlayer", "setPlaying", "setVideoSize", "setVolume", "version",
];

describe("Android: Bridge.kt and MainActivity.kt against src/platform/android.ts", () => {
  const kotlinMethods = sorted(all(bridgeKt, /@JavascriptInterface\s+fun (\w+)\(/g));

  test("every method Bridge.kt offers is the one the page's type names", () => {
    expect(kotlinMethods).toEqual(sorted(Object.keys(ANDROID_METHODS)));
  });

  test("no method an installed app has is removed or renamed", () => {
    expect(SHIPPED_ANDROID_METHODS.filter((m) => !kotlinMethods.includes(m))).toEqual([]);
  });

  test("the events MainActivity emits are the ones the page handles", () => {
    expect(sorted(all(mainActivityKt, /\bemit\("(\w+)"/g))).toEqual(sorted(Object.keys(ANDROID_EVENTS)));
    expect(all(mainActivityKt, /new CustomEvent\('([\w-]+)'/g)).toEqual([ANDROID_EVENT]);
  });

  test("the page hooks MainActivity calls are the ones the page sets", () => {
    expect(sorted(all(mainActivityKt, /window\.(krida\w+)/g))).toEqual(sorted(ANDROID_PAGE_HOOKS));
  });
});

describe("Windows: main.rs and mpv.rs against src/platform/desktop.ts", () => {
  test("the registered commands are the ones the page can invoke", () => {
    const registered = /generate_handler!\[([^\]]*)\]/.exec(mainRs)![1]!.split(",").map((c) => c.trim().replace(/^mpv::/, ""));
    expect(sorted(registered)).toEqual(sorted(Object.keys(DESKTOP_COMMANDS)));
  });

  test("each command takes the arguments the page sends", () => {
    const commands = [...mpvRs.matchAll(/#\[tauri::command\]\s*pub (?:async )?fn (\w+)\(([^)]*)\)/g)].map(([, name, params]) => [
      name,
      params!.replace(/<[^>]*>/g, "<>").split(",").map((p) => p.trim()).filter((p) => p && !/:\s*(AppHandle|State<)/.test(p)).map((p) => p.split(":")[0]!.trim()),
    ]);
    expect(Object.fromEntries(commands)).toEqual(DESKTOP_COMMANDS);
  });

  test("the events the app emits are the ones the page listens for", () => {
    expect(sorted(all(mpvRs, /\.emit\("(\w+)"/g))).toEqual(sorted(Object.keys(DESKTOP_EVENTS)));
  });

  test("window.kridaDesktop has what the page's type says", () => {
    const script = /window\.kridaDesktop = \{([\s\S]*?)\}\);/.exec(mainRs)![1]!;
    expect(sorted(all(script, /^\s*(\w+):/gm))).toEqual(sorted(Object.keys(DESKTOP_GLOBAL)));
  });
});

test("docs/bridge.md names every method, event, hook and command", () => {
  const names = [
    ...Object.keys(ANDROID_METHODS), ...Object.keys(ANDROID_EVENTS), ANDROID_EVENT, ...ANDROID_PAGE_HOOKS,
    ...Object.keys(DESKTOP_COMMANDS), ...Object.keys(DESKTOP_EVENTS), ...Object.keys(DESKTOP_GLOBAL),
  ];
  expect(names.filter((n) => !bridgeMd.includes(`\`${n}`))).toEqual([]);
});
