// Einmal-Prüfung für GitHub Actions (oder cron): neue Artikel suchen, bewerten, per ntfy melden, Zustand speichern.
// Läuft ohne npm install.   NTFY_TOPIC=mein-geheimes-thema node check.js
'use strict';

const fs = require('fs');
const path = require('path');
const scraper = require('./lib/scraper');
const ntfy = require('./lib/ntfy');
const admin = require('./lib/admin');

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
"adminWarnedAt": ${JSON.stringify(state.adminWarnedAt || 0)},
"recheckedTypV2": ${JSON.stringify(!!state.recheckedTypV2)},
"articles": ${lines(state.articles)},
"seenIds": ${lines(state.seenIds)},
"seenUrls": ${lines(state.seenUrls)}
}
`;
  fs.writeFileSync(STATE_FILE, out);
}

/** Entscheidung mit Typ aus der Artikelverwaltung; Tag-Sperrliste nur, wenn der Typ nicht feststellbar ist. */
async function decide(a, blocked, session, problems) {
  if (!scraper.isVolontaer(a)) return scraper.evaluate(a, blocked);
  if (session.enabled) {
    try {
      const type = await session.specialType(a.title);
      if (type) return { notify: false, reason: `${admin.TYPES[type]} (Artikelverwaltung)` };
      if (type === '') return { notify: true, reason: 'Volontär*in, kein Honorar/Sachpreis (Artikelverwaltung)' };
      problems.push(`Typ für „${a.title}“ nicht gefunden`);
    } catch (e) {
      problems.push(e.message);
    }
  }
  const ev = scraper.evaluate(a, blocked);
  return session.enabled && ev.notify ? { ...ev, reason: ev.reason + ' – Typ nicht geprüft' } : ev;
}

/** Treffer-Nachricht: gut erkennbar, mit Anzahl der neuen Artikel dieses Laufs. */
function hitMessage(a, i, n) {
  const count = n === 1 ? '1 neuer Artikel' : `${n} neue Artikel (${i + 1}/${n})`;
  const by = [a.author || 'Volontär*in', a.role, a.ressort].filter(Boolean).join(' · ');
  return {
    title: `Volontärs-Alarm: ${count}`,
    message: `„${a.title}“\n${by}` + (a.tags.length ? `\n#${a.tags.join(' #')}` : ''),
    click: a.url,
    tags: ['rotating_light'],
    priority: 4,
    attach: a.image || undefined,
    actions: [{ action: 'view', label: 'Artikel öffnen', url: a.url, clear: true }],
  };
}

