// Team: andere Personen bekommen Benachrichtigungen und/oder Claims mit ihrem eigenen campus-Konto. Die Rechte vergibt
// Alex im Geldfass (Admin → Bot), der Bot holt die Liste bei jedem Lauf über die Bot-API (GET /api/bot/team).
// Zugangsdaten und Schlüssel (Claude-API-Key, Abrechnungs-Schlüssel) kommen nur verschlüsselt (öffentlicher Schlüssel im
// Geldfass, privater nur hier im Secret TEAM_PRIVATE_KEY) und werden erst direkt vor Gebrauch entschlüsselt – nie geloggt,
// nie gespeichert.
// Ohne TEAM_API_URL / TEAM_API_TOKEN / TEAM_PRIVATE_KEY gibt es kein Team und der Bot läuft wie bisher.
'use strict';

const crypto = require('crypto');
const modelle = require('./modelle');

const API_URL = String(process.env.TEAM_API_URL || '').trim().replace(/\/+$/, '');
const API_TOKEN = String(process.env.TEAM_API_TOKEN || '').trim();
// PEM aus einer Zeile (\n als Zeilenumbruch) oder mehrzeilig, wie im GitHub-Secret eingefügt
const PRIVATE_KEY = String(process.env.TEAM_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
const TIMEOUT_MS = 15000;

const enabled = () => !!(API_URL && API_TOKEN && PRIVATE_KEY);
/** Seite im Geldfass, z. B. url('/bot') – für den Knopf in Nachrichten an Mitglieder. */
const url = (pfad) => (API_URL ? API_URL + pfad : '');

// Verschlüsselte Zugangsdaten und Schlüssel nicht am Mitglied selbst, damit sie nie mit ausgegeben oder gespeichert werden.
const sealed = new WeakMap();
// Alex' eigene Schlüssel (Steuerzentrale → Einstellungen → Abrechnung bzw. Textkontrolle), ebenfalls nur verschlüsselt
let ownerSealed = {};
// Alex' Textkontrolle-Einstellungen aus dem Geldfass (nur gesetzte, gültige Felder – sie gehen config.json vor)
let ownerTk = {};
// Eigene Kontroll-Richtlinien (tkPrompt) und Einstellungen der Mitglieder mit Kontrollieren – wie die Schlüssel nicht am
// Mitglied selbst (das Mitglied hat genau die bekannten Felder, der Prompt landet so in keinem Log/Zustand).
const tkSettings = new WeakMap();
const MIN_PROMPT = 200; // „Kontrollieren“ nur mit eigenem Prompt ab 200 Zeichen (prüft auch das Geldfass)
const MAX_PROMPT = 40000;
// Ganze Zahl im Bereich oder undefined (Feld fehlt / ungültig → Standard aus config.json)
const zahl = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : undefined);
const ohneLeere = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
/** owner.textkontrolle: { modell?, aufwand?, maxSuchen?, maxTexteProLauf?, maxDollarProMonat? } – nur gültige Werte. */
function ownerEinstellungen(t) {
  if (!t || typeof t !== 'object') return {};
  return ohneLeere({
    modell: modelle.istModell(t.modell) ? t.modell.trim() : undefined,
    aufwand: modelle.istAufwand(t.aufwand) ? t.aufwand.trim() : undefined,
    maxSuchen: zahl(t.maxSuchen, 1, 50),
    maxTexteProLauf: zahl(t.maxTexteProLauf, 1, 50),
    maxDollarProMonat: zahl(t.maxDollarProMonat, 0, 100000),
  });
}
/** Mitglied: { prompt, modell?, aufwand?, maxDollarProMonat? } aus tkPrompt + textkontrolle. */
function mitgliedEinstellungen(m) {
  const t = m.textkontrolle && typeof m.textkontrolle === 'object' ? m.textkontrolle : {};
  const prompt = typeof m.tkPrompt === 'string' ? m.tkPrompt.trim().slice(0, MAX_PROMPT) : '';
  return {
    prompt,
    ...ohneLeere({
      modell: modelle.istModell(t.modell) ? t.modell.trim() : undefined,
      aufwand: modelle.istAufwand(t.aufwand) ? t.aufwand.trim() : undefined,
      maxDollarProMonat: zahl(t.maxDollarProMonat, 0, 100000),
    }),
  };
}

