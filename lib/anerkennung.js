// Abrechnung: jede ausgeführte Freigabe (Zurückweisen/Veröffentlichen) bei campus-a-anerkennung.at melden (2 Euro je
// Bearbeitung, jeder Artikel zählt pro Monat einmal). Der Schlüssel ist persönlich: aus dem Geldfass (verschlüsselt, siehe
// lib/team.js – Alex' eigener oder der eines Mitglieds mit Kontrollieren), sonst aus ANERKENNUNG_SCHLUESSEL (GitHub-Secret);
// nie im Code, nie im Log. Ohne Schlüssel wird nichts gemeldet.
'use strict';

const URL_BASE = process.env.ANERKENNUNG_URL || 'https://campus-a-anerkennung.at';

const enabled = () => !!process.env.ANERKENNUNG_SCHLUESSEL;

// Antwort der API: Erfolg { "daten": { neu, anzahl, … } }, Fehler { "fehler": "…" } mit HTTP-Status. Ein älteres Format mit
// den Feldern oben (ohne daten) wird noch gelesen.
const ganz = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
function lesen(text) {
  try {
    const d = JSON.parse(text);
    return d && typeof d === 'object' ? d : {};
  } catch {
    return {};
  }
}

/**
 * Meldet einen redigierten Artikel mit dem Schlüssel der Person, die ihn bearbeitet hat (Standard: das Secret).
 * Liefert { neu, anzahl } (neu false = in diesem Monat schon gezählt, anzahl = diesen Monat gezählte Texte oder null) oder
 * wirft – die Meldung enthält den Schlüssel nie (der „fehler“-Text der API wird angezeigt, ohne Schlüssel, gekürzt).
 */
async function melden(nummer, titel, schluessel = process.env.ANERKENNUNG_SCHLUESSEL) {
  if (!schluessel) throw new Error('kein Abrechnungs-Schlüssel');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(`${URL_BASE}/api/redigiertMelden`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Honorare': '1', 'X-Honorare-Schluessel': schluessel },
      body: JSON.stringify({ args: [String(nummer), String(titel).slice(0, 300)] }),
      signal: ctrl.signal,
    });
    const data = lesen(await res.text());
    const fehler = typeof data.fehler === 'string' && data.fehler.trim() ? data.fehler.trim().replace(/\s+/g, ' ').slice(0, 200) : '';
    if (!res.ok || fehler) throw new Error(`${res.ok ? 'abgelehnt' : `HTTP ${res.status}`}${fehler ? `: ${fehler}` : ''}`);
    const d = data.daten && typeof data.daten === 'object' ? data.daten : 'neu' in data || 'anzahl' in data ? data : null;
    if (!d) throw new Error('unerwartete Antwort von campus-a-anerkennung.at');
    return { neu: d.neu !== false, anzahl: ganz(d.anzahl) };
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'Zeitüberschreitung' : String(e.message).split(schluessel).join('…'));
  } finally {
    clearTimeout(t);
  }
}

module.exports = { enabled, melden };
