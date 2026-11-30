import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Locally, at most 4 workers. Matches the app, whose test files each open a
    // PGlite; a worker per core ran a 16-core laptop out of memory. CI runners have few
    // cores and keep Vitest's default.
    maxWorkers: process.env.CI ? undefined : 4,
    environment: "node",
    include: ["src/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      reportsDirectory: "./coverage",
      include: ["src/**/*.ts"],
      exclude: [
        "**/*.test.ts",
        "src/index.ts",
        "src/templates/template-fixtures.ts",
        "src/test/**",
      ],
      thresholds: {
        branches: 70,
        functions: 95,
        lines: 90,
        statements: 90,
      },
    },
  },
});
