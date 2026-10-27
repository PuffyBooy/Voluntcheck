// Einmal-Prüfung für GitHub Actions: ausstehende (noch nicht veröffentlichte) Texte in der Artikelverwaltung
// suchen. Auto-Claim (Standard): Texte von Volontär*innen bis Version 3 claimen (= Bearbeiten-Seite aufrufen, reserviert
// den Text eine Stunde) und jeden Claim per ntfy melden. Mit AUTO_CLAIM=false nur melden wie früher.
// Läuft ohne npm install.   CAC_USER=… CAC_PASSWORD=… NTFY_TOPIC=… node check.js
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const scraper = require('./lib/scraper');
const ntfy = require('./lib/ntfy');
const admin = require('./lib/admin');
const honorarnote = require('./lib/honorarnote');
const article = require('./lib/article');
const history = require('./lib/history');
const budget = require('./lib/budget');

const STATE_DIR = process.env.STATE_DIR || path.join(__dirname, 'data');
const STATE_FILE = path.join(STATE_DIR, 'check-state.json');
const IGNORED_FILE = process.env.IGNORED_FILE || path.join(__dirname, 'ignored-authors.txt');
const MAX_LOG = 200;
const MAX_SEEN = 3000;
const ROLE_TTL = 14 * 24 * 3600 * 1000; // Rang aus dem Profil 14 Tage merken
// Bot-Schalter (Workflow „Bot-Schalter“ schreibt mode.json in den state-Branch):
//   korrigieren – claimen + Textkontrolle · claimen – nur claimen · benachrichtigen – nur melden · aus – nichts
// Alte Werte: an = korrigieren, nur-melden = benachrichtigen.
const MODE = (() => {
  let m = 'korrigieren';
  try {
    m = JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'mode.json'), 'utf8')).mode || m;
  } catch {}
  return { an: 'korrigieren', 'nur-melden': 'benachrichtigen' }[m] || m;
})();
const AUTO_CLAIM = process.env.AUTO_CLAIM !== 'false' && (MODE === 'korrigieren' || MODE === 'claimen');
const KORRIGIEREN = MODE === 'korrigieren';
const MAX_VERSION = +(process.env.MAX_VERSION || 3); // Version 1–3 claimen, ab 4 nicht
// Höchstens so viele Texte gleichzeitig reserviert: Einstellung von der Steuerzentrale (einstellungen.json im Branch
// state, Workflow „Bot-Einstellung“), sonst MAX_ACTIVE, sonst 3.
const MAX_ACTIVE = (() => {
  let n;
  try {
    n = JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'einstellungen.json'), 'utf8')).maxGleichzeitig;
  } catch {}
  if (!Number.isInteger(n)) n = Math.trunc(+(process.env.MAX_ACTIVE || 3)) || 3;
  return Math.min(10, Math.max(1, n));
})();
// Turbo: auf Knopfdruck X Minuten lang alle 30 s prüfen und sofort claimen, ohne Gleichzeitig-Limit (max. TURBO_MAX_CLAIMS).
const TURBO_MIN = Math.min(120, Math.max(0, +(process.env.TURBO_MINUTES || 0)));
const TURBO_MAX_FEHLER = 10; // so viele Runden in Folge fehlgeschlagen (≈ 5 Min.) → Turbo abbrechen statt Minuten zu verbrauchen
const TURBO_EVERY_S = 30;
const TURBO_MAX_CLAIMS = 10;
let turboActive = false;
let turboLeft = TURBO_MAX_CLAIMS; // verbleibende Claims in diesem Turbo-Durchgang
// Zufällige Wartezeit vor dem Claim (Minuten). Derzeit AUS (0). Einschalten: Repo-Variable CLAIM_DELAY_MAX, z. B. 20.
const DELAY_MAX_MIN = Math.max(0, +(process.env.CLAIM_DELAY_MAX || 0));
const CLAIM_MINUTES = 60;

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
    claimInitialized: !!s.claimInitialized,
    claimed: s.claimed || [],
    active: s.active || [], // [{ key, rowId, at }] – laufende Reservierungen
    queue: s.queue || {}, // { key: { after, waitNotified } } – gewürfelte Wartezeit pro Text
  };
}

