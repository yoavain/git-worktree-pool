import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
        testTimeout: 30_000,
        hookTimeout: 30_000,
        pool: "forks",
        // Off by default. CI turns it on with --coverage; Codecov reads coverage/lcov.info.
        coverage: {
            provider: "v8",
            reporter: ["text", "lcov"],
            include: ["src/**/*.{ts,tsx}"]
        }
    }
});
