import { expect, test } from "vitest";
import { keyframeStart } from "../src/features/player/desktop";
const index = { points: [[0, 1, 0], [10_000, 2, 0], [20_010, 3, 0], [60_000, 4, 0]] } as never;
test("keyframeStart", () => {
  expect([keyframeStart(index, 5), keyframeStart(index, 20.009), keyframeStart(index, 28), keyframeStart(index, 50), keyframeStart(null, 28)])
    .toEqual([0.01, 10.01, 20.02, 50, 28]);
});