function save(state) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  state.articles = state.articles.slice(0, MAX_LOG);
  state.pendingSeen = state.pendingSeen.slice(-MAX_SEEN);
  state.claimed = state.claimed.slice(-MAX_SEEN);
  // Eine Zeile pro Eintrag -> kleine Git-Diffs im state-Branch
  const lines = (arr) => '[\n' + arr.map((x) => '  ' + JSON.stringify(x)).join(',\n') + '\n]';
  const out = `{
"pendingInitialized": ${JSON.stringify(state.pendingInitialized)},
"adminWarnedAt": ${JSON.stringify(state.adminWarnedAt)},
"claimInitialized": ${JSON.stringify(state.claimInitialized)},
"active": ${JSON.stringify(state.active)},
"queue": ${JSON.stringify(state.queue)},
"roles": ${JSON.stringify(state.roles, null, 0)},
"articles": ${lines(state.articles)},
"pendingSeen": ${lines(state.pendingSeen)},
"claimed": ${lines(state.claimed)}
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

/** Kennung für Claims: dieselbe Arbeit, aber jede eingereichte Version zählt extra. */
const claimKey = (r) => `${rowId(r)}#v${r.version || 0}`;
const editHref = (r) => r.hrefs.find((x) => /^\/artikel\/edit\//.test(x)) || '';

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
  // Gleiche Regeln wie beim Claimen (Typ egal, Version ≤ MAX_VERSION) – nur ohne Claim.
  if (r.version > MAX_VERSION) return { notify: false, reason: `Version ${r.version} (> ${MAX_VERSION})`, role: r.listRole || '' };
  const role = await roleOf(r, state);
  if (role && !/^volont[äa]r/i.test(role)) return { notify: false, reason: `${role}, kein*e Volontär*in`, role };
  return { notify: true, reason: 'Volontär*in, Version ' + (r.version || '?') + (role ? '' : ' (Rang unbekannt)'), role };
}

/** Soll dieser Text geclaimt werden? Volontär*in, Version ≤ MAX_VERSION, nicht ausgeschlossen. Typ egal. */
async function claimDecision(r, state) {
  if (IGNORED.has(nameKey(r.author))) return { claim: false, reason: 'ausgeschlossen (ignored-authors.txt)' };
  if (r.version > MAX_VERSION) return { claim: false, reason: `Version ${r.version} (> ${MAX_VERSION})` };
  const role = await roleOf(r, state);
  if (!role) return { claim: false, reason: 'Rang unbekannt', role };
  if (!/^volont[äa]r/i.test(role)) return { claim: false, reason: `${role}, kein*e Volontär*in`, role };
  if (!editHref(r)) return { claim: false, reason: 'kein Bearbeiten-Link', role };
  return { claim: true, reason: 'Volontär*in, Version ' + (r.version || '?'), role };
}

const typLabel = (r) => ({ fee: 'Honorar', prize: 'Sachpreis' })[admin.typeOf(r.typ)] || 'Thema/kein Typ';
/** Nachricht schicken, ohne den Lauf abzubrechen – sonst ginge der Zustand (z. B. frische Claims) verloren. */
async function notify(msg, problems) {
  if (!ntfy.enabled()) return;
  try {
    await ntfy.send(msg);
  } catch (e) {
    console.error('Nachricht nicht verschickt:', e.message);
    problems.push(e.message);
  }
}

const hhmm = (d) => d.toLocaleTimeString('de-AT', { timeZone: 'Europe/Vienna', hour: '2-digit', minute: '2-digit' });

