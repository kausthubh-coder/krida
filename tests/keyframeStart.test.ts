import { expect, test } from "vitest";
import type { KeyframeIndex } from "../src/data/api";
import { keyframeStart } from "../src/features/player/desktop";

// Keyframes at 0:00, 0:10, just after 0:20, and then none until 1:00.
const index = { points: [[0, 1, 0], [10_000, 2, 0], [20_010, 3, 0], [60_000, 4, 0]] } as unknown as KeyframeIndex;

test("a resumed film starts a hundredth past the keyframe before its place", () => {
  expect([keyframeStart(index, 5), keyframeStart(index, 20.009), keyframeStart(index, 28)]).toEqual([0.01, 10.01, 20.02]);
});

test("it starts at the exact second when that keyframe is over 12 s back, or the index isn't known", () => {
  expect([keyframeStart(index, 50), keyframeStart(null, 28)]).toEqual([50, 28]);
});
