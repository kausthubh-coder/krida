import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "edge-runtime",
    include: ["tests/**/*.test.ts"],
    // Vitest's 5 s fails good tests when other builds share the machine. A test that hangs still fails.
    testTimeout: 30_000,
    // Compiled modules are kept in node_modules/.vitest-cache, so a rerun only compiles what changed.
    fsModuleCache: true,
  },
});
