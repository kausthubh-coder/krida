import { android } from "./android";
import { desktopApp } from "./desktop";

/** What this device can do. */
export const can = {
  /** The page going full screen. The Android app has no browser bars to hide; iPhones have no full screen for pages. */
  fullscreen: () => !android && document.fullscreenEnabled === true,
  /** The Android app turns the phone sideways itself, so the page never turns its own frame. */
  turnThePhone: () => !!android,
  /** The screen's own backlight; elsewhere brightness is a filter on the picture. */
  setScreenBrightness: () => !!android,
  /** The phone's media volume; elsewhere it's the video element's. */
  setDeviceVolume: () => !!android,
  /** Krida for Windows plays the file in mpv under a see-through page, instead of `<video>` and HLS. */
  playNatively: () => !!desktopApp(),
};
