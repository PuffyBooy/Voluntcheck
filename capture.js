// Bearbeiten-Seite erfassen: speichert das HTML einer Bearbeiten-Seite (ohne Sicherheits-Token), damit das Auslesen
// an der echten Seite gebaut werden kann. Ohne Link wird ein Text genommen, den der Bot gerade selbst reserviert hat –
// so wird kein zusätzlicher Text gesperrt. Meldet sich danach NICHT ab (sonst könnte die Reservierung verfallen).
//   CAC_USER=… CAC_PASSWORD=… [LINK=/artikel/edit/…] OUT_DIR=erfassung node capture.js
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const admin = require('./lib/admin');

const STATE_FILE = path.join(process.env.STATE_DIR || path.join(__dirname, 'data'), 'check-state.json');
const OUT_DIR = process.env.OUT_DIR || path.join(__dirname, 'erfassung');
const MAX = Math.max(1, +(process.env.MAX_SEITEN || 3));

/** Werte versteckter Sicherheitsfelder (CSRF, HMAC, Sitzung) leeren – Aufbau bleibt sichtbar, Token nicht. */
const SECRET = /token|hmac|trustedProperties|__referrer|__state|csrf|request|session/i;
const sanitize = (html) =>
  html
    .replace(/<input\b[^>]*>/gi, (tag) => {
      const name = (/\bname="([^"]*)"/i.exec(tag) || [])[1] || '';
      return SECRET.test(name) || /type="password"/i.test(tag) ? tag.replace(/\bvalue="[^"]*"/i, 'value="[entfernt]"') : tag;
    })
    .replace(/(data-[\w-]*token[\w-]*=")[^"]*"/gi, '$1[entfernt]"');

async function main() {
  const session = admin.createSession();
  if (!session.enabled) throw new Error('CAC_USER / CAC_PASSWORD fehlen');
  let links = String(process.env.LINK || '').split(/[\s,]+/).filter(Boolean).map((l) => new URL(l, 'https://x').pathname);
  if (!links.length) {
    let active = [];
    try {
      active = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')).active || [];
    } catch {}
    // nur eigene Reservierungen – Einträge mit owner sind für ein Team-Mitglied reserviert
    const fresh = active.filter((a) => !a.owner && Date.now() - a.at < 55 * 60000);
    links = fresh.map((a) => a.href).filter(Boolean);
    if (!links.length && fresh.length) {
      // Ältere Einträge ohne gespeicherten Link: in der Liste der ausstehenden Texte nachschlagen.
      const rows = await session.listPending();
      const ids = new Set(fresh.map((a) => a.rowId));
      // gleiche Kennung wie rowId() in check.js
      const rowId = (r) => r.uid || 't:' + crypto.createHash('sha1').update(`${r.title}|${r.author}`).digest('hex').slice(0, 16);
      links = rows.filter((r) => ids.has(rowId(r))).map((r) => r.hrefs.find((h) => /^\/artikel\/edit\//.test(h))).filter(Boolean);
    }
    if (!links.length) throw new Error('Der Bot hat gerade keinen Text reserviert. Gib einen Link an – am besten zu einem eigenen Text.');
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const [i, link] of links.slice(0, MAX).entries()) {
    const r = await session.editPage(link);
    const file = path.join(OUT_DIR, `bearbeiten-${i + 1}.html`);
    fs.writeFileSync(file, `<!-- erfasst ${new Date().toISOString()} · ${link} · HTTP ${r.status} -->\n` + sanitize(r.text));
    console.log(`gespeichert: ${path.basename(file)} (${link}, HTTP ${r.status}, ${Math.round(r.text.length / 1024)} KB)`);
  }
}

main().catch((e) => {
  console.error('Erfassen fehlgeschlagen:', e.message);
  process.exit(1);
});
