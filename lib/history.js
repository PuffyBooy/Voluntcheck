// Versionsverlauf im Branch "state": jede gelesene Version als JSON (texte/<artikel-id>/v<version>.json), dazu die
// Warteschlange der noch zu prüfenden Texte (texte/offen.json). Vergleich zweier Versionen für die Prüfung:
// was ist neu, was ist weg, wie viele neue Zitate, wie viel Zeit lag dazwischen.
'use strict';

const fs = require('fs');
const path = require('path');

const KEEP_DAYS = 180; // ältere Versionen werden gelöscht (Texte von Schüler*innen nicht ewig aufheben)

const dir = (stateDir, newsId) => path.join(stateDir, 'texte', String(newsId).replace(/\D/g, ''));
const queueFile = (stateDir) => path.join(stateDir, 'texte', 'offen.json');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

/** Version speichern (überschreibt dieselbe Version nicht, wenn sie schon da ist – erste Lesung zählt). */
function saveVersion(stateDir, snap) {
  const d = dir(stateDir, snap.artikel.newsId);
  fs.mkdirSync(d, { recursive: true });
  const file = path.join(d, `v${snap.version || 0}.json`);
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(snap, null, 1) + '\n');
  return file;
}

/** Alle gespeicherten Versionen eines Artikels, aufsteigend. */
function versions(stateDir, newsId) {
  const d = dir(stateDir, newsId);
  if (!fs.existsSync(d)) return [];
  return fs
    .readdirSync(d)
    .filter((f) => /^v\d+\.json$/.test(f))
    .map((f) => readJson(path.join(d, f), null))
    .filter(Boolean)
    .sort((a, b) => (a.version || 0) - (b.version || 0));
}

/** Frühere Prüfungen eines Artikels (aus pruefungen/<id>-v<n>.json). */
function reviews(stateDir, newsId) {
  const d = path.join(stateDir, 'pruefungen');
  if (!fs.existsSync(d)) return [];
  return fs
    .readdirSync(d)
    .filter((f) => f.startsWith(`${newsId}-v`) && f.endsWith('.json'))
    .map((f) => readJson(path.join(d, f), null))
    .filter(Boolean)
    .sort((a, b) => (a.version || 0) - (b.version || 0));
}

const paragraphs = (t) => String(t || '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
// Direkte Rede/Zitate: „…“, "…", “…”, »…«, «…»
const quotes = (t) => String(t || '').match(/„[^“”"]{8,}[“”"]|“[^“”]{8,}”|"[^"]{8,}"|»[^«]{8,}«|«[^»]{8,}»/g) || [];

/** „22.10.2026 11:30“ (Wiener Zeit) → Millisekunden, sonst NaN. */
function wienZeit(s) {
  const m = /(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2})/.exec(String(s || ''));
  if (!m) return NaN;
  const utc = Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]);
  const wien = new Date(new Date(utc).toLocaleString('en-US', { timeZone: 'Europe/Vienna' }));
  const asUtc = new Date(new Date(utc).toLocaleString('en-US', { timeZone: 'UTC' }));
  return utc - (wien - asUtc);
}
const norm = (p) => p.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Vergleich der aktuellen mit der zuletzt gespeicherten früheren Version. */
function compare(prev, cur) {
  if (!prev) return null;
  const a = paragraphs(prev.artikel.fliesstext);
  const b = paragraphs(cur.artikel.fliesstext);
  const setA = new Set(a.map(norm));
  const setB = new Set(b.map(norm));
  const oldQuotes = new Set(quotes(prev.artikel.fliesstext).map(norm));
  const neueZitate = quotes(cur.artikel.fliesstext).filter((q) => !oldQuotes.has(norm(q)));
  // Zeit für die Überarbeitung: vom Lesen der vorigen Version (≈ als sie bearbeitet/zurückgewiesen wurde) bis zur
  // neuen Einreichung. Die Zeit, die der Text danach in der Warteschlange lag, zählt nicht mit.
  const eingereicht = wienZeit(cur.liste && cur.liste.submitted);
  const minuten = prev.gelesenAm && !Number.isNaN(eingereicht) ? Math.round((eingereicht - Date.parse(prev.gelesenAm)) / 60000) : null;
  return {
    vorigeVersion: prev.version,
    minutenFuerDieUeberarbeitung: minuten,
    vorigeVersionGelesenAm: prev.gelesenAm,
    neueVersionEingereicht: cur.liste ? cur.liste.submitted : '',
    titelGeaendert: prev.artikel.titel !== cur.artikel.titel,
    vorspannGeaendert: prev.artikel.vorspann !== cur.artikel.vorspann,
    kategorieVorher: prev.artikel.kategorie,
    zeichenVorher: prev.artikel.zeichen,
    zeichenJetzt: cur.artikel.zeichen,
    neueAbsaetze: b.filter((p) => !setA.has(norm(p))),
    entfernteAbsaetze: a.filter((p) => !setB.has(norm(p))),
    neueZitate,
    bilderVorher: prev.artikel.bilder.map((x) => x.src),
    bilderJetzt: cur.artikel.bilder.map((x) => x.src),
  };
}

function queue(stateDir) {
  return readJson(queueFile(stateDir), []);
}

function setQueue(stateDir, items) {
  fs.mkdirSync(path.dirname(queueFile(stateDir)), { recursive: true });
  fs.writeFileSync(queueFile(stateDir), JSON.stringify(items, null, 1) + '\n');
}

/**
 * Zur Prüfung vormerken (eine Version nur einmal). owner/ownerName: Team-Mitglied mit Kontrollieren, dessen Claim das war
 * (geprüft wird dann mit seinem Claude-Key, die Freigabe macht es selbst) – ohne owner gehört der Text Alex.
 */
function enqueue(stateDir, { newsId, version, titel, owner, ownerName }) {
  const q = queue(stateDir);
  if (!q.some((x) => x.newsId === newsId && x.version === version))
    q.push({ newsId, version, titel, at: new Date().toISOString(), ...(owner ? { owner: String(owner), ownerName: String(ownerName || '') } : {}) });
  setQueue(stateDir, q.slice(-50)); // ohne API-Key wird nie abgearbeitet – nicht endlos wachsen lassen
  return q.length;
}

/** Alte Versionen löschen. */
function prune(stateDir, now = Date.now()) {
  const root = path.join(stateDir, 'texte');
  if (!fs.existsSync(root)) return 0;
  let n = 0;
  for (const id of fs.readdirSync(root)) {
    const d = path.join(root, id);
    if (!/^\d+$/.test(id) || !fs.statSync(d).isDirectory()) continue;
    for (const f of fs.readdirSync(d)) {
      const s = readJson(path.join(d, f), null);
      if (s && s.gelesenAm && now - Date.parse(s.gelesenAm) > KEEP_DAYS * 86400000) {
        fs.unlinkSync(path.join(d, f));
        n++;
      }
    }
    if (!fs.readdirSync(d).length) fs.rmdirSync(d);
  }
  return n;
}

module.exports = { saveVersion, versions, reviews, compare, queue, setQueue, enqueue, prune, quotes, wienZeit };
