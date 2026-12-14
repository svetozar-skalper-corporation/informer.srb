#!/usr/bin/env tsx
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const root = path.resolve("public");
const port = Number(process.env.PORT ?? 4173);
const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".task": "application/octet-stream",
  ".m4a": "audio/mp4",
};

const STREAM = "https://edge-rs-01.maksnet.tv/informertv-secure/web/";
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

async function proxyStream(
  pathname: string,
  search: string,
  res: import("node:http").ServerResponse,
) {
  const upstream = `${STREAM}${pathname.replace(/^\/stream\/?/, "")}${search}`;
  const upstreamRes = await fetch(upstream, {
    headers: {
      "user-agent": UA,
      referer: "https://informer.rs/tv/live-tv",
      origin: "https://informer.rs",
      accept: upstream.endsWith(".m3u8")
        ? "application/vnd.apple.mpegurl,*/*"
        : "*/*",
    },
  });
  if (!upstreamRes.ok) {
    res.writeHead(upstreamRes.status, { "content-type": "text/plain" });
    res.end(`upstream ${upstreamRes.status}`);
    return;
  }
  res.writeHead(200, {
    "content-type":
      upstreamRes.headers.get("content-type") ?? "application/octet-stream",
    "cache-control": "no-store",
  });
  res.end(Buffer.from(await upstreamRes.arrayBuffer()));
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
    if (url.pathname.startsWith("/stream/")) {
      await proxyStream(url.pathname, url.search, res);
      return;
    }
    let file = path.join(root, decodeURIComponent(url.pathname));
    if (!file.startsWith(root)) throw new Error("traversal");
    if ((await stat(file).catch(() => null))?.isDirectory())
      file = path.join(file, "index.html");
    if (!(await stat(file).catch(() => null)))
      file = path.join(root, "404.html");
    const body = await readFile(file);
    res.writeHead(200, {
      "content-type": types[path.extname(file)] ?? "application/octet-stream",
      "cache-control": "no-store",
    });
    res.end(body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("404");
  }
}).listen(port, "127.0.0.1", () => {
  console.log(`local: http://127.0.0.1:${port}/`);
});
