import { defineConfig } from "vite";

const outDir = "target/workbench-views";

export default defineConfig({
  base: "./",
  publicDir: false,
  build: {
    outDir,
    target: "es2022",
    lib: {
      entry: "packages/visualization/src/workbench-runtime.ts",
      formats: ["es"],
      fileName: () => "workbench-views.js",
      cssFileName: "workbench-views",
    },
  },
  worker: { format: "es" },
});