async function request(pfad, opts = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetch(API_URL + pfad, {
      ...opts,
      signal: ctrl.signal,
      headers: { Authorization: 'Bearer ' + API_TOKEN, Accept: 'application/json', ...(opts.headers || {}) },
    });
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? `keine Antwort in ${TIMEOUT_MS / 1000} s` : `nicht erreichbar (${(e.cause && e.cause.code) || e.message})`);
  } finally {
    clearTimeout(t);
  }
}

const topicOk = (t) => /^[-_A-Za-z0-9]{1,64}$/.test(t);
// Verschlüsselter Wert aus dem Geldfass (RSA-OAEP, base64) – nur prüfen, ob da, nicht entschlüsseln
const cipher = (v) => typeof v === 'string' && /^[A-Za-z0-9+/=]{16,2000}$/.test(v);
// Was die Person auf „Mein Bot“ selbst einstellt – das Geldfass rechnet Ruhezeit, Pause und eigene Zeiten schon für den
// Moment der Abfrage aus. Fehlt ein Feld (älteres Geldfass) oder passt es nicht, gilt das bisherige Verhalten: alles an,
// Priorität wie in der Nachricht. Ausgeschaltet ist nur ein echtes false.
const an = (v) => v !== false;
const prioritaet = (v) => (Number.isInteger(v) && v >= 1 && v <= 5 ? v : null);
// Liste in diesem Lauf geladen (auch leer)? Nur dann meldet der Bot Status und Lauf zurück.
let geladen = false;
// zuletzt geladene Liste (für team.mitglied(id))
let liste = [];

/**
 * Mitglieder aus dem Geldfass, sortiert nach id. Klappt es nicht (Netz, 401, kaputte Antwort), kommt ein Hinweis in
 * problems und die Liste ist leer – der Lauf geht dann ohne Team weiter.
 */
async function load(problems = []) {
  if (!enabled()) return [];
  try {
    const res = await request('/api/bot/team');
    if (res.status === 401 || res.status === 403) throw new Error(`Zugriff verweigert (HTTP ${res.status}) – TEAM_API_TOKEN und BOT_API_TOKEN vergleichen`);
    if (res.status === 503) throw new Error('Bot-API im Geldfass nicht eingerichtet (HTTP 503 – BOT_API_TOKEN fehlt)');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json().catch(() => null);
    if (!data || data.version !== 1 || !Array.isArray(data.members)) throw new Error('Antwort nicht lesbar');
    geladen = true;
    const owner = data.owner && typeof data.owner === 'object' ? data.owner : {};
    ownerSealed = {};
    for (const art of ['anerkennungKey', 'anthropicKey']) if (cipher(owner[art])) ownerSealed[art] = owner[art];
    ownerTk = ownerEinstellungen(owner.textkontrolle);
    liste = data.members
      .filter((m) => m && typeof m.id === 'string' && m.id)
      .map((m) => {
        const topic = String(m.ntfyTopic || '').trim();
        const member = {
          id: m.id,
          name: String(m.name || '').trim().slice(0, 60) || 'Team',
          notify: !!m.notify && topicOk(topic),
          ntfyTopic: topicOk(topic) ? topic : '',
          claim: !!m.claim && !!m.campusUser && !!m.campusPassword,
          maxGleichzeitig: Math.min(5, Math.max(1, Math.trunc(+m.maxGleichzeitig) || 1)),
          credUpdatedAt: String(m.credUpdatedAt || ''),
          alarm: an(m.alarm), // neue passende Texte (Volontärs-Alarm)
          claimMeldung: an(m.claimMeldung), // „✅ Für dich geclaimt“
          loginWarnung: an(m.loginWarnung), // „⚠️ Login fehlgeschlagen …“
          folgeversionen: an(m.folgeversionen), // Alarm auch für Version 2–5
          claimFolge: an(m.claimFolge), // auch Version 2–5 claimen
          prioritaet: prioritaet(m.prioritaet), // 1–5 statt der Priorität der Nachricht, null = wie bisher
        };
        // Kontrollieren (Textkontrolle + Freigabe mit eigenem Claude-Key, Abrechnung mit eigenem Schlüssel): rechnet das
        // Geldfass aus (Recht von Alex + selbst eingeschaltet + Claude-Key gespeichert); ohne Claimen geht es nicht.
        member.korrigieren = !!m.korrigieren && member.claim && cipher(m.anthropicKey);
        const enc = {};
        if (member.claim) Object.assign(enc, { user: String(m.campusUser), password: String(m.campusPassword) });
        if (member.korrigieren) {
          enc.anthropicKey = m.anthropicKey;
          if (cipher(m.anerkennungKey)) enc.anerkennungKey = m.anerkennungKey;
        }
        if (Object.keys(enc).length) sealed.set(member, enc);
        if (member.korrigieren) tkSettings.set(member, mitgliedEinstellungen(m));
        return member;
      })
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return liste;
  } catch (e) {
    console.error('Team-Liste nicht geladen:', e.message);
    problems.push(`Team-Liste aus dem Geldfass nicht geladen (${e.message}) – Lauf ohne Team`);
    return [];
  }
}

