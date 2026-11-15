// Modelle und Aufwand für die Textkontrolle – dieselbe Liste wie im Geldfass (Steuerzentrale → Einstellungen →
// Textkontrolle, Mein Bot → Kontrollieren). Ohne Abhängigkeiten, damit auch check.js/team.js sie nutzen können.
// Listenpreise in $ pro 1 Mio. Tokens (Stand 11/2026), Cache-Schreiben ≈ 1,25 × Input. Haiku 5.5 kennt nur das ältere
// Websuche-Tool (web_search_20250305), die anderen das neue (web_search_20260209).
'use strict';

const MODELLE = {
  'claude-opus-5-5': { name: 'Claude Opus 5.5', in: 4, out: 20, cacheRead: 0.2, websuche: 'web_search_20260209' },
  'claude-sonnet-5-5': { name: 'Claude Sonnet 5.5', in: 2, out: 10, cacheRead: 0.1, websuche: 'web_search_20260209' },
  'claude-haiku-5-5': { name: 'Claude Haiku 5.5', in: 0.1, out: 0.5, cacheRead: 0.01, websuche: 'web_search_20250305' },
  'claude-fable-5-2': { name: 'Claude Fable 5.2', in: 8, out: 40, cacheRead: 0.2, websuche: 'web_search_20260209' },
};
const STANDARD_MODELL = 'claude-opus-5-5';
const AUFWAND = ['low', 'medium', 'high', 'xhigh', 'max'];
const STANDARD_AUFWAND = 'high';

const istModell = (id) => typeof id === 'string' && Object.prototype.hasOwnProperty.call(MODELLE, id.trim());
const istAufwand = (a) => typeof a === 'string' && AUFWAND.includes(a.trim());
/** Modell-ID aus der Liste, sonst der Standard (Opus 5.5). */
const modell = (id) => (istModell(id) ? id.trim() : STANDARD_MODELL);
/** Aufwand aus der Liste, sonst der Standard (high). */
const aufwand = (a) => (istAufwand(a) ? a.trim() : STANDARD_AUFWAND);

module.exports = { MODELLE, STANDARD_MODELL, AUFWAND, STANDARD_AUFWAND, istModell, istAufwand, modell, aufwand };
