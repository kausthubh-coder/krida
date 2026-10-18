// Which way the player faces on a phone: always sideways, as YouTube and Nuvio play it.
import { useEffect } from "react";
import { canFullscreen, isPhone, lockLandscape, unlockOrientation } from "../../ui/fullscreen";
import { useMedia } from "../../ui/media";

/**
 * A phone held upright draws the room turned on its side, so the picture is never upright: turn the phone to
 * watch. It's what makes landscape work on an iPhone, which can't lock the screen's turn, and on a phone with
 * auto-rotate off. Held sideways (or locked there in full screen), the room is drawn as it is.
 */
export function useTurned() {
  return useMedia("(orientation: portrait)") && isPhone();
}

/**
 * A pointer's place in an element's own frame (across and down it as it's drawn) and its size there, even with
 * the room turned, where the screen's down is the element's across. `left` is where the element starts across
 * the room, and `frame` the room's width.
 */
export function localPoint(e: { clientX: number; clientY: number }, el: Element) {
  const r = el.getBoundingClientRect();
  return el.closest("[data-turned]")
    ? { x: e.clientY - r.top, y: r.right - e.clientX, width: r.height, height: r.width, left: r.top, frame: innerHeight }
    : { x: e.clientX - r.left, y: e.clientY - r.top, width: r.width, height: r.height, left: r.left, frame: innerWidth };
}

/** Full screen the room went into by itself, so leaving the room leaves it too. It outlives one episode's player. */
let entered = false;

/**
 * On a phone, pressing Play goes full screen and turns the phone sideways, as streaming apps do: the room opens
 * within moments of the press, while the browser still counts it as one. Leaving full screen or the room lets the
 * phone turn freely again. It belongs to the room, not the player: the player is rebuilt for every episode, and
 * the next one has to start as sideways as the last one ended.
 */
export function useLandscapeRoom() {
  useEffect(() => {
    if (isPhone() && canFullscreen() && !document.fullscreenElement && navigator.userActivation?.isActive) {
      void document.documentElement
        .requestFullscreen({ navigationUI: "hide" })
        .then(() => {
          entered = true;
          lockLandscape();
        })
        .catch(() => {});
    }
    const onChange = () => {
      if (document.fullscreenElement) return;
      entered = false;
      unlockOrientation();
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      unlockOrientation();
      if (entered && document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      entered = false;
    };
  }, []);
}

/**
 * A phone turned sideways while something plays goes full screen and stays sideways, as YouTube does. Browsers
 * that only allow full screen from a tap refuse the turn quietly; Play and the full screen button still work there.
 */
export function useAutoRotate(playing: boolean) {
  useEffect(() => {
    if (!canFullscreen() || !isPhone() || !screen.orientation) return;
    const onTurn = () => {
      if (!screen.orientation.type.startsWith("landscape") || !playing || document.fullscreenElement) return;
      void document.documentElement
        .requestFullscreen({ navigationUI: "hide" })
        .then(lockLandscape)
        .catch(() => {});
    };
    screen.orientation.addEventListener("change", onTurn);
    return () => screen.orientation.removeEventListener("change", onTurn);
  }, [playing]);
}