const decrypt = (b64) =>
  crypto
    .privateDecrypt({ key: PRIVATE_KEY, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(b64, 'base64'))
    .toString('utf8');

/** Zugangsdaten eines Mitglieds entschlüsseln – erst kurz vor dem Login. Fehlermeldung ohne Inhalt. */
function credentials(member) {
  const enc = sealed.get(member);
  if (!enc || !enc.user) throw new Error('keine Zugangsdaten gespeichert');
  try {
    return { user: decrypt(enc.user), password: decrypt(enc.password) };
  } catch {
    throw new Error('Zugangsdaten nicht lesbar – bitte im Geldfass neu speichern');
  }
}

// Format der Schlüssel (wie im Geldfass beim Speichern geprüft) – passt es nach dem Entschlüsseln nicht, gilt er als unlesbar
const FORMAT = { anthropicKey: /^sk-ant-[A-Za-z0-9_-]{20,200}$/, anerkennungKey: /^hn_[A-Za-z0-9_-]{20,80}$/ };
const NAMEN = { anthropicKey: 'Claude-API-Key', anerkennungKey: 'Abrechnungs-Schlüssel' };
function open(enc, art) {
  let v;
  try {
    v = decrypt(enc);
  } catch {
    v = '';
  }
  if (!FORMAT[art].test(v)) throw new Error(`${NAMEN[art]} nicht lesbar – bitte im Geldfass neu speichern`);
  return v;
}

/** Claude-API-Key eines Mitglieds mit Kontrollieren – erst direkt vor der Prüfung entschlüsseln, nie loggen. */
function anthropicKey(member) {
  const enc = sealed.get(member);
  if (!enc || !enc.anthropicKey) throw new Error('kein Claude-API-Key gespeichert');
  return open(enc.anthropicKey, 'anthropicKey');
}

/** Abrechnungs-Schlüssel (campus-a-anerkennung.at) eines Mitglieds – '' wenn keiner gespeichert ist. */
function anerkennungKey(member) {
  const enc = sealed.get(member);
  return enc && enc.anerkennungKey ? open(enc.anerkennungKey, 'anerkennungKey') : '';
}

/** Alex' Abrechnungs-Schlüssel aus dem Geldfass – '' wenn keiner gesetzt ist (oder die Liste nicht geladen wurde). */
const ownerAnerkennungKey = () => (ownerSealed.anerkennungKey ? open(ownerSealed.anerkennungKey, 'anerkennungKey') : '');
/** Hat Alex im Geldfass einen Claude-API-Key gespeichert? Nur ob er da ist – nichts entschlüsselt. */
const hasOwnerAnthropicKey = () => !!ownerSealed.anthropicKey;
/** Alex' Claude-API-Key aus dem Geldfass – erst direkt vor der Prüfung entschlüsseln, nie loggen. '' wenn keiner da ist. */
const ownerAnthropicKey = () => (ownerSealed.anthropicKey ? open(ownerSealed.anthropicKey, 'anthropicKey') : '');
/** Alex' Textkontrolle-Einstellungen aus dem Geldfass (nur gesetzte Felder; Kopie). */
const ownerTextkontrolle = () => ({ ...ownerTk });
/**
 * Eigene Kontroll-Richtlinien und Einstellungen eines Mitglieds mit Kontrollieren: { prompt, modell?, aufwand?,
 * maxDollarProMonat?, promptOk } – promptOk = eigener Prompt mit mindestens 200 Zeichen. Ohne Kontrollieren: null.
 */
function textkontrolle(member) {
  const t = tkSettings.get(member);
  return t ? { ...t, promptOk: t.prompt.length >= MIN_PROMPT } : null;
}

/**
 * Selbst-Sperre: Hat das Mitglied dasselbe campus-Konto wie der Bot (CAC_USER)? Dann nie damit einloggen – eine zweite
 * Sitzung könnte Alex' Reservierungen freigeben. Nur der Benutzername wird entschlüsselt (ohne Netz), nichts geloggt.
 * Nicht lesbar → false (der Login-Versuch meldet das dann wie gewohnt).
 */
function ownAccount(member, botUser) {
  const enc = sealed.get(member);
  const norm = (u) => String(u || '').trim().toLowerCase();
  if (!enc || !enc.user || !norm(botUser)) return false;
  try {
    return norm(decrypt(enc.user)) === norm(botUser);
  } catch {
    return false;
  }
}

/** Zugangsdaten aus einem Text entfernen (falls eine Fehlermeldung sie je enthalten sollte). */
const scrub = (text, cred = {}) =>
  [cred.user, cred.password, cred.key].filter((x) => x && x.length >= 3).reduce((t, x) => t.split(x).join('…'), String(text || ''));

/**
 * Ans Geldfass melden: [{ id, status?: 'ok' | 'login_fehler' | 'eigenes_konto', message?, reserviert?, geclaimt? }] und
 * optional den Lauf { at, intervallMin, vonStunde, bisStunde, modus } (Bot-Puls). Einträge ohne status (nur Reservierungen)
 * lässt ein älteres Geldfass einfach aus. Fehler nur loggen.
 */
async function reportStatus(list, lauf = null) {
  if (!enabled() || (!list.length && !lauf)) return;
  const eintrag = ({ id, status, message, reserviert, geclaimt }) => ({
    id,
    ...(status ? { status, message: String(message || '').slice(0, 200) } : {}),
    ...(reserviert ? { reserviert } : {}),
    ...(geclaimt !== undefined ? { geclaimt } : {}),
  });
  try {
    const res = await request('/api/bot/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...(lauf ? { lauf } : {}), members: list.map(eintrag) }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (e) {
    console.error('Team-Status nicht gemeldet:', e.message);
  }
}

module.exports = {
  enabled,
  loaded: () => geladen,
  load,
  /** Mitglied aus der zuletzt geladenen Liste (oder undefined). */
  mitglied: (id) => liste.find((m) => m.id === id),
  credentials,
  anthropicKey,
  anerkennungKey,
  ownerAnerkennungKey,
  hasOwnerAnthropicKey,
  ownerAnthropicKey,
  ownerTextkontrolle,
  textkontrolle,
  MIN_PROMPT,
  ownAccount,
  scrub,
  reportStatus,
  url,
};
