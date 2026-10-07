import { useCallback, useEffect, useRef } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

export type Playback = {
  playing: boolean;
  position: number;
  anchorAt: number;
  seq: number;
  by?: Id<"profiles">;
  action?: string;
};

/**
 * Keeps one <video> in step with the room's shared clock.
 *
 * The room stores a single anchor: "at server time T, playback was at position P, playing or not".
 * Every client derives where it should be from that anchor and its own clock offset to the server,
 * corrects small drift by nudging the playback rate, and seeks only when it is far off.
 */
export function useRoomSync({
  video,
  playback,
  roomId,
  token,
  enabled,
  onAutoplayBlocked,
}: {
  video: HTMLVideoElement | null;
  playback: Playback;
  roomId: Id<"rooms">;
  token: string;
  enabled: boolean;
  onAutoplayBlocked: () => void;
}) {
  const clock = useMutation(api.rooms.clock);
  const control = useMutation(api.rooms.control);
  const offset = useRef(0);
  const pb = useRef(playback);
  pb.current = playback;
  // Ignore our own echo for actions we already applied locally.
  const pendingLocal = useRef(0);

  // Measure the clock offset: keep the sample with the shortest round trip.
  useEffect(() => {
    let alive = true;
    (async () => {
      let best = { rtt: Infinity, offset: 0 };
      for (let i = 0; i < 4 && alive; i++) {
        const t0 = Date.now();
        const server = await clock({}).catch(() => null);
        const t1 = Date.now();
        if (server === null) continue;
        const rtt = t1 - t0;
        if (rtt < best.rtt) best = { rtt, offset: server - (t0 + t1) / 2 };
      }
      if (alive && best.rtt !== Infinity) offset.current = best.offset;
    })();
    return () => {
      alive = false;
    };
  }, [clock]);

  const expected = useCallback((p: Playback = pb.current) => {
    if (!p.playing) return p.position;
    return p.position + (Date.now() + offset.current - p.anchorAt) / 1000;
  }, []);

  const blocked = useRef(false);
  const apply = useCallback(
    (p: Playback) => {
      if (!video || !enabled) return;
      // Before the stream has loaded, seeking and playing are silently dropped: wait for it.
      if (video.readyState < HTMLMediaElement.HAVE_METADATA) {
        video.addEventListener("loadedmetadata", () => applyRef.current(pb.current), { once: true });
        return;
      }
      const target = expected(p);
      if (Number.isFinite(target) && Math.abs(video.currentTime - target) > 1) video.currentTime = target;
      if (p.playing && video.paused && !video.ended) {
        video.play().then(
          () => (blocked.current = false),
          (err: DOMException) => {
            if (err.name === "NotAllowedError") {
              blocked.current = true;
              onAutoplayBlocked();
            }
          },
        );
      } else if (!p.playing && !video.paused) {
        video.pause();
      }
      if (!p.playing) video.playbackRate = 1;
    },
    [video, enabled, expected, onAutoplayBlocked],
  );
  const applyRef = useRef(apply);
  applyRef.current = apply;

  // Apply every new room state.
  useEffect(() => {
    if (pendingLocal.current > 0 && playback.seq >= pendingLocal.current) {
      pendingLocal.current = 0;
      // Our own action: the video is already there; only fix a large gap.
      if (video && enabled && Math.abs(video.currentTime - expected(playback)) > 1.5) apply(playback);
      return;
    }
    apply(playback);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playback.seq, video, enabled]);

  // Gentle drift correction while playing.
  useEffect(() => {
    if (!video || !enabled) return;
    const id = window.setInterval(() => {
      const p = pb.current;
      // The party is playing but we aren't (a missed play, or we just came back): catch up.
      if (p.playing && video.paused && !video.ended && !blocked.current && video.readyState >= 2) {
        apply(p);
        return;
      }
      if (!p.playing || video.paused || video.seeking || video.readyState < 3) {
        if (video.playbackRate !== 1) video.playbackRate = 1;
        return;
      }
      const drift = video.currentTime - expected(p);
      if (Math.abs(drift) > 2.5) {
        video.currentTime = expected(p);
        video.playbackRate = 1;
      } else if (Math.abs(drift) > 0.35) {
        video.playbackRate = drift > 0 ? 0.95 : 1.05;
      } else {
        video.playbackRate = 1;
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [video, enabled, expected, apply]);

  const send = useCallback(
    (action: "play" | "pause" | "seek" | "wait" | "resume" | "skip", playing: boolean, position: number) => {
      pendingLocal.current = pb.current.seq + 1;
      void control({ token, roomId, playing, position, action }).catch(() => {
        pendingLocal.current = 0;
      });
    },
    [control, token, roomId],
  );

  return { expected, send, apply };
}
