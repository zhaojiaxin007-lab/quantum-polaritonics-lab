import fs from "node:fs/promises";

const ORCID = "0000-0002-9337-8824";
const PAGE_FILES = [
  { path: "en/publications/index.html", lang: "en" },
  { path: "zh/publications/index.html", lang: "zh" },
];

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function normalizeDoi(value = "") {
  return String(value)
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .toLowerCase();
}

function existingDois(html) {
  const found = new Set();
  for (const match of html.matchAll(/https:\/\/doi\.org\/([^"'<>\s]+)/gi)) {
    found.add(normalizeDoi(match[1]));
  }
  return found;
}

function authorName(authorship) {
  return authorship?.author?.display_name || authorship?.raw_author_name || "";
}

function isLabPrincipalInvestigator(authorship) {
  const orcid = authorship?.author?.orcid || authorship?.raw_orcid || "";
  return orcid.endsWith(ORCID) || authorName(authorship).toLowerCase() === "jiaxin zhao";
}

function journalLine(work) {
  const source = work.primary_location?.source?.display_name || "";
  const biblio = work.biblio || {};
  const volume = biblio.volume ? ` ${biblio.volume}` : "";
  let pages = "";
  if (biblio.first_page) {
    pages = `, ${biblio.first_page}`;
    if (biblio.last_page && biblio.last_page !== biblio.first_page) {
      pages += `–${biblio.last_page}`;
    }
  }
  return `${source}${volume}${pages}`.trim();
}

function renderArticle(work, lang) {
  const authorships = work.authorships || [];
  const principalInvestigator = authorships.find(isLabPrincipalInvestigator);
  const isLead = principalInvestigator?.author_position === "first";
  const articleClass = isLead ? ' class="lead-author-paper"' : "";
  const topic = lang === "zh" ? "研究论文" : "Research article";
  const leadLabel = lang === "zh" ? "第一 / 共同第一作者" : "Lead or co-lead author";
  const lead = isLead ? `<span class="publication-lead">${leadLabel}</span>` : "";
  const authors = authorships.map(authorName).filter(Boolean).join(", ");
  const doi = normalizeDoi(work.doi);
  const title = escapeHtml(work.display_name || work.title || "Untitled");
  const year = Number(work.publication_year) || new Date().getUTCFullYear();
  const aria = escapeHtml(`${work.display_name || work.title || "Publication"} DOI`);

  return `<article${articleClass}><div class="publication-index"><span>00</span><time>${year}</time></div><div class="publication-copy"><div class="publication-meta"><span class="publication-topic">${topic}</span>${lead}</div><h2>${title}</h2><p class="authors">${escapeHtml(authors)}</p><p class="journal">${escapeHtml(journalLine(work))}</p></div><a class="publication-link" href="https://doi.org/${escapeHtml(doi)}" target="_blank" rel="noreferrer" aria-label="${aria}"><span class="arrow" aria-hidden="true">↗</span></a></article>`;
}

function normalizeArchive(html, lang) {
  const marker = '<div class="publication-list">';
  const start = html.indexOf(marker);
  if (start < 0) throw new Error(`Publication list marker missing for ${lang}`);
  const listStart = start + marker.length;
  const listEnd = html.indexOf("</div></section>", listStart);
  if (listEnd < 0) throw new Error(`Publication list end missing for ${lang}`);

  let list = html.slice(listStart, listEnd);
  let number = 0;
  list = list.replace(
    /(<div class="publication-index"><span>)\d+(<\/span><time>)/g,
    (_, before, after) => `${before}${String(++number).padStart(2, "0")}${after}`,
  );

  let next = html.slice(0, listStart) + list + html.slice(listEnd);
  if (lang === "zh") {
    next = next.replace(/\d+ 篇期刊论文/, `${number} 篇期刊论文`);
  } else {
    next = next.replace(/\d+ JOURNAL ARTICLES/, `${number} JOURNAL ARTICLES`);
  }
  return next;
}

async function fetchWorks() {
  const url = new URL("https://api.openalex.org/works");
  url.searchParams.set(
    "filter",
    `authorships.author.orcid:${ORCID},from_publication_date:2026-01-01,type:article`,
  );
  url.searchParams.set("sort", "publication_date:desc");
  url.searchParams.set("per-page", "100");
  url.searchParams.set("mailto", "zhao_jiaxin@zju.edu.cn");

  const response = await fetch(url, {
    headers: { "User-Agent": "quantum-polaritonics-lab-publications/1.0" },
  });
  if (!response.ok) {
    throw new Error(`OpenAlex request failed: ${response.status} ${response.statusText}`);
  }
  const data = await response.json();
  return (data.results || [])
    .filter((work) => work.doi && work.primary_location?.source?.display_name)
    .sort((a, b) => String(b.publication_date).localeCompare(String(a.publication_date)));
}

async function updatePage(file, works) {
  const original = await fs.readFile(file.path, "utf8");
  const known = existingDois(original);
  const additions = works.filter((work) => !known.has(normalizeDoi(work.doi)));

  let updated = original;
  if (additions.length) {
    const marker = '<div class="publication-list">';
    const rendered = additions.map((work) => renderArticle(work, file.lang)).join("");
    updated = updated.replace(marker, marker + rendered);
  }
  updated = normalizeArchive(updated, file.lang);

  if (updated !== original) {
    await fs.writeFile(file.path, updated, "utf8");
    console.log(`${file.path}: added ${additions.length} publication(s)`);
  } else {
    console.log(`${file.path}: already current`);
  }
}

const works = await fetchWorks();
for (const file of PAGE_FILES) {
  await updatePage(file, works);
}

