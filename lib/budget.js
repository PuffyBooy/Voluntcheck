// Monatsbudget der Textkontrolle (pruefungen/kosten.json im Branch "state"): Claude-Kosten in Dollar und verbrauchte
// GitHub-Actions-Minuten. Ist ein Limit aus config.json erreicht, wird nicht mehr geprüft (nur noch geclaimt) – damit das
// Actions-Kontingent nicht aufgebraucht wird, denn dann stünde auch das Claimen still. Texte von Mitgliedern mit
// Kontrollieren (eigener Claude-Key) stehen getrennt unter personen: { <id>: { texte, dollar } } und zählen nicht gegen
// das Dollar-Limit – das Minuten-Limit gilt für alle.
'use strict';

const fs = require('fs');
const path = require('path');

const file = (stateDir) => path.join(stateDir, 'pruefungen', 'kosten.json');
/** Monat in Wiener Zeit, z. B. "2026-10". */
const monat = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' }).slice(0, 7);

function read(stateDir) {
  try {
    return JSON.parse(fs.readFileSync(file(stateDir), 'utf8'));
  } catch {
    return {};
  }
}

/** Eintrag des aktuellen Monats ändern und speichern. */
function update(stateDir, fn, d = new Date()) {
  const k = read(stateDir);
  const m = monat(d);
  k[m] = { texte: 0, dollar: 0, suchen: 0, tokensIn: 0, tokensOut: 0, minuten: 0, ...(k[m] || {}) };
  fn(k[m]);
  fs.mkdirSync(path.dirname(file(stateDir)), { recursive: true });
  fs.writeFileSync(file(stateDir), JSON.stringify(k, null, 1) + '\n');
  return k[m];
}

/** Grund, warum das Monatslimit erreicht ist – oder '' wenn noch Luft ist. */
function limitReached(stateDir, tk, d = new Date()) {
  const cur = read(stateDir)[monat(d)] || {};
  if (tk.maxDollarProMonat > 0 && (cur.dollar || 0) >= tk.maxDollarProMonat) return `Claude-Kosten ${(cur.dollar || 0).toFixed(2)} $ von ${tk.maxDollarProMonat} $`;
  if (tk.maxMinutenProMonat > 0 && (cur.minuten || 0) >= tk.maxMinutenProMonat) return `GitHub-Minuten ${cur.minuten || 0} von ${tk.maxMinutenProMonat}`;
  return '';
}

/**
 * Nur das Minuten-Limit (Alex' Runner bzw. Actions-Kontingent) – gilt auch für die Texte von Mitgliedern, deren
 * Claude-Kosten (personen) nicht gegen Alex' Dollar-Limit zählen.
 */
const minutesReached = (stateDir, tk, d = new Date()) => limitReached(stateDir, { maxMinutenProMonat: tk.maxMinutenProMonat }, d);

/**
 * Eigenes Monatslimit eines Mitglieds (Mein Bot → Kontrollieren): seine Claude-Kosten (personen[id].dollar) gegen
 * maxDollar. Grund oder '' (kein Limit gesetzt / 0 = ohne Limit / noch Luft).
 */
function personLimitReached(stateDir, id, maxDollar, d = new Date()) {
  if (!(maxDollar > 0)) return '';
  const p = ((read(stateDir)[monat(d)] || {}).personen || {})[id] || {};
  return (p.dollar || 0) >= maxDollar ? `Claude-Kosten ${(p.dollar || 0).toFixed(2)} $ von ${maxDollar} $` : '';
}
/** Wurde das Mitglied in diesem Monat schon über sein erreichtes Limit informiert? */
const personLimitGemeldet = (stateDir, id, d = new Date()) => !!(((read(stateDir)[monat(d)] || {}).personen || {})[id] || {}).limitGemeldet;

module.exports = { read, update, limitReached, minutesReached, personLimitReached, personLimitGemeldet, monat };
