// Einmal-Prüfung für GitHub Actions: ausstehende (noch nicht veröffentlichte) Texte in der Artikelverwaltung
// suchen, Volontär*innen ohne Honorar/Sachpreis per ntfy melden, Zustand speichern.
// Läuft ohne npm install.   CAC_USER=… CAC_PASSWORD=… NTFY_TOPIC=… node check.js
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const scraper = require('./lib/scraper');
const ntfy = require('./lib/ntfy');
const admin = require('./lib/admin');

const STATE_DIR = process.env.STATE_DIR || path.join(__dirname, 'data');
const STATE_FILE = path.join(STATE_DIR, 'check-state.json');
const IGNORED_FILE = process.env.IGNORED_FILE || path.join(__dirname, 'ignored-authors.txt');
const MAX_LOG = 200;
const MAX_SEEN = 3000;
const ROLE_TTL = 14 * 24 * 3600 * 1000; // Rang aus dem Profil 14 Tage merken

function load() {
  let s = {};
  try {
    s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {}
  return {
    pendingInitialized: !!s.pendingInitialized,
    pendingSeen: s.pendingSeen || [],
    roles: s.roles || {},
    articles: s.pendingInitialized ? s.articles || [] : [],
    adminWarnedAt: s.adminWarnedAt || 0,
  };
}

function save(state) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  state.articles = state.articles.slice(0, MAX_LOG);
  state.pendingSeen = state.pendingSeen.slice(-MAX_SEEN);
  // Eine Zeile pro Eintrag -> kleine Git-Diffs im state-Branch
  const lines = (arr) => '[\n' + arr.map((x) => '  ' + JSON.stringify(x)).join(',\n') + '\n]';
  const out = `{
"pendingInitialized": ${JSON.stringify(state.pendingInitialized)},
"adminWarnedAt": ${JSON.stringify(state.adminWarnedAt)},
"roles": ${JSON.stringify(state.roles, null, 0)},
"articles": ${lines(state.articles)},
"pendingSeen": ${lines(state.pendingSeen)}
}
`;
  fs.writeFileSync(STATE_FILE, out);
}

/** Stabile Kennung einer Zeile: Artikel-uid aus den Links, sonst Titel (ohne Version) + Autor. */
const hash = (x) => 't:' + crypto.createHash('sha1').update(x).digest('hex').slice(0, 16);
const rowId = (r) => r.uid || hash(`${r.title}|${r.author}`);
/** Kennung im alten Format (Titel mit Datum/Version, Name mit Rang) – damit Bekanntes nicht neu gemeldet wird. */
const legacyId = (r) => hash(`${r.titleCell}|${r.author}${r.listRole ? ' ' + r.listRole : ''}`);
const isSeen = (seen, r) => seen.has(rowId(r)) || seen.has(legacyId(r));

