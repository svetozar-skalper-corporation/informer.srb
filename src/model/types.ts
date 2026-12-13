export const MODEL_VERSION = "content-model/1";

export type ItemFlags = {
  live: boolean;
  video: boolean;
  gallery: boolean;
};

export type Item = {
  id: string;
  url: string;
  category: { slug: string; label: string };
  title: string;
  dek?: string;
  image?: { src: string; alt: string; width?: number; height?: number };
  publishedAt?: string;
  flags: ItemFlags;
  sourceHash: string;
  /** Filled by the rewrite pass; never by the parser. */
  rewrite?: {
    title?: RewriteResult;
    dek?: RewriteResult;
  };
};

export type RewriteResult = {
  original: string;
  rewritten: string;
  method: "rule" | "retrieval" | "seq2seq" | "fallback" | "original";
  confidence: number;
  ruleIds: string[];
  policyVersion: string;
  modelHash?: string;
  createdAt: string;
};

export type Section = {
  id: string;
  title: string;
  horoscope?: { name: string; img: string }[];
  kind:
    | "lead"
    | "top"
    | "list"
    | "columns"
    | "most-read"
    | "weather"
    | "horoscope"
    | "category"
    | "other";
  items: Item[];
};

export type Page = {
  kind: "home" | "tv";
  fetchedAt: string;
  sourceUrl: string;
  sections: Section[];
  nav: { label: string; url: string }[];
  streamUrl?: string;
  stale: boolean;
};

export type Status = {
  ok: boolean;
  startedAt: string;
  finishedAt?: string;
  lastGoodFetch?: string;
  counts: { sections: number; items: number; rewritten: number; fallbacks: number };
  durationMs?: number;
  error?: string;
};
