// Liest campus a college aus – nur öffentliche Seiten, kein Server-Zugriff nötig.
'use strict';

const BASE = 'https://www.campus-a-college.at';
const SITEMAP_INDEX = BASE + '/?type=1533906435';
const UA = 'cac-volontaer-alarm/1.0 (privater Benachrichtigungsdienst der Redaktion)';

async function get(url, { timeoutMs = 20000 } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'de-AT,de' }, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} für ${url}`);
    return await res.text();
  } finally {
    clearTimeout(t);
  }
}

const decode = (s) =>
  String(s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));

const stripTags = (s) => decode(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** Alle Artikel-URLs aus der News-Sitemap (alle Seiten). */
async function fetchAllArticleUrls() {
  const index = await get(SITEMAP_INDEX);
  const sitemapUrls = [...index.matchAll(/<loc>([^<]*sitemap=news[^<]*)<\/loc>/g)].map((m) => decode(m[1]));
  if (!sitemapUrls.length) throw new Error('Keine News-Sitemap im Sitemap-Index gefunden');
  const urls = new Map(); // url -> lastmod
  for (const sm of sitemapUrls) {
    const xml = await get(sm, { timeoutMs: 45000 });
    for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
      const loc = /<loc>([^<]+)<\/loc>/.exec(m[1]);
      if (!loc) continue;
      const u = decode(loc[1]).trim();
      if (!u.includes('/news/detail/')) continue;
      const lm = /<lastmod>([^<]+)<\/lastmod>/.exec(m[1]);
      urls.set(u, lm ? lm[1].trim() : '');
    }
  }
  if (urls.size < 100) throw new Error(`Sitemap verdächtig klein (${urls.size} Artikel) – breche ab`);
  return urls;
}

/** Artikelseite parsen. */
function parseArticle(html, url) {
  const aStart = html.indexOf('<article');
  const aEnd = html.indexOf('</article>', aStart);
  const art = aStart >= 0 ? html.slice(aStart, aEnd > aStart ? aEnd : undefined) : html;
  const h1Pos = art.indexOf('<h1');
  const head = h1Pos > 0 ? art.slice(0, h1Pos) : '';

  const title =
    stripTags((/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(art) || [])[1]) ||
    decode((/<meta property="og:title" content="([^"]*)"/.exec(html) || [])[1]);

  const headerBits = [...head.matchAll(/<span class="after:mx-2[^"]*"[^>]*>([\s\S]*?)<\/span>/g)].map((m) => stripTags(m[1]));

  // Autorenblock: Name, Rang, Schule, Datum
  const aPos = art.indexOf('itemprop="author"');
  const authorHtml = aPos >= 0 ? art.slice(aPos, aPos + 9000) : '';
  const author = stripTags((/itemprop="name">([\s\S]*?)<\/span>/.exec(authorHtml) || [])[1]);
  const profilePath = (/href="(\/profil\/[^"]+)"/.exec(authorHtml) || [])[1] || '';
  const blockText = stripTags(authorHtml.slice(0, authorHtml.indexOf('newsTeaser') > 0 ? authorHtml.indexOf('newsTeaser') : undefined));

  let role = '';
  let school = '';
  const rs = /([A-Za-zÄÖÜäöüß*]+)\s·\s(.+?)(?=\s+\d+\s+Kommentar|\s+\d{2}\.\d{2}\.\d{4}|\s+\d+\s+Min\.|$)/.exec(blockText);
  if (rs) {
    role = rs[1];
    school = rs[2].trim().slice(0, 120);
  } else {
    const r2 = /\b(Chefredakteur(?:\*?in)?|Redakteur(?:\*?in)?|Volontär(?:\*?in)?|Administrator\*in|Praktikant(?:\*?in)?)\b/.exec(blockText);
    if (r2) role = r2[1];
  }
  const rank = (/\b(TOP \d+ Autor(?:in)?)\b/.exec(blockText) || [])[1] || '';
  const date = (/(\d{2}\.\d{2}\.\d{4})/.exec(blockText) || [])[1] || '';

  const teaser = stripTags((/class="newsTeaser[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(art) || [])[1]);
  const ogImages = [...html.matchAll(/<meta property="og:image" content="([^"]*)"/g)].map((m) => decode(m[1]));
  const image = ogImages.find((u) => !/og-image/.test(u)) || '';
  const tags = [...new Set([...art.matchAll(/href="\/tags\/tag\/([^"]+)"/g)].map((m) => decode(m[1]).toLowerCase()))];
  const newsId = (/md-newsimg-(\d+)/.exec(html) || [])[1] || '';

  return {
    id: newsId || url,
    newsId,
    url,
    title,
    author,
    profileUrl: profilePath ? BASE + profilePath : '',
    role,
    rank,
    school,
    date,
    ressort: headerBits[0] || '',
    region: headerBits.length > 2 ? headerBits[1] : '',
    kategorie: headerBits.length > 1 ? headerBits[headerBits.length - 1] : '',
    tags,
    teaser,
    image,
  };
}

async function fetchArticle(url) {
  return parseArticle(await get(url), url);
}

/** Rang aus einer öffentlichen Profilseite, z. B. „Volontär*in · 17 Jahre · Schule“. */
async function fetchProfileRole(profileUrl) {
  const html = await get(new URL(profileUrl, BASE).href);
  const main = html.slice(Math.max(0, html.indexOf('id="contentSection"')));
  const text = stripTags(main.replace(/<script[\s\S]*?<\/script>/g, ' '));
  const m = /\b(Chefredakteur(?:\*?in)?|Redakteur(?:\*?in)?|Volontär(?:\*?in)?|Praktikant(?:\*?in)?|Administrator(?:\*?in)?|Autor(?:\*?in)?|Schüler(?:\*?in)?)\s·/.exec(text);
  return m ? m[1] : '';
}

const isVolontaer = (a) => /^volont[äa]r/i.test(a.role || '');

/** Sperrmuster: exakter Tag, oder mit * als Platzhalter (z. B. "beobachtungen*"). */
function matchBlocked(tags, patterns) {
  for (const p of patterns) {
    const pat = String(p).trim().toLowerCase();
    if (!pat) continue;
    const re = new RegExp('^' + pat.replace(/[.+?^${}()|[\]\\/]/g, '\\$&').replace(/\*/g, '.*') + '$');
    const hit = tags.find((t) => re.test(t));
    if (hit) return { tag: hit, pattern: pat };
  }
  return null;
}

/** Entscheidung: benachrichtigen oder nicht (mit Begründung). */
function evaluate(a, blockedPatterns) {
  if (!isVolontaer(a)) return { notify: false, reason: a.role ? `${a.role}, kein*e Volontär*in` : 'Rang nicht erkennbar' };
  const b = matchBlocked(a.tags || [], blockedPatterns);
  if (b) return { notify: false, reason: `Honorar/Sachpreis (Tag „${b.tag}“)` };
  return { notify: true, reason: 'Volontär*in, kein Honorar/Sachpreis' };
}

/** Sperrliste aus Datei lesen: ein Tag pro Zeile; "# ..." ist Kommentar, "#uniqa" zählt als Tag "uniqa". */
function loadBlockedFile(file) {
  return require('fs')
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^#(\s|$)/.test(l))
    .map((l) => l.replace(/^#/, '').split(/\s/)[0].toLowerCase());
}

module.exports = { fetchProfileRole, loadBlockedFile, fetchAllArticleUrls, fetchArticle, parseArticle, evaluate, matchBlocked, isVolontaer, BASE };

// Schnelltest:  node lib/scraper.js <artikel-url>
if (require.main === module) {
  (async () => {
    const url = process.argv[2] || BASE + '/news/detail/redbull-rookies-cup-benat-fernandez-ist-champion';
    const a = await fetchArticle(url);
    console.log(a, evaluate(a, ['burgenland-tourismus']));
  })().catch((e) => { console.error(e); process.exit(1); });
}
