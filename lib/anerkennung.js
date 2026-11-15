// Abrechnung: jede ausgeführte Freigabe (Zurückweisen/Veröffentlichen) bei campus-a-anerkennung.at melden (2 Euro je
// Bearbeitung, jeder Artikel zählt pro Monat einmal). Der Schlüssel ist persönlich: aus dem Geldfass (verschlüsselt, siehe
// lib/team.js – Alex' eigener oder der eines Mitglieds mit Kontrollieren), sonst aus ANERKENNUNG_SCHLUESSEL (GitHub-Secret);
// nie im Code, nie im Log. Ohne Schlüssel wird nichts gemeldet.
'use strict';

const URL_BASE = process.env.ANERKENNUNG_URL || 'https://campus-a-anerkennung.at';

const enabled = () => !!process.env.ANERKENNUNG_SCHLUESSEL;

/**
 * Meldet einen redigierten Artikel mit dem Schlüssel der Person, die ihn bearbeitet hat (Standard: das Secret).
 * Liefert { neu } (false = in diesem Monat schon gezählt) oder wirft – die Meldung enthält den Schlüssel nie.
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
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    let data = {};
    try {
      data = JSON.parse(text);
    } catch {}
    return { neu: data.neu !== false };
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'Zeitüberschreitung' : String(e.message).split(schluessel).join('…'));
  } finally {
    clearTimeout(t);
  }
}

module.exports = { enabled, melden };