async function main() {
  const state = load();
  const session = admin.createSession();
  const problems = [];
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
    let adminInfo = 'Artikelverwaltung: nicht eingerichtet (nur Tag-Sperrliste).';
    if (session.enabled) {
      try {
        await session.login();
        adminInfo = 'Artikelverwaltung: Login ok, Typ Honorar/Sachpreis wird geprüft.';
      } catch (e) {
        adminInfo = 'Artikelverwaltung: ' + e.message;
      }
    }
    console.log(adminInfo);
    console.log(`Erster Lauf: ${urls.size} bestehende Artikel als bekannt markiert.`);
    if (ntfy.enabled())
      await ntfy.send({
        title: 'Volontärs-Alarm läuft',
        message: `${urls.size} bestehende Artikel als bekannt markiert. Ab jetzt kommen nur neue Volontärs-Artikel ohne Honorar/Sachpreis.\n${adminInfo}`,
        click: scraper.BASE,
        tags: ['white_check_mark'],
        priority: 3,
      });
  } else {
    const fresh = [...urls.keys()].filter((u) => !seenUrls.has(u));
    console.log(`${fresh.length} neue Adresse(n)`);
    const hits = [];
    for (const u of fresh) {
      try {
        const a = await scraper.fetchArticle(u);
        seenUrls.add(u);
        delete state.failures[u];
        if (a.newsId && seenIds.has(a.newsId)) continue; // gleicher Artikel unter neuer Adresse
        if (a.newsId) seenIds.add(a.newsId);
        const ev = await decide(a, blocked, session, problems);
        console.log(`${ev.notify ? '🔔' : '  '} ${a.title} – ${a.author} (${a.role}) – ${ev.reason} – #${a.tags.join(' #')}`);
        if (ev.notify) hits.push(a);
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
    // Einmalig: Artikel der letzten 48 Std. neu prüfen, die die alte Typ-Abfrage (Filter) fälschlich als
    // Honorar/Sachpreis aussortiert hat. Ab Version 2 wird die Spalte „Typ“ direkt gelesen.
    if (!state.recheckedTypV2 && session.enabled) {
      const since = Date.now() - 48 * 3600 * 1000;
      for (const e of state.articles) {
        if (e.notify || !/\(Artikelverwaltung\)$/.test(e.reason || '') || new Date(e.foundAt) < since) continue;
        try {
          const type = await session.specialType(e.title);
          if (type === null) problems.push(`Typ für „${e.title}“ nicht feststellbar`);
          if (type !== '') continue;
          e.notify = true;
          e.reason = 'Volontär*in, kein Honorar/Sachpreis (Artikelverwaltung, nachgeprüft)';
          console.log(`🔔 nachgeprüft: ${e.title} – ${e.author}`);
          hits.push({ ...e, tags: e.tags || [] });
        } catch (err) {
          problems.push(err.message);
        }
      }
      if (!problems.length) state.recheckedTypV2 = true;
    }
    if (ntfy.enabled()) {
      for (let i = 0; i < hits.length; i++) await ntfy.send(hitMessage(hits[i], i, hits.length));
    }
  }

  await session.logout();

  // Probleme mit der Artikelverwaltung höchstens einmal pro Tag melden.
  if (problems.length) {
    console.warn('Artikelverwaltung:', [...new Set(problems)].join(' | '));
    if (ntfy.enabled() && Date.now() - (state.adminWarnedAt || 0) > 24 * 3600 * 1000) {
      state.adminWarnedAt = Date.now();
      await ntfy
        .send({
          title: 'Volontärs-Alarm: Typ-Prüfung klappt nicht',
          message: [...new Set(problems)].slice(0, 3).join('\n') + '\nBis das behoben ist, gilt nur die Tag-Sperrliste.',
          tags: ['warning'],
          priority: 3,
        })
        .catch(() => {});
    }
  }

  state.seenUrls = [...seenUrls];
  state.seenIds = [...seenIds];
  save(state);

  if (process.env.TEST_MODE === 'true') await selfTest(urls, blocked);
}

/** Testlauf (Knopf in GitHub Actions): Testnachricht + Login + Typ des neuesten Volontärs-Artikels. */
async function selfTest(urls, blocked) {
  const lines = [];
  const topicProblem = ntfy.checkTopic();
  console.log(`ntfy: ${topicProblem || `Thema gesetzt (${ntfy.topicLength()} Zeichen)`}`);

  const session = admin.createSession();
  const vols = [];
  const recent = [...urls.entries()].sort((a, b) => (b[1] || '').localeCompare(a[1] || '')).slice(0, 25);
  for (const [u] of recent) {
    const a = await scraper.fetchArticle(u).catch(() => null);
    if (a && scraper.isVolontaer(a)) vols.push(a);
    if (vols.length >= 5) break;
  }
  const latest = vols[0] || null;
  if (!session.enabled) {
    lines.push('Artikelverwaltung: CAC_USER / CAC_PASSWORD fehlen');
    for (const a of vols) lines.push(`„${a.title}“ → ${scraper.evaluate(a, blocked).reason}`);
  } else {
    try {
      await session.login();
      lines.push('Artikelverwaltung: Login ok');
      lines.push('Letzte Volontärs-Artikel (Spalte „Typ“):');
      for (const a of vols) {
        const row = await session.findRow(a.title);
        if (!row) {
          lines.push(`• „${a.title}“ → NICHT gefunden`);
          continue;
        }
        const type = await session.specialType(a.title);
        const label = type === null ? 'Typ-Spalte nicht erkennbar' : type ? admin.TYPES[type] : 'kein Honorar/Sachpreis';
        lines.push(`• „${a.title}“ → ${label} (Typ: „${row.typ || 'leer'}“)`);
        console.log('  Zeile:', row.cells.join(' | '));
      }
    } catch (e) {
      lines.push('Artikelverwaltung: ' + e.message);
    }
    await session.logout();
  }
  for (const l of lines) console.log(l);

  if (topicProblem) throw new Error(topicProblem);
  await ntfy.send({ title: 'Test vom Volontärs-Alarm', message: lines.join('\n'), click: latest ? latest.url : scraper.BASE, tags: ['test_tube'], priority: 4 });
  console.log('Testnachricht an ntfy verschickt.');
}

main().catch((e) => {
  console.error('Prüfung fehlgeschlagen:', e.message);
  process.exit(1);
});
