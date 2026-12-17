import { defineConfig } from "vitest/config";
import { readFileSync } from "fs";
import path from "path";

// The Convex bundler loads a .wasm import as a WebAssembly.Module. Convex Auth
// hashes passwords with one.
const wasmModule = {
  name: "wasm-module",
  enforce: "pre" as const,
  load(id: string) {
    if (!id.endsWith(".wasm")) return;
    const bytes = readFileSync(id).toString("base64");
    return `export default new WebAssembly.Module(Buffer.from("${bytes}", "base64"));`;
  },
};

export default defineConfig({
  plugins: [wasmModule],
  resolve: {
    alias: {
      lib: path.resolve(__dirname, "./lib"),
    },
  },
  test: {
    environment: "node",
    server: { deps: { inline: ["password-hash-wasm"] } },
    globals: true,
    exclude: ["node_modules", "dist", "e2e"],
    coverage: {
      reporter: ["text", "json", "html"],
      exclude: [
        "node_modules/",
        "dist/",
        "convex/_generated/",
        "**/*.d.ts",
        "**/*.config.*",
        "**/coverage/**",
        "**/test{,s}/**",
      ],
    },
    // Run tests sequentially to avoid conflicts with shared state
    maxWorkers: 1,
  },
});
