import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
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
  plugins: [
    {
      name: "workbench-language-assets",
      async closeBundle() {
        const directory = resolve(outDir);
        await mkdir(resolve(directory, "projects/fmea"), { recursive: true });
        await mkdir(resolve(directory, "projects/views"), { recursive: true });
        await Promise.all([
          ...["fmea.wasm", "harness.wasm"].map((name) =>
            copyFile(`harness/web/public/${name}`, resolve(directory, name)),
          ),
          ...[
            "pump.fmea",
            "structure.view.json",
            "failures.view.json",
            "actions.view.json",
          ].map((name) =>
            copyFile(
              `languages/fmea/models/${name}`,
              resolve(directory, "projects/fmea", name),
            ),
          ),
          copyFile(
            "languages/fmea/views/fmea.notation.json",
            resolve(directory, "projects/fmea/fmea.notation.json"),
          ),
          copyFile(
            "harness/models/m14-regions.harness",
            resolve(directory, "projects/views/structure.harness"),
          ),
          writeFile(
            resolve(directory, "projects/views/routing.view.json"),
            JSON.stringify(
              {
                schemaVersion: 1,
                key: "m14.routing",
                name: "Structural routing",
                ruleSet: "m14.routing",
                scope: { schemaVersion: 1, ops: [] },
              },
              null,
              2,
            ) + "\n",
          ),
        ]);
      },
    },
  ],
});
