import { createHash } from "node:crypto";

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function clean(value: string | null | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

export function absoluteUrl(value: string, base = "https://informer.rs"): string {
  if (!value) return base;
  if (/^https?:\/\//.test(value)) return value;
  return new URL(value, base).toString();
}

export function articleId(url: string): string | null {
  const match = url.match(/\/(\d+)(?:\/|$)/);
  return match?.[1] ?? null;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function basename(src: string): string {
  return src.split("?")[0]?.split("/").pop() ?? "";
}
