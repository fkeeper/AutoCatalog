import { copyFile, mkdir } from "node:fs/promises";
import { build } from "esbuild";

const outdir = "dist/extension";
await mkdir(outdir, { recursive: true });
await build({
  entryPoints: [
    "extension/src/content.ts",
    "extension/src/panel.ts",
    "extension/src/worker.ts",
    "extension/src/popup.ts",
  ],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  outdir,
});
await copyFile("extension/manifest/manifest.json", `${outdir}/manifest.json`);
for (const file of ["panel.html", "panel.css", "popup.html"])
  await copyFile(`extension/${file}`, `${outdir}/${file}`);
