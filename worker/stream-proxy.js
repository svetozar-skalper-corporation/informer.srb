/**
 * Cloudflare Worker: same-origin HLS proxy.
 *
 * Upstream checks Referer/UA and its edge sessions are sticky: a chunklist
 * fetched from edge A is empty on edge B. The Worker therefore builds its own
 * master and pins chunklist + segments to one edge.
 *
 * Routes:
 *   /stream/playlist.m3u8      -> generated master
 *   /stream/chunk.m3u8?e&c     -> chunklist from edge e, segment URLs rewritten
 *   /stream/segment.ts?e&f     -> segment f from edge e
 */

const PATH = "/informertv-secure/web/";
const EDGES = [
  "https://edge-rs-04.maksnet.tv",
  "https://edge-rs-01.maksnet.tv",
  "https://edge-rs-03.maksnet.tv",
];
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,HEAD,OPTIONS",
  "access-control-allow-headers": "Range,Content-Type",
};

async function upstream(edge, file, search = "") {
  return fetch(`${EDGES[edge]}${PATH}${file}${search}`, {
    headers: {
      "user-agent": UA,
      referer: "https://informer.rs/tv/live-tv",
      origin: "https://informer.rs",
      accept: file.endsWith(".m3u8") ? "application/vnd.apple.mpegurl,*/*" : "*/*",
    },
  });
}

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path.endsWith("/playlist.m3u8")) {
        for (let i = 0; i < EDGES.length; i += 1) {
          const response = await upstream(i, "playlist.m3u8");
          if (!response.ok) continue;
          const text = await response.text();
          const chunk = text.match(/chunklist_[^?\s]+\.m3u8/)?.[0];
          if (!chunk) continue;
          return new Response(
            `#EXTM3U\n#EXT-X-VERSION:4\n#EXT-X-STREAM-INF:BANDWIDTH=1200000\n` +
              `/stream/chunk.m3u8?e=${i}&c=${encodeURIComponent(chunk)}\n`,
            {
              headers: {
                "content-type": "application/vnd.apple.mpegurl",
                "cache-control": "no-cache",
                ...CORS,
              },
            },
          );
        }
        return new Response("stream unavailable", { status: 502, headers: CORS });
      }

      if (path.endsWith("/chunk.m3u8")) {
        const start = Number(url.searchParams.get("e"));
        const chunk = url.searchParams.get("c");
        if (!EDGES[start] || !chunk) return new Response("bad chunk", { status: 400, headers: CORS });

        // The master edge can hand out a chunklist that only another edge has.
        let edge = start;
        let text = "";
        for (let n = 0; n < EDGES.length && !text; n += 1) {
          const tryEdge = (start + n) % EDGES.length;
          const response = await upstream(tryEdge, chunk);
          if (!response.ok) continue;
          const candidate = await response.text();
          if (!candidate.startsWith("#EXTM3U")) continue;

          // A chunklist can exist while its segments are empty on that edge.
          const sample = candidate.match(/media_[^?\s]+\.ts/)?.[0];
          if (!sample) continue;
          const probe = await fetch(`${EDGES[tryEdge]}${PATH}${sample}`, {
            headers: {
              "user-agent": UA,
              referer: "https://informer.rs/tv/live-tv",
              range: "bytes=0-1023",
            },
          });
          const bytes = await probe.arrayBuffer();
          if (!bytes.byteLength) continue;

          edge = tryEdge;
          text = candidate;
        }
        if (!text) return new Response("empty chunk", { status: 502, headers: CORS });

        text = text
          .split("\n")
          .map((line) => {
            const file = line.trim();
            if (!/^media_[^?\s]+\.ts(\?.*)?$/.test(file)) return line;
            const name = file.split("?")[0];
            return `/stream/segment.ts?e=${edge}&f=${encodeURIComponent(name)}`;
          })
          .join("\n");

        return new Response(text, {
          headers: {
            "content-type": "application/vnd.apple.mpegurl",
            "cache-control": "no-cache",
            ...CORS,
          },
        });
      }

      if (path.endsWith("/segment.ts")) {
        const start = Number(url.searchParams.get("e"));
        const file = url.searchParams.get("f");
        if (!EDGES[start] || !file) return new Response("bad segment", { status: 400, headers: CORS });

        // Edges drain and rotate. Try the pinned edge first, then the others.
        for (let n = 0; n < EDGES.length; n += 1) {
          const tryEdge = (start + n) % EDGES.length;
          const response = await upstream(tryEdge, file);
          if (!response.ok) continue;
          const body = await response.arrayBuffer();
          if (!body.byteLength) continue;
          return new Response(body, {
            headers: {
              "content-type": "video/MP2T",
              "content-length": String(body.byteLength),
              "access-control-allow-origin": "*",
              "cache-control": "public, max-age=30",
            },
          });
        }
        return new Response("empty", { status: 502, headers: CORS });
      }

      return new Response("not found", { status: 404, headers: CORS });
    } catch (error) {
      return new Response(`proxy error: ${error.message}`, { status: 502, headers: CORS });
    }
  },
};
