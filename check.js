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
const team = require('./lib/team');
const profile = require('./lib/profile');

const STATE_DIR = process.env.STATE_DIR || path.join(__dirname, 'data');
const STATE_FILE = path.join(STATE_DIR, 'check-state.json');
// Start dieser Prüfung – kommt in lauf.json (daran misst der Workflow-Schritt „Zeitfenster und Takt“ den Abstand)
const START = new Date().toISOString();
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
const MAX_VERSION = +(process.env.MAX_VERSION || 5); // Kontrollregeln (ab 20.11.2026): Version 1 bis einschließlich 5 – ab 6 nicht
// Einstellungen von der Steuerzentrale (einstellungen.json im Branch state, Workflow „Bot-Einstellung“) – einmal lesen.
const SETTINGS = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'einstellungen.json'), 'utf8')) || {};
  } catch {
    return {};
  }
})();
// Höchstens so viele Texte gleichzeitig reserviert: Einstellung von der Steuerzentrale, sonst MAX_ACTIVE, sonst 3.
const MAX_ACTIVE = (() => {
  let n = SETTINGS.maxGleichzeitig;
  if (!Number.isInteger(n)) n = Math.trunc(+(process.env.MAX_ACTIVE || 3)) || 3;
  return Math.min(10, Math.max(1, n));
})();
// Wer claimt? (Steuerzentrale → „Wer claimt?“; fehlt ein Wert, ist er an wie bisher)
//   ichClaimen aus  – für Alex nichts claimen, passende Texte gehen reihum ans Team, Alex bekommt Alarme
//   teamClaimen aus – für niemanden aus dem Team claimen; Benachrichtigungen ans Team laufen weiter
const ICH_CLAIMEN = SETTINGS.ichClaimen !== false;
const TEAM_CLAIMEN = SETTINGS.teamClaimen !== false;
// Prüf-Takt (Steuerzentrale → Prüf-Takt): alle intervallMin Minuten zwischen vonStunde und bisStunde (Wien, bis exklusiv),
// nur an den Wochentagen tage (ISO: 1 = Mo … 7 = So). Übersprungen wird schon im Workflow (Schritt „Zeitfenster und Takt“,
// dieselben Standardwerte) – hier nur für lauf.json und den Bot-Puls im Geldfass. Fehlt ein Wert oder passt er nicht: alle
// 10 Min. von 8 bis 22 Uhr, jeden Tag, wie bisher.
const TAKT = (() => {
  const intervallMin = [1, 2, 3, 5, 10, 15, 20, 30, 45, 60].includes(SETTINGS.intervallMin) ? SETTINGS.intervallMin : 10;
  const stunde = (h, min, max, std) => (Number.isInteger(h) && h >= min && h <= max ? h : std);
  const vonStunde = stunde(SETTINGS.vonStunde, 0, 23, 8);
  const bisStunde = stunde(SETTINGS.bisStunde, 1, 24, 22);
  const t = SETTINGS.tage;
  const tage =
    Array.isArray(t) && t.length && t.every((d) => Number.isInteger(d) && d >= 1 && d <= 7)
      ? [...new Set(t)].sort((a, b) => a - b)
      : [1, 2, 3, 4, 5, 6, 7];
  return vonStunde < bisStunde ? { intervallMin, vonStunde, bisStunde, tage } : { intervallMin, vonStunde: 8, bisStunde: 22, tage };
})();
// Schnell-Modus (Steuerzentrale → Prüf-Takt „alle 5/10/15/20/30 s“): ein Lauf bleibt angemeldet und prüft alle SEKUNDEN s –
// bis LAUF_MAX_MIN um sind oder ein anderer Workflow wartet (Freigabe, Einstellung, Schalter …), dann macht er Platz und
// der Start-Takt startet gleich den nächsten. Spart pro Prüfung den Vorlauf eines eigenen GitHub-Laufs (~15 s). Der
// Workflow behandelt das wie „alle 1 Min.“ (Schritt „Zeitfenster und Takt“), Puls und Status gehen etwa jede Minute ans Geldfass.
const SEKUNDEN = [5, 10, 15, 20, 30].includes(SETTINGS.sekunden) ? SETTINGS.sekunden : 0;
if (SEKUNDEN) TAKT.intervallMin = 1;
const LAUF_MAX_MIN = Math.min(10, Math.max(0.1, +(process.env.LAUF_MAX_MIN || 10))); // nur für Tests kürzer
const RUNDE_MAX_FEHLER = 10; // so viele Runden in Folge fehlgeschlagen → Lauf beenden (der nächste beginnt mit neuem Login)
const STATUS_ALLE_MS = 60000; // Status/Puls ans Geldfass im Schnell-Modus höchstens so oft (außer nach einem Claim)
// Zufällige Wartezeit vor dem Claim (Minuten). Derzeit AUS (0). Einschalten: Repo-Variable CLAIM_DELAY_MAX, z. B. 20.
const DELAY_MAX_MIN = Math.max(0, +(process.env.CLAIM_DELAY_MAX || 0));
const CLAIM_MINUTES = 60;
// Team (Rechte im Geldfass): nach einem Login-Fehler so lange pausieren, außer die Person speichert neue Zugangsdaten
const TEAM_PAUSE_H = 6;
const MAX_TEAM_NOTIFIED = 500;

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
    active: s.active || [], // [{ key, rowId, at, href, title, owner?, ownerName? }] – laufende Reservierungen (owner = Team-Mitglied)
    queue: s.queue || {}, // { key: { after, waitNotified } } – gewürfelte Wartezeit pro Text
    teamRR: s.teamRR || '', // id des Team-Mitglieds, das zuletzt einen Text bekommen hat (reihum)
    teamPause: s.teamPause || {}, // { id: { bis, credUpdatedAt } } – nach Login-Fehler pausiert
    teamNotified: s.teamNotified || [], // claimKeys, die dem Team schon gemeldet wurden
    alexNotified: s.alexNotified || [], // claimKeys, für die du bei „Claimen für dich aus“ den Alarm schon hast
    profile: s.profile || {}, // { profilUrl: { goldsterne, schule, at } } – aus dem öffentlichen Profil, PROFIL_TTL gemerkt
  };
}