/** Textkontrolle: geclaimte Bearbeiten-Seite auslesen, Version speichern und zur Prüfung vormerken. */
function remember(r, res, problems) {
  if (!res.html) return;
  try {
    const a = article.parseEditPage(res.html, { url: new URL(editHref(r), scraper.BASE).href });
    const liste = { author: r.author, listRole: r.listRole, profile: r.profile ? new URL(r.profile, scraper.BASE).href : '', submitted: r.submitted, school: r.school };
    // Version immer speichern (für den Vergleich später), zur Prüfung vormerken nur im Modus „korrigieren“
    history.saveVersion(STATE_DIR, { version: r.version || 0, gelesenAm: new Date().toISOString(), editLink: a.url, liste, artikel: a });
    if (KORRIGIEREN) history.enqueue(STATE_DIR, { newsId: a.newsId, version: r.version || 0, titel: a.titel });
    console.log(`    ausgelesen: Artikel ${a.newsId} · ${a.kategorie} · ${a.typ} · ${a.zeichen} Zeichen · ${a.bilder.length} Bild(er)`);
  } catch (e) {
    console.log('    Auslesen fehlgeschlagen:', e.message);
    problems.push(`„${r.title}“: ${e.message}`);
  }
}

/** Gibt es Texte, die die Textkontrolle prüfen soll? → Ausgabe für den nächsten Job im Workflow. */
async function signalReview() {
  // Alte Versionen (Texte von Schüler*innen) nach 180 Tagen löschen – bei jedem Lauf, auch ohne Textkontrolle.
  const removed = history.prune(STATE_DIR);
  if (removed) console.log(`${removed} alte Textversion(en) gelöscht (älter als 180 Tage)`);
  if (!KORRIGIEREN || !process.env.GITHUB_OUTPUT || process.env.HAS_REVIEW_KEY !== 'true') return;
  if (!history.queue(STATE_DIR).length) return;
  const TK = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')).textkontrolle;
  const limit = budget.limitReached(STATE_DIR, TK);
  if (limit) {
    // Monatslimit: nur noch claimen. Einmal pro Monat Bescheid geben.
    console.log(`Textkontrolle pausiert – Monatslimit erreicht (${limit})`);
    let first = false;
    budget.update(STATE_DIR, (m) => {
      first = !m.limitGemeldet;
      m.limitGemeldet = true;
    });
    if (first)
      await notify(
        { title: '⏸️ Textkontrolle pausiert (Monatslimit)', message: `${limit}. Bis Monatsende wird nur noch geclaimt. Limits in config.json (maxDollarProMonat, maxMinutenProMonat).`, tags: ['pause_button'], priority: 3 },
        []
      );
    return;
  }
  fs.appendFileSync(process.env.GITHUB_OUTPUT, 'zu_pruefen=true\n');
}

/** Nachricht nach einem Claim-Versuch. */
function claimMessage(r, res, i, n) {
  const link = new URL(editHref(r), scraper.BASE).href;
  const count = n > 1 ? ` (${i + 1}/${n})` : '';
  const by = [r.author, r.role, r.ressort].filter(Boolean).join(' · ');
  const info = `${typLabel(r)} · Version ${r.version || '?'}${r.submitted ? ' · eingereicht ' + r.submitted : ''}`;
  if (res.ok)
    return {
      title: `✅ Geclaimt${count}: ${r.title}`.slice(0, 200),
      message: `${by}\n${info}\nFür dich reserviert bis ca. ${hhmm(new Date(Date.now() + CLAIM_MINUTES * 60000))}` + (res.notice ? `\nSeite: ${res.notice}` : ''),
      click: link,
      tags: ['lock'],
      priority: 4,
      actions: [{ action: 'view', label: 'Bearbeiten öffnen', url: link, clear: true }],
    };
  return {
    title: `⚠️ Nicht geclaimt${count}: ${r.title}`.slice(0, 200),
    message:
      `${by}\n${info}\n` +
      (res.error || res.lockedByOther || (res.isLogin ? 'Login abgelaufen' : !res.hasForm ? 'Bearbeiten-Seite nicht erkannt' : `HTTP ${res.status}`)) +
      (res.notice ? `\nSeite: ${res.notice}` : ''),
    click: link,
    tags: ['warning'],
    priority: 4,
    actions: [{ action: 'view', label: 'Selbst öffnen', url: link, clear: true }],
  };
}