/** Link zum Bearbeiten/Ansehen in der Artikelverwaltung, sonst die Liste. */
const rowLink = (r) => {
  const h = r.hrefs.find((x) => /artikel/i.test(x) && !/\/profil\//.test(x)) || '/artikel';
  return new URL(h, scraper.BASE).href;
};

/** Rang der Autorin/des Autors über das öffentliche Profil (mit Zwischenspeicher). */
async function roleOf(r, state) {
  if (r.listRole) return r.listRole;
  const key = r.profile || 'name:' + r.author;
  const cached = state.roles[key];
  if (cached && Date.now() - cached.at < ROLE_TTL) return cached.role;
  if (!r.profile) return '';
  const role = await scraper.fetchProfileRole(r.profile).catch(() => '');
  if (role) state.roles[key] = { role, at: Date.now() };
  await new Promise((res) => setTimeout(res, 300)); // Seite nicht belasten
  return role;
}

/** Name als sortierte Wortmenge: „Chu Michelle“ = „Michelle Chu“. */
const nameKey = (n) => String(n || '').toLowerCase().normalize('NFC').split(/[\s,]+/).filter(Boolean).sort().join(' ');

/** Ausgeschlossene Autor*innen aus ignored-authors.txt. */
function loadIgnored() {
  try {
    return new Set(
      fs.readFileSync(IGNORED_FILE, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map(nameKey)
    );
  } catch {
    return new Set();
  }
}
const IGNORED = loadIgnored();

/** Entscheidung für eine ausstehende Zeile. */
async function decide(r, state) {
  if (IGNORED.has(nameKey(r.author))) return { notify: false, reason: 'ausgeschlossen (ignored-authors.txt)', role: r.listRole || '' };
  const type = r.reliable ? admin.typeOf(r.typ) : null;
  if (type) return { notify: false, reason: admin.TYPES[type] };
  const role = await roleOf(r, state);
  if (role && !/^volont[äa]r/i.test(role)) return { notify: false, reason: `${role}, kein*e Volontär*in`, role };
  const notes = [];
  if (!role) notes.push('Rang unbekannt');
  if (type === null) notes.push('Typ unklar');
  return { notify: true, reason: 'Volontär*in, kein Honorar/Sachpreis' + (notes.length ? ` (${notes.join(', ')})` : ''), role };
}

/** Treffer-Nachricht: gut erkennbar, mit Anzahl der neuen Texte dieses Laufs. */
function hitMessage(r, i, n) {
  const count = n === 1 ? '1 neuer Text' : `${n} neue Texte (${i + 1}/${n})`;
  const by = [r.author || 'Volontär*in', r.role, r.ressort, r.school].filter(Boolean).join(' · ');
  const link = rowLink(r);
  return {
    title: `Volontärs-Alarm: ${count}`,
    message: `„${r.title}“\n${by}\n${r.status || 'Ausstehend'}${r.submitted ? ' · eingereicht ' + r.submitted : ''}${r.version > 1 ? ' · Version ' + r.version : ''}`,
    click: link,
    tags: ['rotating_light'],
    priority: 4,
    actions: [{ action: 'view', label: 'In der Verwaltung öffnen', url: link, clear: true }],
  };
}

async function main() {
  const state = load();
  const session = admin.createSession();
  if (!session.enabled) throw new Error('CAC_USER / CAC_PASSWORD fehlen – ohne Login sind ausstehende Texte nicht sichtbar');
  if (!ntfy.enabled()) console.log('Hinweis: NTFY_TOPIC fehlt – es wird nur protokolliert, nichts verschickt.');
  if (process.env.TEST_MODE === 'true' && ntfy.checkTopic()) throw new Error(ntfy.checkTopic());

  const problems = [];
  let rows;
  try {
    rows = await session.listPending();
  } catch (e) {
    await session.logout();
    await warn(state, [e.message]);
    save(state);
    throw e;
  }
  console.log(`Ausstehend: ${rows.length} Text(e)`);
  if (rows.some((r) => !r.reliable)) problems.push('Spalten der Artikelliste nicht eindeutig erkannt – Typ wird nicht geprüft');

  const seen = new Set(state.pendingSeen);
  const isTest = process.env.TEST_MODE === 'true';

  if (!state.pendingInitialized || isTest) {
    // Erster Lauf (oder Test): alles Ausstehende auswerten, aber nur eine Zusammenfassung schicken.
    const matches = [];
    for (const r of rows) {
      const ev = await decide(r, state);
      r.role = ev.role;
      console.log(`${ev.notify ? '🔔' : '  '} ${r.title} – ${r.author} (${ev.role || '?'}) – ${ev.reason} – Typ: „${r.typ || 'leer'}“`);
      if (ev.notify) matches.push(r);
      if (!state.pendingInitialized) seen.add(rowId(r));
    }
    if (isTest) {
      console.log('Beispielzeilen (zur Kontrolle der Spalten):');
      for (const r of rows.slice(0, 3)) console.log('  ', JSON.stringify({ cells: r.cells, hrefs: r.hrefs, uid: r.uid }));
    }
    const head = isTest ? 'Test vom Volontärs-Alarm' : 'Volontärs-Alarm läuft';
    const list = matches.slice(0, 8).map((r) => `• „${r.title}“ – ${r.author}`);
    if (matches.length > 8) list.push(`… und ${matches.length - 8} weitere`);
    if (ntfy.enabled())
      await ntfy.send({
        title: head,
        message:
          `Login ok · ${rows.length} ausstehende Texte, davon ${matches.length} von Volontär*innen ohne Honorar/Sachpreis` +
          (list.length ? ':\n' + list.join('\n') : '.') +
          (state.pendingInitialized ? '' : '\nAb jetzt kommt eine Nachricht für jeden neuen davon.') +
          (problems.length ? '\n⚠️ ' + problems.join('\n⚠️ ') : ''),
        click: scraper.BASE + '/artikel',
        tags: [isTest ? 'test_tube' : 'white_check_mark'],
        priority: 3,
      });
    state.pendingInitialized = true;
  } else {
    const fresh = rows.filter((r) => !isSeen(seen, r));
    console.log(`${fresh.length} neue(r) ausstehende(r) Text(e)`);
    const hits = [];
    for (const r of fresh) {
      try {
        const ev = await decide(r, state);
        r.role = ev.role;
        seen.add(rowId(r));
        console.log(`${ev.notify ? '🔔' : '  '} ${r.title} – ${r.author} (${ev.role || '?'}) – ${ev.reason}`);
        if (ev.notify) hits.push(r);
        state.articles.unshift({
          foundAt: new Date().toISOString(),
          notify: ev.notify,
          reason: ev.reason,
          title: r.title,
          author: r.author,
          role: ev.role || '',
          typ: r.typ,
          id: rowId(r),
        });
      } catch (e) {
        problems.push(`„${r.title}“: ${e.message}`);
      }
    }
    if (ntfy.enabled()) {
      for (let i = 0; i < hits.length; i++) await ntfy.send(hitMessage(hits[i], i, hits.length));
    }
  }

  await session.logout();
  if (problems.length) await warn(state, problems);
  state.pendingSeen = [...seen];
  save(state);
}

/** Probleme höchstens einmal pro Tag aufs Handy melden. */
async function warn(state, problems) {
  console.warn('Probleme:', [...new Set(problems)].join(' | '));
  if (!ntfy.enabled() || Date.now() - (state.adminWarnedAt || 0) < 24 * 3600 * 1000) return;
  state.adminWarnedAt = Date.now();
  await ntfy
    .send({
      title: 'Volontärs-Alarm: Problem',
      message: [...new Set(problems)].slice(0, 3).join('\n'),
      click: scraper.BASE + '/artikel',
      tags: ['warning'],
      priority: 3,
    })
    .catch(() => {});
}

main().catch((e) => {
  console.error('Prüfung fehlgeschlagen:', e.message);
  process.exit(1);
});
