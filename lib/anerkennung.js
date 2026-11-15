// Abrechnung: jede ausgeführte Freigabe (Zurückweisen/Veröffentlichen) bei campus-a-anerkennung.at melden (2 Euro je
// Bearbeitung, jeder Artikel zählt pro Monat einmal). Der Schlüssel ist persönlich: nur aus ANERKENNUNG_SCHLUESSEL
// (GitHub-Secret), nie im Code, nie im Log. Ohne Schlüssel wird nichts gemeldet.
'use strict';

const URL_BASE = process.env.ANERKENNUNG_URL || 'https://campus-a-anerkennung.at';

const enabled = () => !!process.env.ANERKENNUNG_SCHLUESSEL;

/** Meldet einen redigierten Artikel. Liefert { neu } (false = in diesem Monat schon gezählt) oder wirft. */
async function melden(nummer, titel) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(`${URL_BASE}/api/redigiertMelden`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Honorare': '1', 'X-Honorare-Schluessel': process.env.ANERKENNUNG_SCHLUESSEL },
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
    throw new Error(e.name === 'AbortError' ? 'Zeitüberschreitung' : e.message);
  } finally {
    clearTimeout(t);
  }
}

module.exports = { enabled, melden };