/** Treffer-Nachricht: gut erkennbar, mit Anzahl der neuen Texte dieses Laufs. */
function hitMessage(r, i, n) {
  const count = n === 1 ? '1 neuer Text' : `${n} neue Texte (${i + 1}/${n})`;
  const by = [r.author || 'Volontär*in', r.role, typLabel(r), r.ressort, r.school].filter(Boolean).join(' · ');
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

async function main(session = admin.createSession(), { keepSession = false } = {}) {
  const state = load();
  if (!session.enabled) throw new Error('CAC_USER / CAC_PASSWORD fehlen – ohne Login sind ausstehende Texte nicht sichtbar');
  if (!ntfy.enabled()) console.log('Hinweis: NTFY_TOPIC fehlt – es wird nur protokolliert, nichts verschickt.');
  if (process.env.TEST_MODE === 'true' && ntfy.checkTopic()) throw new Error(ntfy.checkTopic());

  const problems = [];
  let rows;
  try {
    rows = await session.listPending();
  } catch (e) {
    // Im Turbo angemeldet bleiben – Abmelden könnte frühere Claims dieser Sitzung freigeben.
    if (!keepSession) await session.logout();
    await warn(state, [e.message]);
    save(state);
    throw e;
  }
  console.log(`Ausstehend: ${rows.length} Text(e)`);
  if (rows.some((r) => !r.reliable)) problems.push('Spalten der Artikelliste nicht eindeutig erkannt – Typ wird nicht geprüft');

  const seen = new Set(state.pendingSeen);
  const isTest = process.env.TEST_MODE === 'true';
  let claimedNow = 0;

  if (AUTO_CLAIM) {
    const claimed = new Set(state.claimed);
    const due = [];
    const skipped = [];
    for (const r of rows) {
      const d = await claimDecision(r, state);
      r.role = d.role || r.listRole || '';
      const key = claimKey(r);
      const done = claimed.has(key);
      console.log(`${d.claim ? (done ? '✔' : '→') : ' '} ${r.title} – ${r.author} (${r.role || '?'}) – v${r.version} – ${typLabel(r)} – ${d.reason}${done ? ' – schon erledigt' : ''}`);
      // Zur Kontrolle: welche Links hat eine Zeile ohne Bearbeiten-Knopf (gesperrt von jemand anderem?)
      if (d.reason === 'kein Bearbeiten-Link') console.log('    Links:', JSON.stringify(r.hrefs), '· Aktionen:', JSON.stringify(r.cells[r.cells.length - 1] || ''));
      if (d.claim && !done) due.push(r);
      else if (!d.claim && !isSeen(seen, r)) skipped.push({ r, reason: d.reason });
      seen.add(rowId(r));
    }

    if (isTest || !state.claimInitialized) {
      // Test oder erster Lauf mit Auto-Claim: NICHTS claimen, nur auflisten. Beim ersten Lauf gelten die gerade
      // wartenden Texte als erledigt (könnten schon von jemandem bearbeitet werden) – geclaimt werden nur neue.
      if (!isTest) for (const r of due) claimed.add(claimKey(r));
      const list = due.slice(0, 8).map((r) => `• „${r.title}“ – ${r.author} (v${r.version}, ${typLabel(r)})`);
      if (due.length > 8) list.push(`… und ${due.length - 8} weitere`);
      if (ntfy.enabled())
        await ntfy.send({
          title: isTest ? 'Test: Auto-Claim (nichts geclaimt)' : 'Auto-Claim ist aktiv',
          message:
            `Login ok · ${rows.length} ausstehende Texte, ${due.length} passen (Volontär*in, bis Version ${MAX_VERSION})` +
            (list.length ? ':\n' + list.join('\n') : '.') +
            (isTest
              ? '\nIm Test wird nichts geclaimt.'
              : '\nDiese wurden NICHT geclaimt (könnten schon bearbeitet werden). Ab jetzt wird jeder neue passende Text automatisch geclaimt.') +
            (problems.length ? '\n⚠️ ' + problems.join('\n⚠️ ') : ''),
          click: scraper.BASE + '/artikel',
          tags: [isTest ? 'test_tube' : 'white_check_mark'],
          priority: 3,
        });
      if (isTest) {
        console.log('Beispielzeilen (zur Kontrolle der Spalten):');
        for (const r of rows.slice(0, 3)) console.log('  ', JSON.stringify({ cells: r.cells, hrefs: r.hrefs }));
      }
      if (!isTest) state.claimInitialized = true;
      state.pendingInitialized = true;
    } else {
      const now = Date.now();
      const pendingIds = new Set(rows.map(rowId));
      // Punkt 6: Reservierung zählt nur, solange sie läuft (1 Std.) und der Text noch ausstehend ist.
      state.active = state.active.filter((a) => now - a.at < CLAIM_MINUTES * 60000 && pendingIds.has(a.rowId));
      // Punkt 1: pro Text einmal eine zufällige Wartezeit würfeln und merken.
      const dueKeys = new Set(due.map(claimKey));
      for (const k of Object.keys(state.queue)) if (!dueKeys.has(k)) delete state.queue[k];
      for (const r of due) {
        const k = claimKey(r);
        if (!state.queue[k]) state.queue[k] = { after: now + Math.floor(Math.random() * (DELAY_MAX_MIN + 1)) * 60000 };
      }
      const ready = due.filter((r) => !DELAY_MAX_MIN || state.queue[claimKey(r)].after <= now); // Wartezeit aus → sofort
      const waiting = due.length - ready.length;
      if (waiting) console.log(`${waiting} Text(e) warten noch auf ihre zufällige Wartezeit`);
      // Punkt 5: zufällige Reihenfolge statt immer der neueste zuerst – aber Erstversionen vor Folgeversionen.
      for (let i = ready.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ready[i], ready[j]] = [ready[j], ready[i]];
      }
      ready.sort((a, b) => (a.version || 0) - (b.version || 0));
      const slots = turboActive ? turboLeft : Math.max(0, MAX_ACTIVE - state.active.length);
      const batch = ready.slice(0, slots);
      console.log(`Aktive Reservierungen: ${state.active.length}/${MAX_ACTIVE} · bereit: ${ready.length} · jetzt: ${batch.length}`);
      // Texte, die bereit wären, aber kein Platz frei ist: einmal Bescheid geben.
      for (const r of ready.slice(slots)) {
        const q = state.queue[claimKey(r)];
        if (q.waitNotified) continue;
        q.waitNotified = true;
        const full = turboActive ? `Turbo-Obergrenze (${TURBO_MAX_CLAIMS}) erreicht` : `Schon ${MAX_ACTIVE} Texte reserviert`;
        await notify(
          {
            title: `⏳ Wartet: ${r.title}`.slice(0, 200),
            message: `${[r.author, r.role, r.ressort].filter(Boolean).join(' · ')}\n${typLabel(r)} · Version ${r.version || '?'}\n${full} – wird geclaimt, sobald ein Platz frei ist (falls noch ausstehend).`,
            click: new URL(editHref(r), scraper.BASE).href,
            tags: ['hourglass'],
            priority: 3,
          },
          problems
        );
      }
      for (let i = 0; i < batch.length; i++) {
        const r = batch[i];
        let res;
        try {
          res = await session.claim(editHref(r));
        } catch (e) {
          res = { ok: false, error: e.message };
        }
        claimed.add(claimKey(r)); // nicht wiederholen, auch wenn es nicht geklappt hat
        delete state.queue[claimKey(r)];
        if (res.ok) {
          claimedNow++;
          state.active.push({ key: claimKey(r), rowId: rowId(r), at: Date.now(), href: editHref(r), title: r.title });
          remember(r, res, problems);
        }
        console.log(`${res.ok ? '✅ geclaimt' : '⚠️ nicht geclaimt'}: ${r.title} – ${JSON.stringify({ status: res.status, path: res.finalPath, title: res.title, notice: res.notice, locked: res.lockedByOther, form: res.hasForm, error: res.error })}`);
        state.articles.unshift({
          foundAt: new Date().toISOString(),
          claimed: !!res.ok,
          reason: res.ok ? 'geclaimt' : res.error || res.lockedByOther || 'Claim fehlgeschlagen',
          title: r.title,
          author: r.author,
          role: r.role,
          version: r.version,
          typ: typLabel(r),
          id: claimKey(r),
        });
        await notify(claimMessage(r, res, i, batch.length), problems);
        await new Promise((res2) => setTimeout(res2, 500));
      }
      for (const { r, reason } of skipped)
        state.articles.unshift({ foundAt: new Date().toISOString(), claimed: false, reason, title: r.title, author: r.author, role: r.role, version: r.version, typ: typLabel(r), id: claimKey(r) });
    }
    state.claimed = [...claimed];
  } else if (!state.pendingInitialized || isTest) {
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
          `Login ok · ${rows.length} ausstehende Texte, davon ${matches.length} passend (Volontär*in, Version ≤ ${MAX_VERSION})` +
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
    for (let i = 0; i < hits.length; i++) await notify(hitMessage(hits[i], i, hits.length), problems);
  }

  // Nach einem Claim nicht abmelden – sonst gibt die Seite die Reservierung womöglich wieder frei.
  if (!claimedNow && !keepSession) await session.logout();
  if (problems.length) await warn(state, problems);
  state.pendingSeen = [...seen];
  save(state);
  honorarnote.ensure(path.join(STATE_DIR, 'honorarnote', 'honorarnote-textbearbeitung.md'));
  return claimedNow;
}

