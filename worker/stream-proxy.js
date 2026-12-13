/**
 * Cloudflare Worker: same-origin HLS proxy.
 *
 * The upstream checks Referer/UA and 403s other origins. This Worker adds the
 * expected headers and passes playlists/segments through.
 *
 * Route: /stream/* -> https://edge-rs-0X.maksnet.tv/informertv-secure/web/*
 * Deploy with a route on the site domain, e.g. informer.srb/stream/*
 */

const UPSTREAM_PATH = "/informertv-secure/web/";
const EDGES = [
  "https://edge-rs-01.maksnet.tv",
  "https://edge-rs-03.maksnet.tv",
  "https://edge-rs-04.maksnet.tv",
];
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

let preferred = 0;

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors() });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/stream\/?/, "");
    if (!path || path.includes("..")) return new Response("bad path", { status: 400 });

    for (let attempt = 0; attempt < EDGES.length; attempt += 1) {
      const index = (preferred + attempt) % EDGES.length;
      const upstream = new URL(UPSTREAM_PATH + path + url.search, EDGES[index]);
      const response = await fetch(upstream, {
        headers: {
          "user-agent": UA,
          referer: "https://informer.rs/tv/live-tv",
          origin: "https://informer.rs",
          accept: path.endsWith(".m3u8") ? "application/vnd.apple.mpegurl,*/*" : "*/*",
        },
        cf: { cacheEverything: true, cacheTtl: path.endsWith(".ts") ? 30 : 2 },
      });

      if (!response.ok) continue;
      preferred = index;

      const headers = new Headers(response.headers);
      headers.set("access-control-allow-origin", "*");
      headers.set("cache-control", path.endsWith(".ts") ? "public, max-age=30" : "no-cache");
      headers.delete("set-cookie");
      return new Response(response.body, { status: response.status, headers });
    }

    return new Response("stream unavailable", { status: 502, headers: cors() });
  },
};

function cors() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,HEAD,OPTIONS",
    "access-control-allow-headers": "Range,Content-Type",
  };
}
