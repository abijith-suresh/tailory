import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vitest/config";

// Two postures: components render to HTML on the server (`*.test.tsx`), and behaviour that needs
// a DOM (focus, keys, timers) runs client-compiled in jsdom (`*.dom.test.tsx`).
const DOM_TESTS = "src/**/*.dom.test.tsx";

export default defineConfig({
  plugins: [solid({ ssr: true })],
  define: { __TAILORY_VERSION__: '"0.0.0"', __TAILORY_BUILD__: '"test"' },
  test: {
    // Locally, at most 4 workers, so a run leaves a laptop usable. CI runners have few cores and keep
    // Vitest's default.
    maxWorkers: process.env.CI ? undefined : 4,
    // Tests that draw PDFs take a second or two here, and over 5 s, the default, on a busy CI runner.
    testTimeout: 30_000,
    projects: [
      {
        extends: true,
        test: {
          name: "server",
          environment: "node",
          include: ["src/**/*.test.{ts,tsx}"],
          exclude: [DOM_TESTS],
        },
      },
      {
        extends: true,
        test: {
          name: "dom",
          environment: "jsdom",
          include: [DOM_TESTS],
          setupFiles: ["./src/testing/dom-setup.ts"],
        },
      },
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      reportsDirectory: "./coverage",
      include: ["src/server/**/*.ts", "src/client/**/*.ts", "src/shared/**/*.ts"],
      // Test helpers.
      exclude: ["**/*.test.ts", "src/server/testing/**"],
      thresholds: {
        branches: 70,
        functions: 80,
        lines: 80,
        statements: 80,
      },
    },
  },
});
