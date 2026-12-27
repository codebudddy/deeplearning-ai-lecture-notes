import { build } from "esbuild";
import { cp, mkdir } from "node:fs/promises";

await mkdir("dist", { recursive: true });
await build({
  entryPoints: { background: "src/background.js", notes: "src/notes.js" },
  outdir: "dist", bundle: true, format: "esm", target: "chrome120", minify: true, legalComments: "none",
  loader: { ".woff2": "file" }, assetNames: "fonts/[name]",
});
// The panel runs inside the lesson page, so its styles and font are packed into the script.
await build({
  entryPoints: { content: "src/content.js" },
  outdir: "dist", bundle: true, format: "iife", target: "chrome120", minify: true,
  loader: { ".woff2": "binary", ".css": "text" },
});
await cp("src/manifest.json", "dist/manifest.json");
await cp("src/notes.html", "dist/notes.html");
await cp("src/icons", "dist/icons", { recursive: true });
console.log("Built the extension into dist/");
