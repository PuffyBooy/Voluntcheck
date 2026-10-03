// Einmal-Prüfung für GitHub Actions (oder cron): neue Artikel suchen, bewerten, per ntfy melden, Zustand speichern.
// Läuft ohne npm install.   NTFY_TOPIC=mein-geheimes-thema node check.js
'use strict';

const fs = require('fs');
const path = require('path');
const scraper = require('./lib/scraper');
const ntfy = require('./lib/ntfy');

const STATE_DIR = process.env.STATE_DIR || path.join(__dirname, 'data');
const STATE_FILE = path.join(STATE_DIR, 'check-state.json');
const BLOCKED_FILE = process.env.BLOCKED_FILE || path.join(__dirname, 'blocked-tags.txt');
const MAX_ARTICLES = 200;

function load() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return { initialized: false, seenUrls: [], seenIds: [], failures: {}, articles: [] };
  }
}

function save(state) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  state.seenUrls.sort();
  state.seenIds.sort();
  state.articles = state.articles.slice(0, MAX_ARTICLES);
  // Eine Zeile pro Eintrag -> kleine Git-Diffs im state-Branch
  const lines = (arr) => '[\n' + arr.map((x) => '  ' + JSON.stringify(x)).join(',\n') + '\n]';
  const out = `{
"initialized": ${JSON.stringify(state.initialized)},
"failures": ${JSON.stringify(state.failures)},
"articles": ${lines(state.articles)},
"seenIds": ${lines(state.seenIds)},
"seenUrls": ${lines(state.seenUrls)}
}
`;
  fs.writeFileSync(STATE_FILE, out);
}

async function main() {
  const state = load();
  const blocked = scraper.loadBlockedFile(BLOCKED_FILE);
  const seenUrls = new Set(state.seenUrls);
  const seenIds = new Set(state.seenIds);
  const urls = await scraper.fetchAllArticleUrls();
  console.log(`Sitemap: ${urls.size} Artikel · Sperrliste: ${blocked.join(', ')}`);
  if (!ntfy.enabled()) console.log('Hinweis: NTFY_TOPIC fehlt – es wird nur protokolliert, nichts verschickt.');

  if (!state.initialized) {
    // Erster Lauf: alles Bestehende gilt als bekannt, damit keine Benachrichtigungsflut kommt.
    for (const u of urls.keys()) seenUrls.add(u);
    state.initialized = true;
    console.log(`Erster Lauf: ${urls.size} bestehende Artikel als bekannt markiert.`);
    if (ntfy.enabled())
      await ntfy.send({
        title: 'Volontärs-Alarm läuft',
        message: `${urls.size} bestehende Artikel als bekannt markiert. Ab jetzt kommen nur neue Volontärs-Artikel ohne Honorar/Sachpreis.`,
        click: scraper.BASE,
        tags: ['white_check_mark'],
        priority: 3,
      });
  } else {
    const fresh = [...urls.keys()].filter((u) => !seenUrls.has(u));
    console.log(`${fresh.length} neue Adresse(n)`);
    for (const u of fresh) {
      try {
        const a = await scraper.fetchArticle(u);
        seenUrls.add(u);
        delete state.failures[u];
        if (a.newsId && seenIds.has(a.newsId)) continue; // gleicher Artikel unter neuer Adresse
        if (a.newsId) seenIds.add(a.newsId);
        const ev = scraper.evaluate(a, blocked);
        console.log(`${ev.notify ? '🔔' : '  '} ${a.title} – ${a.author} (${a.role}) – ${ev.reason} – #${a.tags.join(' #')}`);
        if (ev.notify && ntfy.enabled()) {
          await ntfy.send({
            title: `Neu von ${a.author || 'Volontär*in'}${a.role ? ' (' + a.role + ')' : ''}`,
            message: a.title + (a.ressort ? `\n${a.ressort}` : '') + (a.tags.length ? `\n#${a.tags.join(' #')}` : ''),
            click: a.url,
            tags: ['newspaper'],
          });
        }
        state.articles.unshift({
          foundAt: new Date().toISOString(),
          notify: ev.notify,
          reason: ev.reason,
          title: a.title,
          author: a.author,
          role: a.role,
          tags: a.tags,
          url: a.url,
        });
      } catch (e) {
        // 404 = steht schon in der Sitemap, ist aber noch nicht öffentlich -> bis zu 7 Tage weiter probieren.
        const f = (state.failures[u] = state.failures[u] || { first: Date.now(), count: 0 });
        f.count++;
        const is404 = /HTTP 404/.test(e.message);
        if (!is404) console.warn(`Fehler bei ${u} (Versuch ${f.count}):`, e.message);
        if (is404 ? Date.now() - f.first > 7 * 24 * 3600 * 1000 : f.count >= 5) {
          seenUrls.add(u);
          delete state.failures[u];
        }
      }
      await new Promise((r) => setTimeout(r, 400)); // Seite nicht belasten
    }
  }

  state.seenUrls = [...seenUrls];
  state.seenIds = [...seenIds];
  save(state);
}

main().catch((e) => {
  console.error('Prüfung fehlgeschlagen:', e.message);
  process.exit(1);
});