function save(state) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  state.articles = state.articles.slice(0, MAX_LOG);
  state.pendingSeen = state.pendingSeen.slice(-MAX_SEEN);
  state.claimed = state.claimed.slice(-MAX_SEEN);
  state.teamNotified = state.teamNotified.slice(-MAX_TEAM_NOTIFIED);
  state.alexNotified = state.alexNotified.slice(-MAX_TEAM_NOTIFIED);
  // Eine Zeile pro Eintrag -> kleine Git-Diffs im state-Branch
  const lines = (arr) => '[\n' + arr.map((x) => '  ' + JSON.stringify(x)).join(',\n') + '\n]';
  const out = `{
"pendingInitialized": ${JSON.stringify(state.pendingInitialized)},
"adminWarnedAt": ${JSON.stringify(state.adminWarnedAt)},
"claimInitialized": ${JSON.stringify(state.claimInitialized)},
"active": ${JSON.stringify(state.active)},
"queue": ${JSON.stringify(state.queue)},
"teamRR": ${JSON.stringify(state.teamRR)},
"teamPause": ${JSON.stringify(state.teamPause)},
"teamNotified": ${lines(state.teamNotified)},
${state.alexNotified.length ? `"alexNotified": ${lines(state.alexNotified)},\n` : ''}${Object.keys(state.profile).length ? `"profile": ${JSON.stringify(state.profile, null, 0)},\n` : ''}"roles": ${JSON.stringify(state.roles, null, 0)},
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

/** Schule vergleichbar machen: ohne Akzente und Groß/Klein, „œ“ = „oe“, Satzzeichen als Leerzeichen. */
const schoolKey = (s) =>
  String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/œ/g, 'oe').replace(/[^a-z0-9]+/g, ' ').trim();
/** Schulen aus ignored-schools.txt (Schulkolleg*innen): Texte von dort claimt und meldet der Bot für niemanden. */
const IGNORED_SCHOOLS = (() => {
  try {
    return fs.readFileSync(process.env.IGNORED_SCHOOLS_FILE || path.join(__dirname, 'ignored-schools.txt'), 'utf8')
      .split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map(schoolKey).filter(Boolean);
  } catch {
    return [];
  }
})();
const PROFIL_TTL = 3 * 24 * 3600 * 1000; // Goldsterne/Schule aus dem Profil 3 Tage merken
/**
 * Goldsterne und Schule aus dem öffentlichen Profil (gemerkt). null = nicht lesbar – dann entscheidet der Bot ohne
 * (die Textkontrolle sieht das Profil später noch einmal und weist auf eine Goldstern-Autor*in hin).
 */
async function profilOf(r, state) {
  if (!r.profile) return null;
  for (const [k, v] of Object.entries(state.profile)) if (!(Date.now() - v.at < PROFIL_TTL)) delete state.profile[k];
  const cached = state.profile[r.profile];
  if (cached) return cached;
  const p = await profile.fetchBasics(r.profile).catch(() => null);
  await new Promise((res) => setTimeout(res, 300)); // Seite nicht belasten
  if (!p) return null;
  return (state.profile[r.profile] = { goldsterne: p.goldsterne, schule: p.schule, at: Date.now() });
}
/**
 * Auslassen laut Profil: Schulen aus ignored-schools.txt (auch laut Profil). Goldsterne spielen beim Claimen keine Rolle
 * (Alex, 10.12.2026: „beim Claimen alle Volontär*innen, Goldstern ist egal“) – die Textkontrolle prüft
 * Goldstern-Texte weiterhin nicht (die bearbeiten Silvia und Bernhard).
 */
async function profilAusschluss(r, state) {
  const p = await profilOf(r, state);
  if (p && p.schule && schuleAusgeschlossen({ school: p.schule })) return 'Schule ausgeschlossen (ignored-schools.txt, laut Profil)';
  return '';
}
// Ohne Leerzeichen verglichen, damit auch „Sacrécoeur“ oder „Sacre-Coeur“ passt
const schuleAusgeschlossen = (r) => !!r.school && IGNORED_SCHOOLS.some((k) => schoolKey(r.school).replace(/ /g, '').includes(k.replace(/ /g, '')));

// IKB-Beiträge redigiert ausschließlich Max Langer (Sponsor) – nicht claimen, niemanden benachrichtigen. Erkannt an
// der Zeile der Artikelliste (Typ samt Tooltip, Titel, Ressort, Spalten); was da nicht steht, fängt remember() ab.
const IKB_REDAKTEUR = 'Max Langer';
const ikbZeile = (r) => article.IKB.test([r.typ, r.title, r.ressort, ...(r.cells || [])].join(' '));
const IKB_GRUND = `Kooperation IKB – redigiert nur ${IKB_REDAKTEUR}`;

/** Entscheidung für eine ausstehende Zeile. */
async function decide(r, state) {
  if (ikbZeile(r)) return { notify: false, reason: IKB_GRUND, role: r.listRole || '' };
  if (IGNORED.has(nameKey(r.author))) return { notify: false, reason: 'ausgeschlossen (ignored-authors.txt)', role: r.listRole || '' };
  if (schuleAusgeschlossen(r)) return { notify: false, reason: 'Schule ausgeschlossen (ignored-schools.txt)', role: r.listRole || '' };
  // Gleiche Regeln wie beim Claimen (Typ egal, Version ≤ MAX_VERSION) – nur ohne Claim.
  if (r.version > MAX_VERSION) return { notify: false, reason: `Version ${r.version} (> ${MAX_VERSION})`, role: r.listRole || '' };
  const role = await roleOf(r, state);
  if (role && !/^volont[äa]r/i.test(role)) return { notify: false, reason: `${role}, kein*e Volontär*in`, role };
  const aus = await profilAusschluss(r, state);
  if (aus) return { notify: false, reason: aus, role };
  return { notify: true, reason: 'Volontär*in, Version ' + (r.version || '?') + (role ? '' : ' (Rang unbekannt)'), role };
}

/** Soll dieser Text geclaimt werden? Volontär*in, Version ≤ MAX_VERSION, nicht ausgeschlossen. Typ egal. */
async function claimDecision(r, state) {
  if (ikbZeile(r)) return { claim: false, reason: IKB_GRUND };
  if (IGNORED.has(nameKey(r.author))) return { claim: false, reason: 'ausgeschlossen (ignored-authors.txt)' };
  if (schuleAusgeschlossen(r)) return { claim: false, reason: 'Schule ausgeschlossen (ignored-schools.txt)' };
  if (r.version > MAX_VERSION) return { claim: false, reason: `Version ${r.version} (> ${MAX_VERSION})` };
  const role = await roleOf(r, state);
  if (!role) return { claim: false, reason: 'Rang unbekannt', role };
  if (!/^volont[äa]r/i.test(role)) return { claim: false, reason: `${role}, kein*e Volontär*in`, role };
  if (!editHref(r)) {
    // Ohne Bearbeiten-Knopf: meist hat ihn schon jemand anderes geöffnet („Der User 'X' hat mit der Bearbeitung dieses
    // Artikels vor N Minuten begonnen.“) – dann war die Person schneller. Nächster Lauf versucht es wieder.
    const lock = /User\s+['‘’"„“]([^'‘’"“”]{1,60})['‘’"“”]\s+hat mit der Bearbeitung[^.]*?vor\s+(\d+)\s+Minute/i.exec(r.cells[r.cells.length - 1] || '');
    return { claim: false, reason: lock ? `schon in Bearbeitung von ${lock[1]} (seit ${lock[2]} Min.)` : 'kein Bearbeiten-Link', role };
  }
  const aus = await profilAusschluss(r, state);
  if (aus) return { claim: false, reason: aus, role };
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

/**
 * Textkontrolle: geclaimte Bearbeiten-Seite auslesen, Version speichern und zur Prüfung vormerken. m: Team-Mitglied mit
 * Kontrollieren, für das geclaimt wurde – dann gehört die Prüfung ihm (owner), sonst Alex.
 */
function remember(r, res, problems, m = null) {
  if (!res.html) return;
  try {
    const a = article.parseEditPage(res.html, { url: new URL(editHref(r), scraper.BASE).href });
    const liste = { author: r.author, listRole: r.listRole, profile: r.profile ? new URL(r.profile, scraper.BASE).href : '', submitted: r.submitted, school: r.school };
    // Version immer speichern (für den Vergleich später), zur Prüfung vormerken nur im Modus „korrigieren“
    history.saveVersion(STATE_DIR, { version: r.version || 0, gelesenAm: new Date().toISOString(), editLink: a.url, liste, artikel: a });
    // IKB erst auf der Bearbeiten-Seite erkannt (stand nicht in der Liste): nicht prüfen, Alex warnen
    if (a.ikb) {
      console.log(`    IKB-Beitrag – redigiert nur ${IKB_REDAKTEUR}, keine Textkontrolle`);
      return true;
    }
    if (KORRIGIEREN) history.enqueue(STATE_DIR, { newsId: a.newsId, version: r.version || 0, titel: a.titel, ...(m ? { owner: m.id, ownerName: m.name } : {}) });
    console.log(`    ausgelesen: Artikel ${a.newsId} · ${a.kategorie} · ${a.typ} · ${a.zeichen} Zeichen · ${a.bilder.length} Bild(er)`);
  } catch (e) {
    console.log('    Auslesen fehlgeschlagen:', e.message);
    problems.push(`„${r.title}“: ${e.message}`);
  }
  return false;
}

/** Ist die geclaimte Bearbeiten-Seite ein IKB-Beitrag? (ohne Speichern, für Mitglieder ohne Kontrollieren) */
function ikbAusSeite(res) {
  if (!res.html) return false;
  try {
    return article.parseEditPage(res.html, { url: scraper.BASE }).ikb;
  } catch {
    return false;
  }
}

/** Warnung an Alex: IKB-Text wurde geclaimt, obwohl ihn nur Max Langer redigiert (stand nicht in der Artikelliste). */
async function ikbGeclaimt(r, wer, problems) {
  await notify(
    {
      title: `⚠️ IKB-Text geclaimt: ${r.title}`.slice(0, 200),
      message: `${r.author} · geclaimt für ${wer}\nIKB-Beiträge redigiert nur ${IKB_REDAKTEUR} – die Liste zeigte die Kooperation nicht an. Bitte nicht bearbeiten; die Reservierung läuft nach einer Stunde aus (oder ${IKB_REDAKTEUR} Bescheid geben). Keine Textkontrolle.`,
      click: new URL(editHref(r), scraper.BASE).href,
      tags: ['warning', 'mountain'],
      priority: 4,
    },
    problems
  );
}

/** Gibt es Texte, die die Textkontrolle prüfen soll? → Ausgabe für den nächsten Job im Workflow. */
async function signalReview() {
  // Alte Versionen (Texte von Schüler*innen) nach 180 Tagen löschen – bei jedem Lauf, auch ohne Textkontrolle.
  const removed = history.prune(STATE_DIR);
  if (removed) console.log(`${removed} alte Textversion(en) gelöscht (älter als 180 Tage)`);
  if (!KORRIGIEREN || !process.env.GITHUB_OUTPUT) return;
  // Alex' Texte brauchen seinen Claude-Key (Secret ANTHROPIC_API_KEY oder im Geldfass gespeichert), die von Mitgliedern
  // mit Kontrollieren deren eigenen (aus dem Geldfass). Team-Liste noch nicht geladen → jetzt lesen (nur lesen).
  const offen = history.queue(STATE_DIR);
  if (team.enabled() && !team.loaded() && offen.length) await team.load();
  const alexKey = process.env.HAS_REVIEW_KEY === 'true' || team.hasOwnerAnthropicKey();
  const fuerAlex = alexKey && offen.some((x) => !x.owner);
  const TK = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')).textkontrolle;
  // Alex' Einstellungen aus dem Geldfass (z. B. Dollar-Limit) gehen config.json vor
  const ALEX = { ...TK, ...team.ownerTextkontrolle() };
  // Mitglied mit erreichtem eigenem Monatslimit: nur noch anstoßen, solange der Hinweis an die Person aussteht
  const tkLimit = (id) => {
    const m = team.mitglied(id);
    const t = m && team.textkontrolle(m);
    return !!t && !!budget.personLimitReached(STATE_DIR, id, t.maxDollarProMonat) && budget.personLimitGemeldet(STATE_DIR, id);
  };
  const fuerTeam = team.enabled() && offen.some((x) => x.owner && !tkLimit(x.owner));
  if (!fuerAlex && !fuerTeam) return;
  // Dollar-Limit nur für Alex' Texte, Minuten-Limit für alle (es ist Alex' Runner bzw. Actions-Kontingent)
  const limit = fuerAlex ? budget.limitReached(STATE_DIR, ALEX) : '';
  const teamWeiter = fuerTeam && !budget.minutesReached(STATE_DIR, TK);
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
        { title: '⏸️ Textkontrolle pausiert (Monatslimit)', message: `${limit}. Bis Monatsende wird nur noch geclaimt. Limits im Geldfass (Steuerzentrale → Einstellungen → Textkontrolle) bzw. config.json (maxDollarProMonat, maxMinutenProMonat).`, tags: ['pause_button'], priority: 3 },
        []
      );
    if (!teamWeiter) return;
  }
  if (!fuerAlex && !teamWeiter) {
    console.log(`Textkontrolle fürs Team pausiert – Monatslimit erreicht (${budget.minutesReached(STATE_DIR, TK)})`);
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

/**
 * Nachricht an ein Team-Mitglied (sein eigenes ntfy-Thema, ohne Thema keine). Mitglieder bekommen nie Alex' Nachrichten.
 * Eigene Lautstärke der Person (m.prioritaet, in der Ruhezeit 1) statt der Priorität der Nachricht.
 */
async function notifyMember(m, msg, problems) {
  if (!m.ntfyTopic) return;
  try {
    await ntfy.send({ ...msg, ...(m.prioritaet ? { priority: m.prioritaet } : {}), topic: m.ntfyTopic });
  } catch (e) {
    console.error(`Nachricht an ${m.name} nicht verschickt:`, e.message);
    problems.push(`Nachricht an ${m.name}: ${e.message}`);
  }
}

/** Pausiert nach einem Login-Fehler – bis die Zeit um ist oder die Person neue Zugangsdaten gespeichert hat. */
const paused = (m, state) => {
  const p = state.teamPause[m.id];
  return !!p && Date.now() < p.bis && p.credUpdatedAt === m.credUpdatedAt;
};

/**
 * Sitzung eines Mitglieds mit dessen eigenem Login – höchstens ein Versuch pro Lauf, damit das Konto nicht gesperrt wird.
 * Schlägt er fehl: pausieren, der Person einmal Bescheid geben, Status „login_fehler“ (meldet finishTeam).
 * Selbst-Sperre (m.own, dasselbe campus-Konto wie der Bot): nie einloggen. Für die Person sieht das genau aus wie
 * falsche Zugangsdaten – gleiche Warnung, gleiche Pause, im selben Moment –, sonst ließe sich mit geratenen
 * Benutzernamen herausfinden, mit welchem Konto der Bot sich anmeldet. Ans Geldfass geht „eigenes_konto“ (nur du siehst es).
 * Die Warnung kommt nur, wenn die Person Login-Warnungen will (m.loginWarnung) – in beiden Fällen gleich.
 */
async function memberSession(m, lauf, state, problems) {
  if (!lauf.login.has(m.id)) {
    let cred = null;
    try {
      if (m.own) throw new Error(admin.LOGIN_FAILED);
      cred = team.credentials(m);
      const session = admin.createSession(cred);
      await session.login();
      lauf.login.set(m.id, { session, claims: 0 });
      delete state.teamPause[m.id];
    } catch (e) {
      const error = team.scrub(e.message, cred || {});
      console.log(m.own ? `  Team: ${m.name} – eigenes Bot-Konto, kein Login – pausiert wie nach einem Login-Fehler` : `  Team: Login für ${m.name} fehlgeschlagen – pausiert: ${error}`);
      if (!cred && !m.own) problems.push(`Team: Zugangsdaten von ${m.name} nicht lesbar – passt TEAM_PRIVATE_KEY zum BOT_PUBLIC_KEY im Geldfass?`);
      lauf.login.set(m.id, { error, own: !!m.own });
      state.teamPause[m.id] = { bis: Date.now() + TEAM_PAUSE_H * 3600000, credUpdatedAt: m.credUpdatedAt };
      if (m.loginWarnung)
        await notifyMember(
          m,
          {
            title: '⚠️ Login fehlgeschlagen – bitte im Geldfass die Zugangsdaten prüfen',
            message: `${error}\nBis du im Geldfass neue Zugangsdaten speicherst (oder ${TEAM_PAUSE_H} Std. vergangen sind), claimt der Bot nicht für dich.`,
            click: team.url('/bot'),
            tags: ['warning'],
            priority: 4,
          },
          problems
        );
    }
  }
  return lauf.login.get(m.id).session || null;
}

/**
 * Team: Texte, für die Alex keinen Platz mehr hat, reihum (Zeiger state.teamRR, Reihenfolge nach id) an Mitglieder mit
 * Claimen und freiem Platz. remember() (Textversion + Textkontrolle) nur für Mitglieder mit Kontrollieren (m.korrigieren),
 * die Prüfung gehört dann ihnen (owner). Gibt zurück, was niemand bekommen hat.
 * Folgeversionen (Version 2–5) nur an Personen, die auch die claimen wollen (m.claimFolge); „✅ Für dich geclaimt“ nur,
 * wenn die Person die Meldung will (m.claimMeldung). Pause, eigene Zeiten und eigenes Limit rechnet das Geldfass ein.
 */
async function claimForTeam(rows, lauf, state, claimed, taken, problems) {
  if (!TEAM_CLAIMEN) {
    if (lauf.members.length) console.log('Team-Claimen aus (Steuerzentrale) – nur Benachrichtigungen ans Team');
    return rows;
  }
  const claimers = lauf.members.filter((m) => m.claim);
  if (!claimers.length) return rows;
  const free = (m) => m.maxGleichzeitig - state.active.filter((a) => a.owner === m.id).length;
  const left = [];
  for (const r of rows) {
    // ab dem Mitglied nach dem, das zuletzt dran war; Login gescheitert → das nächste
    const wer = r.version > 1 ? claimers.filter((m) => m.claimFolge) : claimers;
    const start = wer.findIndex((m) => m.id > state.teamRR);
    const order = start < 0 ? wer : [...wer.slice(start), ...wer.slice(0, start)];
    let m = null;
    let session = null;
    for (const c of order) {
      if (free(c) <= 0 || paused(c, state)) continue;
      session = await memberSession(c, lauf, state, problems);
      if (session) {
        m = c;
        break;
      }
    }
    if (!m) {
      left.push(r);
      continue;
    }
    state.teamRR = m.id;
    let res;
    try {
      res = await session.claim(editHref(r));
    } catch (e) {
      res = { ok: false, error: e.message };
    }
    claimed.add(claimKey(r)); // nicht wiederholen, auch wenn es nicht geklappt hat
    delete state.queue[claimKey(r)];
    if (res.ok || res.lockedByOther) taken.add(claimKey(r));
    if (res.ok) {
      lauf.login.get(m.id).claims++;
      state.active.push({ key: claimKey(r), rowId: rowId(r), at: Date.now(), href: editHref(r), title: r.title, owner: m.id, ownerName: m.name });
      // Kontrollieren (Recht im Geldfass, eigener Claude-Key): wie bei Alex auslesen und zur Prüfung vormerken – mit owner
      // nur mit eigenen Kontroll-Richtlinien (tkPrompt) – Mitglieder werden nie nach Alex' Regeln geprüft
      if (m.korrigieren && team.textkontrolle(m).promptOk) {
        if (remember(r, res, problems, m)) await ikbGeclaimt(r, m.name, problems);
      } else if (ikbAusSeite(res)) await ikbGeclaimt(r, m.name, problems);
    }
    console.log(`${res.ok ? '✅ geclaimt' : '⚠️ nicht geclaimt'} für ${m.name}: ${r.title} – ${JSON.stringify({ status: res.status, path: res.finalPath, notice: res.notice, locked: res.lockedByOther, form: res.hasForm, error: res.error })}`);
    state.articles.unshift({
      foundAt: new Date().toISOString(),
      claimed: !!res.ok,
      reason: res.ok ? `geclaimt für ${m.name}` : `${res.error || res.lockedByOther || 'Claim fehlgeschlagen'} (für ${m.name})`,
      title: r.title,
      author: r.author,
      role: r.role,
      version: r.version,
      typ: typLabel(r),
      id: claimKey(r),
      ownerName: m.name,
    });
    if (res.ok && m.claimMeldung) await notifyMember(m, { ...claimMessage(r, res, 0, 1), title: `✅ Für dich geclaimt: ${r.title}`.slice(0, 200) }, problems);
    await new Promise((res2) => setTimeout(res2, 500));
  }
  return left;
}

/**
 * Team-Alarm: dieselbe Nachricht wie Alex' „Volontärs-Alarm“, pro Text einmal an alle Mitglieder mit Benachrichtigung,
 * die neue Texte gemeldet haben wollen (m.alarm); Folgeversionen (Version 2–5) nur mit m.folgeversionen. Die Zählung
 * „(i/n)“ gilt für das, was die Person bekommt.
 */
async function alarmTeam(rows, lauf, state, problems) {
  const to = lauf.members.filter((m) => m.notify && m.alarm);
  const known = new Set(state.teamNotified);
  const fresh = rows.filter((r) => !known.has(claimKey(r)));
  if (!to.length || !fresh.length) return;
  state.teamNotified.push(...fresh.map(claimKey));
  for (const m of to) {
    const mine = m.folgeversionen ? fresh : fresh.filter((r) => !(r.version > 1));
    for (let i = 0; i < mine.length; i++) await notifyMember(m, hitMessage(mine[i], i, mine.length), problems);
  }
}

/** Reservierungen eines Mitglieds für „Mein Bot“: Titel, Bearbeiten-Link, frei um (höchstens 10, nur laufende). */
const reserviertFuer = (id, state, now = Date.now()) =>
  state.active
    .filter((a) => a.owner === id && now - a.at < CLAIM_MINUTES * 60000)
    .slice(0, 10)
    .map((a) => ({
      titel: String(a.title || '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200),
      link: new URL(a.href || '/artikel', scraper.BASE).href,
      bis: new Date(a.at + CLAIM_MINUTES * 60000).toISOString(),
    }));

/**
 * Ende des Laufs: Mitglieder ohne Claim abmelden (mit Claim nicht – wie bei Alex), Login-Status ans Geldfass melden.
 * Bei einem normalen Lauf (nicht Test, Team-Liste geladen) dazu für jedes Mitglied seine Reservierungen und
 * die Claims dieses Laufs, bei einer echten Prüfung auch den Lauf selbst (Bot-Puls: Start, Takt, Zeitfenster, Modus).
 * Die bisherigen Status-Einträge (Login) bleiben, wie sie sind, und stehen vorne.
 */
async function finishTeam(lauf, state, ctx = null) {
  // Schnell-Modus: zwischen den Runden angemeldet bleiben und den Status nur etwa jede Minute (oder nach einem Claim)
  // melden; abgemeldet wird erst am Ende des Laufs (ctx.final).
  const claimsJetzt = [...lauf.login.values()].reduce((n, l) => n + (l.claims || 0), 0);
  if (ctx && !ctx.final) {
    if (Date.now() - ctx.reportedAt < STATUS_ALLE_MS && claimsJetzt === ctx.claimsReported) return;
    ctx.reportedAt = Date.now();
    ctx.claimsReported = claimsJetzt;
  }
  const status = [];
  for (const [id, l] of lauf.login) {
    if (l.session && !l.claims && (!ctx || ctx.final)) await l.session.logout();
    status.push(
      l.session
        ? { id, status: 'ok', message: 'Login ok' + (l.claims ? ` · ${l.claims} Text(e) geclaimt` : '') }
        : l.own
          ? { id, status: 'eigenes_konto', message: 'Eigenes Bot-Konto – übersprungen' }
          : { id, status: 'login_fehler', message: l.error }
    );
  }
  if (isTestRun || !team.loaded()) return team.reportStatus(status);
  const now = Date.now();
  const eintrag = (s) => ({ ...s, reserviert: reserviertFuer(s.id, state, now), geclaimt: (lauf.login.get(s.id) || {}).claims || 0 });
  const ohneLogin = lauf.members.filter((m) => !lauf.login.has(m.id)).map((m) => ({ id: m.id }));
  await team.reportStatus([...status, ...ohneLogin].map(eintrag), echtePruefung ? { at: ctx ? new Date().toISOString() : START, ...TAKT, modus: MODE } : null);
}

async function main(session = admin.createSession(), { keepSession = false, ctx = null } = {}) {
  const state = load();
  if (!session.enabled) throw new Error('CAC_USER / CAC_PASSWORD fehlen – ohne Login sind ausstehende Texte nicht sichtbar');
  if (!ntfy.enabled()) console.log('Hinweis: NTFY_TOPIC fehlt – es wird nur protokolliert, nichts verschickt.');
  if (process.env.TEST_MODE === 'true' && ntfy.checkTopic()) throw new Error(ntfy.checkTopic());

  const problems = [];
  let rows;
  try {
    rows = await session.listPending();
  } catch (e) {
    // Im Schnell-Modus angemeldet bleiben – Abmelden könnte frühere Claims dieser Sitzung freigeben.
    if (!keepSession) await session.logout();
    await warn(state, [e.message]);
    save(state);
    throw e;
  }
  // Schnell-Modus: die Liste nur ausführlich protokollieren, wenn sie sich seit der letzten Runde geändert hat
  const sig = rows.map((r) => `${rowId(r)}:${r.version}`).join(',');
  const leise = !!ctx && ctx.sig === sig;
  if (ctx) ctx.sig = sig;
  console.log(`${ctx ? `[${new Date().toISOString().slice(11, 19)}] ` : ''}Ausstehend: ${rows.length} Text(e)${leise ? ' – unverändert' : ''}`);
  if (rows.some((r) => !r.reliable)) problems.push('Spalten der Artikelliste nicht eindeutig erkannt – Typ wird nicht geprüft');
  // Team aus dem Geldfass. Ohne Einrichtung leer → alles wie bisher. Im Schnell-Modus höchstens alle 5 Min. neu laden;
  // die Logins der Mitglieder bleiben den ganzen Lauf über bestehen (höchstens ein Login-Versuch pro Person und Lauf).
  const teamFrisch = !!ctx && ctx.lauf && Date.now() - ctx.teamAt < 5 * 60000;
  const lauf = teamFrisch ? ctx.lauf : { members: await team.load(problems), login: (ctx && ctx.lauf && ctx.lauf.login) || new Map() };
  if (ctx && !teamFrisch) {
    ctx.lauf = lauf;
    ctx.teamAt = Date.now();
  }
  if (!teamFrisch) for (const m of lauf.members) {
    // Dein ntfy-Thema bei einem Mitglied: keine Team-Nachrichten dorthin (du bekämest sonst alles doppelt)
    if (m.ntfyTopic && ntfy.isOwnTopic(m.ntfyTopic)) {
      m.notify = false;
      m.ntfyTopic = '';
      console.log(`Team: ${m.name} hat dasselbe ntfy-Thema wie du – keine Team-Nachrichten`);
    }
    // Selbst-Sperre: das campus-Konto des Bots – nie damit einloggen (memberSession), Status „eigenes_konto“
    if (m.claim && team.ownAccount(m, process.env.CAC_USER)) {
      m.own = true;
      console.log(`Team: ${m.name} hat dasselbe campus-Konto wie der Bot – fürs Claimen übersprungen`);
    }
  }
  if (lauf.members.length && !teamFrisch)
    console.log(`Team: ${lauf.members.length} Person(en) – ${lauf.members.filter((m) => m.notify).length} mit Benachrichtigung, ${lauf.members.filter((m) => m.claim && !m.own).length} mit Claimen`);
  for (const [id, p] of Object.entries(state.teamPause)) if (!(Date.now() < p.bis)) delete state.teamPause[id];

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
      if (!leise) console.log(`${d.claim ? (done ? '✔' : '→') : ' '} ${r.title} – ${r.author} (${r.role || '?'}) – v${r.version} – ${typLabel(r)} – ${d.reason}${done ? ' – schon erledigt' : ''}`);
      // Zur Kontrolle: welche Links hat eine Zeile ohne Bearbeiten-Knopf (gesperrt von jemand anderem?)
      if (!leise && d.reason === 'kein Bearbeiten-Link') console.log('    Links:', JSON.stringify(r.hrefs), '· Aktionen:', JSON.stringify(r.cells[r.cells.length - 1] || ''));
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
            (ICH_CLAIMEN && TEAM_CLAIMEN ? '' : `\nWer claimt: ich ${ICH_CLAIMEN ? 'an' : 'aus'} · Team ${TEAM_CLAIMEN ? 'an' : 'aus'} (Steuerzentrale)`) +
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
      // Alex zuerst: für sein Limit zählen nur seine eigenen Reservierungen (Einträge mit owner gehören Team-Mitgliedern).
      // Claimen für Alex aus (Steuerzentrale): kein Platz für ihn, alles geht ans Team.
      const own = state.active.filter((a) => !a.owner);
      const ichAus = !ICH_CLAIMEN;
      const slots = ichAus ? 0 : Math.max(0, MAX_ACTIVE - own.length);
      const batch = ready.slice(0, slots);
      console.log(`Aktive Reservierungen: ${own.length}/${MAX_ACTIVE} · bereit: ${ready.length} · jetzt: ${batch.length}${ichAus ? ' · Claimen für dich aus (Steuerzentrale)' : ''}`);
      // Was darüber hinausgeht, reihum ans Team (Alex' Texte stehen mit batch schon fest).
      const taken = new Set(); // in diesem Lauf geclaimt (oder von jemand anderem gesperrt) → kein Team-Alarm
      const rest = await claimForTeam(ready.slice(slots), lauf, state, claimed, taken, problems);
      if (ichAus) {
        // Statt „⏳ Wartet“: Texte, die niemand bekommen hat, einmal als normaler „Volontärs-Alarm“. Dazu gehören auch
        // Texte, deren Claim fürs Team nicht geklappt hat (kein Eintrag mehr in queue) – die versucht der Bot nicht noch einmal.
        // Schon alarmiert (z. B. im Modus „benachrichtigen“ vor dem Wechsel auf Claimen): nicht noch einmal.
        const known = new Set(state.alexNotified);
        // Auch dann gilt der Text als gemeldet (waitNotified) – sonst käme nach „Claimen für dich an“ noch ein „⏳ Wartet“.
        const alarm = ready.filter((r) => {
          if (taken.has(claimKey(r))) return false;
          const schon = known.has(claimKey(r));
          const q = state.queue[claimKey(r)];
          if (!q) return !schon;
          if (q.waitNotified) return false;
          q.waitNotified = true;
          return !schon;
        });
        state.alexNotified.push(...alarm.map(claimKey));
        for (let i = 0; i < alarm.length; i++) await notify(hitMessage(alarm[i], i, alarm.length), problems);
      } else {
        // Texte, die bereit wären, aber kein Platz frei ist: einmal Bescheid geben.
        for (const r of rest) {
          const q = state.queue[claimKey(r)];
          if (q.waitNotified) continue;
          q.waitNotified = true;
          const full = `Schon ${MAX_ACTIVE} Texte reserviert`;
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
        if (res.ok || res.lockedByOther) taken.add(claimKey(r));
        if (res.ok) {
          claimedNow++;
          state.active.push({ key: claimKey(r), rowId: rowId(r), at: Date.now(), href: editHref(r), title: r.title });
          if (remember(r, res, problems)) await ikbGeclaimt(r, 'dich', problems);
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
      // Benachrichtigung ans Team: bereite Texte, die in diesem Lauf niemand bekommen hat
      await alarmTeam(ready.filter((r) => !taken.has(claimKey(r))), lauf, state, problems);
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
    // Claimen für dich aus: merken, wofür du den Alarm hast – nach einem Wechsel auf Claimen käme er sonst noch einmal.
    // (Nur dann: mit Claimen für dich an bleibt der Zustand wie bisher.)
    if (!ICH_CLAIMEN) state.alexNotified.push(...hits.map(claimKey));
    await alarmTeam(hits, lauf, state, problems);
  }

  // Nach einem Claim nicht abmelden – sonst gibt die Seite die Reservierung womöglich wieder frei.
  if (!claimedNow && !keepSession) await session.logout();
  await finishTeam(lauf, state, ctx);
  if (problems.length) await warn(state, problems);
  state.pendingSeen = [...seen];
  save(state);
  honorarnote.ensure(path.join(STATE_DIR, 'honorarnote', 'honorarnote-textbearbeitung.md'));
  return claimedNow;
}

/**
 * Wartet ein anderer Workflow (Freigabe, Einstellung, Schalter, Seite erfassen …) auf den Server? Dann macht der
 * Schnell-Modus Platz. Höchstens alle 20 s nachgesehen; Läufe älter als 1 Std. (hängende „Geister“) zählen nicht.
 * Ohne GITHUB_TOKEN (lokal) nie.
 */
let zuletztGeschaut = 0;
async function andererLaufWartet() {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token || !repo || Date.now() - zuletztGeschaut < 20000) return false;
  zuletztGeschaut = Date.now();
  const api = process.env.GITHUB_API_URL || 'https://api.github.com';
  for (const st of ['queued', 'pending', 'waiting']) {
    try {
      const r = await fetch(`${api}/repos/${repo}/actions/runs?status=${st}&per_page=20`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) continue;
      const j = await r.json();
      const w = (j.workflow_runs || []).find((x) => !/(^|\/)check\.ya?ml$/.test(x.path || '') && Date.now() - Date.parse(x.created_at) < 3600000);
      if (w) return w.name || 'ein anderer Workflow';
    } catch {
      // API gestört → weiterprüfen
    }
  }
  return false;
}

/**
 * Schnell-Modus: eine Sitzung, alle SEKUNDEN s prüfen (normale Regeln und Gleichzeitig-Limit, Team inklusive) – bis
 * LAUF_MAX_MIN um sind oder ein anderer Workflow wartet. Der Start-Takt startet gleich den nächsten Lauf.
 */
async function schnell() {
  const session = admin.createSession();
  const ctx = { lauf: null, teamAt: 0, reportedAt: 0, claimsReported: 0, sig: '' };
  const ende = Date.now() + LAUF_MAX_MIN * 60000;
  let runden = 0;
  let total = 0;
  let fehlerInFolge = 0;
  let grund = `${LAUF_MAX_MIN} Min. um`;
  console.log(`Schnell-Modus: prüft alle ${SEKUNDEN} s, höchstens ${LAUF_MAX_MIN} Min. in diesem Lauf`);
  while (Date.now() < ende) {
    const t0 = Date.now();
    runden++;
    try {
      total += await main(session, { keepSession: true, ctx });
      fehlerInFolge = 0;
    } catch (e) {
      console.error(`Runde ${runden} fehlgeschlagen:`, e.message);
      if (++fehlerInFolge >= RUNDE_MAX_FEHLER) {
        grund = `${fehlerInFolge} Runden in Folge fehlgeschlagen (${e.message.slice(0, 120)})`;
        break;
      }
    }
    const wartet = await andererLaufWartet();
    if (wartet) {
      grund = `„${wartet}“ wartet – mache Platz`;
      break;
    }
    const pause = Math.min(SEKUNDEN * 1000 - (Date.now() - t0), ende - Date.now());
    if (pause > 0) await new Promise((r) => setTimeout(r, pause));
  }
  if (ctx.lauf) await finishTeam(ctx.lauf, load(), { ...ctx, final: true });
  if (!total) await session.logout();
  console.log(`Schnell-Modus beendet: ${runden} Runden, ${total} geclaimt – ${grund}`);
  if (fehlerInFolge >= RUNDE_MAX_FEHLER) throw new Error(grund);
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
// Echte Prüfung (zählt für den Takt): alles außer Test-Läufen und dem Modus „aus“ (dort läuft nur ein Test von Hand).
const echtePruefung = !isTestRun && MODE !== 'aus';
if (MODE === 'aus' && !isTestRun) {
  // Ausgeschaltet: nichts prüfen, nichts claimen. Ein Test läuft trotzdem (bewusst von Hand gestartet).
  console.log('Bot ist AUS (Bot-Schalter) – nichts zu tun.');
  process.exit(0);
}
console.log(`Bot-Schalter: ${MODE}`);
if (AUTO_CLAIM) console.log(`Claimen: ich ${ICH_CLAIMEN ? 'an' : 'aus'} · Team ${TEAM_CLAIMEN ? 'an' : 'aus'}`);
/** Nach einer echten Prüfung (auch am Ende des Schnell-Modus): Start und Takt in lauf.json im Branch state. */
function saveLauf() {
  if (!echtePruefung) return;
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(path.join(STATE_DIR, 'lauf.json'), JSON.stringify({ at: START, ...TAKT, ...(SEKUNDEN ? { sekunden: SEKUNDEN } : {}) }) + '\n');
}

(SEKUNDEN && echtePruefung ? schnell() : main()).then(
  () => {
    saveLauf();
    return signalReview();
  },
  (e) => {
    console.error('Prüfung fehlgeschlagen:', e.message);
    process.exit(1);
  }
);