/** Turbo: eine Sitzung, alle 30 s prüfen, sofort claimen – bis die Zeit um ist oder TURBO_MAX_CLAIMS erreicht sind. */
async function turbo() {
  turboActive = true;
  const session = admin.createSession();
  const end = Date.now() + TURBO_MIN * 60000;
  let total = 0;
  let rounds = 0;
  let fehlerInFolge = 0;
  let abbruch = '';
  if (ntfy.enabled())
    await ntfy.send({
      title: `⚡ Turbo an – ${TURBO_MIN} Min.`,
      message: `Prüft alle ${TURBO_EVERY_S} Sekunden und claimt sofort, ohne Gleichzeitig-Limit (höchstens ${TURBO_MAX_CLAIMS}).`,
      tags: ['zap'],
      priority: 3,
    });
  while (Date.now() < end && total < TURBO_MAX_CLAIMS) {
    rounds++;
    try {
      const n = await main(session, { keepSession: true });
      total += n;
      turboLeft -= n;
      fehlerInFolge = 0;
    } catch (e) {
      console.error(`Turbo-Runde ${rounds} fehlgeschlagen:`, e.message);
      if (++fehlerInFolge >= TURBO_MAX_FEHLER) {
        abbruch = `${fehlerInFolge} Runden in Folge fehlgeschlagen (${e.message.slice(0, 120)})`;
        break;
      }
    }
    const wait = Math.min(TURBO_EVERY_S * 1000, end - Date.now());
    if (wait > 0 && total < TURBO_MAX_CLAIMS) await new Promise((r) => setTimeout(r, wait));
  }
  if (!total) await session.logout();
  console.log(`Turbo beendet: ${rounds} Runden, ${total} geclaimt.${abbruch ? ' Abgebrochen: ' + abbruch : ''}`);
  if (ntfy.enabled())
    await ntfy.send({
      title: `⚡ Turbo ${abbruch ? 'abgebrochen' : 'aus'} – ${total} geclaimt`,
      message:
        `${rounds} Prüfungen in ${Math.max(1, Math.round((Date.now() - (end - TURBO_MIN * 60000)) / 60000))} von ${TURBO_MIN} Min.` +
        (total >= TURBO_MAX_CLAIMS ? ` Obergrenze von ${TURBO_MAX_CLAIMS} erreicht.` : '') +
        (abbruch ? `\n⚠️ ${abbruch}` : ''),
      tags: [abbruch ? 'warning' : 'zap'],
      priority: abbruch ? 4 : 3,
    });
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

const isTestRun = process.env.TEST_MODE === 'true';
if (MODE === 'aus' && !isTestRun && !TURBO_MIN) {
  // Ausgeschaltet: nichts prüfen, nichts claimen. Test und Turbo laufen trotzdem (bewusst von Hand gestartet).
  console.log('Bot ist AUS (Bot-Schalter) – nichts zu tun.');
  process.exit(0);
}
console.log(`Bot-Schalter: ${MODE}`);
(TURBO_MIN && AUTO_CLAIM && !isTestRun ? turbo() : main()).then(signalReview, (e) => {
  console.error('Prüfung fehlgeschlagen:', e.message);
  process.exit(1);
});
