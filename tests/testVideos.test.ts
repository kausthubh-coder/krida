import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { testVideo } from "../scripts/regress/providers.ts";

const folder = () => mkdtempSync(join(tmpdir(), "krida-videos-"));

test("the videos are encoded once, however many checkouts ask for them", () => {
  const root = folder();
  let encoded = 0;
  const encode = (dir: string) => {
    encoded++;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "test.mp4"), "video");
  };
  for (const checkout of ["one", "two", "one"]) testVideo(join(root, checkout), join(root, "store"), encode);
  expect(encoded).toBe(1);
  expect(readFileSync(join(root, "one/test.mp4"), "utf8")).toBe("video");
  expect(readFileSync(join(root, "two/test.mp4"), "utf8")).toBe("video");
});

test("a changed recipe replaces the old videos", () => {
  const root = folder();
  const encode = (text: string) => new Function("write", `return (dir) => write(dir, ${JSON.stringify(text)})`)((dir: string, made: string) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "test.mp4"), made);
  }) as (dir: string) => void;
  testVideo(join(root, "one"), join(root, "store"), encode("old"));
  testVideo(join(root, "one"), join(root, "store"), encode("new"));
  expect(readFileSync(join(root, "one/test.mp4"), "utf8")).toBe("new");
});

test("a failed encode says why and leaves nothing to reuse", () => {
  const root = folder();
  const encode = (dir: string) => {
    mkdirSync(dir, { recursive: true });
    throw new Error("ffmpeg couldn't make the test video");
  };
  expect(() => testVideo(join(root, "one"), join(root, "store"), encode)).toThrow("ffmpeg couldn't make the test video");
  expect(readdirSync(join(root, "store"))).toEqual([]);
  expect(existsSync(join(root, "one"))).toBe(false);
});
