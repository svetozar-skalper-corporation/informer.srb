#!/usr/bin/env tsx
import { copyFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
const OUT = "public";

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
await mkdir(path.join(OUT, "assets/vendor"), { recursive: true });
await mkdir(path.join(OUT, "assets/design"), { recursive: true });
await mkdir(path.join(OUT, "tv"), { recursive: true });

const now = new Date();

// Version the script URL so a cached engine.js never pairs with newer HTML.
const engine = await readFile("src/tv/engine.js");
const version = createHash("sha256").update(engine).digest("hex").slice(0, 10);
const template = await readFile("src/tv/index.html", "utf8");
await writeFile(
  path.join(OUT, "index.html"),
  template.replace('src="/engine.js"', `src="/engine.js?v=${version}"`),
);

await cp("src/tv/sounds", path.join(OUT, "sounds"), { recursive: true });
await cp("src/design", path.join(OUT, "assets/design"), { recursive: true });
await copyFile("src/tv/engine.js", path.join(OUT, "engine.js"));
await copyFile("src/tv/panel.mp4", path.join(OUT, "panel.mp4"));
await copyFile("src/tv/worker.js", path.join(OUT, "worker.js"));
await copyFile("src/tv/robots.txt", path.join(OUT, "robots.txt"));
await copyFile("src/tv/404.html", path.join(OUT, "404.html"));
await writeFile(path.join(OUT, ".nojekyll"), "");

await writeFile(
  path.join(OUT, "tv/index.html"),
  '<!doctype html><meta charset="utf-8"><title>TV</title><meta http-equiv="refresh" content="0;url=/"><link rel="canonical" href="/">',
);

await copyFile(
  "node_modules/hls.js/dist/hls.min.mjs",
  path.join(OUT, "assets/vendor/hls.mjs"),
);
await cp("src/vendor", path.join(OUT, "vendor"), { recursive: true });
await cp("src/models", path.join(OUT, "models"), { recursive: true });

await writeFile(path.join(OUT, "CNAME"), "xn--e1afmdfmc1a.xn--90a3ac\n");
await writeFile(
  path.join(OUT, "status.json"),
  JSON.stringify(
    {
      ok: true,
      builtAt: now.toISOString(),
      stream: "/stream/playlist.m3u8",
      engine: version,
    },
    null,
    2,
  ) + "\n",
);

const built = await readFile(path.join(OUT, "index.html"), "utf8");
if (
  !built.includes(`/engine.js?v=${version}`) ||
  /class="schedule"|Sa Informer TV|news-item/.test(built)
) {
  throw new Error("build smoke test failed");
}

console.log("built public/");
