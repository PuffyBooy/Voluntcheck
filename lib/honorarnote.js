// Honorarnote-Log: nach jedem Klick auf Zurückweisen/Veröffentlichen eine Zeile anhängen, pro Monat eine Tabelle,
// die Monatssumme steht in der Überschrift und wird aus den Zeilen neu gezählt.
'use strict';

const fs = require('fs');
const path = require('path');

const HEAD = '# Honorarnote Textbearbeitung\n\nEine Zeile pro Klick auf „Zurückweisen“ oder „Veröffentlichen“. Wird vom Bot geführt.\n';
const MONATE = ['Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

const cell = (s) => String(s || '').replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
const wien = (d) => new Date(d.toLocaleString('en-US', { timeZone: 'Europe/Vienna' }));
const datum = (d) => d.toLocaleDateString('de-AT', { timeZone: 'Europe/Vienna', day: '2-digit', month: '2-digit', year: 'numeric' });
const monat = (d) => `${MONATE[wien(d).getMonth()]} ${wien(d).getFullYear()}`;

/** Datei anlegen, falls es sie noch nicht gibt. */
function ensure(file) {
  if (fs.existsSync(file)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, HEAD);
}

/** Datei in Kopf und Monatsabschnitte zerlegen: [{ monat, zeilen: ['| … |', …] }] */
function parse(text) {
  const parts = text.split(/^(?=## )/m);
  const head = parts[0].startsWith('## ') ? HEAD : parts.shift();
  const sections = parts.map((p) => ({
    monat: /^## (.+?) – gesamt: \d+/.exec(p)?.[1] || p.split('\n')[0].slice(3).trim(),
    zeilen: p.split('\n').filter((l) => /^\|/.test(l) && !/^\|\s*Datum\s*\|/.test(l) && !/^\|[-\s|]+\|$/.test(l)),
  }));
  return { head, sections };
}

function render({ head, sections }) {
  const body = sections
    .map((s) => `## ${s.monat} – gesamt: ${s.zeilen.length}\n\n| Datum | Titel | Autor*in | Aktion |\n|---|---|---|---|\n${s.zeilen.join('\n')}\n`)
    .join('\n');
  return head.replace(/\n*$/, '\n\n') + body;
}

/**
 * Zeile eintragen. details = z. B. ['Runde 2', 'Kursivsetzung selbst ausgebessert', 'Tag: Best of campus a college'].
 * aktion = 'Zurückgewiesen' | 'Veröffentlicht'. Neuester Monat steht oben.
 */
function add(file, { titel, details = [], autor, aktion, at = new Date() }) {
  ensure(file);
  const doc = parse(fs.readFileSync(file, 'utf8'));
  const m = monat(at);
  let s = doc.sections.find((x) => x.monat === m);
  if (!s) doc.sections.unshift((s = { monat: m, zeilen: [] }));
  const t = cell(titel) + (details.length ? ` (${details.map(cell).join(', ')})` : '');
  s.zeilen.push(`| ${datum(at)} | ${t} | ${cell(autor)} | ${cell(aktion)} |`);
  fs.writeFileSync(file, render(doc));
  return s.zeilen.length;
}

module.exports = { ensure, add, parse, render };
