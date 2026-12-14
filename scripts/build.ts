#!/usr/bin/env tsx
import { copyFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseTv } from "../src/ingest/parse.js";
import { escapeHtml } from "../src/model/helpers.js";

const TV_FIXTURE = "fixtures/raw/tv-2026-12-13.html";
const OUT = "public";

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
await mkdir(path.join(OUT, "assets/vendor"), { recursive: true });
await mkdir(path.join(OUT, "assets/design"), { recursive: true });
await mkdir(path.join(OUT, "tv"), { recursive: true });

const now = new Date();
const tv = parseTv(await readFile(TV_FIXTURE, "utf8"), now);

const items = tv.sections.flatMap((section) => section.items).slice(0, 12);
const schedule = items
  .map((item) => {
    return `<article class="card">
      <div class="body">
        <span class="cat">TV</span>
        <h3><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a></h3>
        ${item.publishedAt ? `<time>${escapeHtml(item.publishedAt)}</time>` : ""}
      </div>
    </article>`;
  })
  .join("\n");

const template = await readFile("src/tv/index.html", "utf8");
const html = template.replace("<!--SCHEDULE-->", schedule);
await writeFile(path.join(OUT, "index.html"), html);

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
      fixture: TV_FIXTURE,
      stream: tv.streamUrl ?? null,
      scheduleItems: items.length,
    },
    null,
    2,
  ) + "\n",
);

const built = await readFile(path.join(OUT, "index.html"), "utf8");
if (!built.includes("Informer TV") || !built.includes("/engine.js")) {
  throw new Error("build smoke test failed");
}

console.log("built public/");
