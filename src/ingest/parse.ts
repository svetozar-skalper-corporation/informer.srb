import { parseHTML } from "linkedom";
import type { Item, Page, Section } from "../model/types.js";
import { absoluteUrl, articleId, clean, sha256 } from "../model/helpers.js";

type Doc = ReturnType<typeof parseHTML>["document"];

function sectionKind(title: string): Section["kind"] {
  const t = title.toLocaleLowerCase("sr");
  if (t.includes("izdvajamo")) return "lead";
  if (t.includes("top priče")) return "top";
  if (t.includes("izbor urednika")) return "list";
  if (t.includes("najčitanije")) return "most-read";
  if (t.includes("kolumne")) return "columns";
  if (t.includes("vreme")) return "weather";
  if (t.includes("horoskop")) return "horoscope";
  return "category";
}

function itemFrom(article: Element): Item | null {
  const link = article.querySelector("a.news-item-image, .news-item-title a, a[href]");
  if (!link) return null;
  const url = absoluteUrl(link.getAttribute("href") ?? "");
  const id = articleId(url);
  const title = clean(article.querySelector(".news-item-title a")?.textContent);
  if (!id || !title) return null;

  const categoryLabel = clean(article.querySelector(".news-item-category")?.textContent);
  const categorySlug = new URL(url).pathname.split("/").filter(Boolean)[0] ?? "vesti";
  const image = article.querySelector("picture img, img");
  const src = image?.getAttribute("src") ?? "";
  const date = clean(article.querySelector(".news-item-date")?.textContent);
  const time = clean(article.querySelector(".news-item-hour")?.textContent);
  const meaning = date ? `${date}${time ? ` ${time.split(">>")[0]?.trim()}` : ""}` : undefined;

  const parsed: Item = {
    id,
    url,
    category: { slug: categorySlug, label: categoryLabel || categorySlug },
    title,
    flags: {
      live: Boolean(article.querySelector(".live-label")),
      video: article.classList.contains("video-item") || /\((VIDEO|VIDEO\/FOTO)\)/i.test(title),
      gallery: article.classList.contains("gallery-item") || /\(FOTO\)/i.test(title),
    },
    sourceHash: sha256(
      title + "\n" + clean(article.querySelector(".news-item-description")?.textContent),
    ),
  };

  const dek = clean(article.querySelector(".news-item-description")?.textContent);
  if (dek) parsed.dek = dek;
  if (src) parsed.image = { src, alt: clean(image?.getAttribute("alt")) || title };
  if (meaning) parsed.publishedAt = meaning;

  return parsed;
}

function collectSections(doc: Doc): Section[] {
  const sections: Section[] = [];
  const seenSections = new Set<Element>();
  const seenItems = new Set<string>();

  for (const heading of doc.querySelectorAll("h1.section-title, h2.section-title")) {
    const section = heading.closest("section");
    if (!section || seenSections.has(section)) continue;
    seenSections.add(section);

    const title = clean(heading.textContent);
    const items: Item[] = [];
    for (const article of section.querySelectorAll("article.news-item")) {
      const item = itemFrom(article);
      if (!item || seenItems.has(item.id)) continue;
      seenItems.add(item.id);
      items.push(item);
    }

    const horoscopeItems =
      section.querySelectorAll(".horoscope-item-name").length > 0
        ? [...section.querySelectorAll(".horoscope-item-name")].map((el) => ({
            name: clean(el.textContent),
            img: el.closest(".horoscope-item")?.querySelector("img")?.getAttribute("src") ?? "",
          }))
        : undefined;

    if (items.length === 0 && title.toLocaleLowerCase("sr").includes("horoskop")) {
      sections.push({
        id: `s${sections.length}`,
        title,
        kind: "horoscope",
        items: [],
        horoscope: horoscopeItems ?? [],
      });
      continue;
    }

    if (items.length === 0) continue;
    sections.push({ id: `s${sections.length}`, title, kind: sectionKind(title), items });
  }

  return sections;
}

export function parseHome(html: string, now = new Date()): Page {
  const { document } = parseHTML(html);

  const marquee = [...document.querySelectorAll(".marquee-item")].slice(0, 10).map((a) => ({
    title: clean(a.textContent),
    url: absoluteUrl(a.getAttribute("href") ?? ""),
  }));

  const nav = [...document.querySelectorAll(".main-menu .nav-item > .nav-link")]
    .map((a) => ({
      label: clean(a.textContent),
      url: absoluteUrl(a.getAttribute("href") ?? ""),
    }))
    .filter((n) => n.label && !n.url.endsWith("/tv"));

  const sections = collectSections(document);


  const page: Page = {
    kind: "home",
    fetchedAt: now.toISOString(),
    sourceUrl: "https://informer.rs/",
    sections,
    nav,
    stale: false,
  };

  // Temporarily attach marquee through a synthetic section.
  if (marquee.length) {
    page.sections.unshift({
      id: "marquee",
      title: "aktuelno",
      kind: "other",
      items: marquee.map((m, i) => ({
        id: `m${i}`,
        url: m.url,
        category: { slug: "aktuelno", label: "aktuelno" },
        title: m.title,
        flags: { live: false, video: false, gallery: false },
        sourceHash: sha256(m.title),
      })),
    });
  }

  return page;
}

export function parseTv(html: string, now = new Date()): Page {
  const { document } = parseHTML(html);
  const stream = document.querySelector("video source")?.getAttribute("src") ?? undefined;
  const heading = clean(document.querySelector("h1.section-title")?.textContent) || "Live TV";

  const items: Item[] = [];
  const seen = new Set<string>();
  for (const article of document.querySelectorAll("article.news-item")) {
    const item = itemFrom(article);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }

  return {
    kind: "tv",
    fetchedAt: now.toISOString(),
    sourceUrl: "https://informer.rs/tv/live-tv",
    sections: [
      { id: "live", title: heading, kind: "lead", items: [] },
      { id: "tv-list", title: "Sa Informer TV", kind: "category", items },
    ],
    nav: [],
    ...(stream ? { streamUrl: new URL(stream, "https://informer.rs").toString() } : {}),
    stale: false,
  };
}
