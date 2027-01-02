import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.ts"],
    testTimeout: 30_000,
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      include: [
        "convex/fsrsEngine.ts",
        "convex/validators.ts",
        "convex/noteBodyHelpers.ts",
        "convex/noteFormat.ts",
        "convex/todoHelpers.ts",
        "convex/whiteboardBuilder.ts",
        "web/src/lib/**/*.ts",
        "extension/src/lib/**/*.ts",
        "extension/src/content/anchor.ts",
      ],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "web/src"),
      jszip: path.resolve(__dirname, "web/node_modules/jszip"),
      "@tauri-apps/api": path.resolve(
        __dirname,
        "web/node_modules/@tauri-apps/api",
      ),
    },
  },
});
