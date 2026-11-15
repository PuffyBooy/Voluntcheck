// Öffentliches Profil einer Autorin/eines Autors: Sterne, Goldsterne, Rang, Schule – und das Bundesland der Schule
// (über die Postleitzahl auf der Schulseite). Nur öffentliche Seiten, kein Login nötig.
'use strict';

const { BASE } = require('./scraper');

const UA = 'cac-volontaer-alarm/1.0 (privater Benachrichtigungsdienst der Redaktion)';

async function get(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(new URL(url, BASE), { headers: { 'User-Agent': UA, 'Accept-Language': 'de-AT,de' }, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} für ${url}`);
    return await res.text();
  } finally {
    clearTimeout(t);
  }
}

const decode = (s) =>
  String(s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n));
const plain = (h) => decode(String(h || '').replace(/<svg[\s\S]*?<\/svg>/g, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** Zahl in einem Block mit title="Sterne" / title="Goldsterne" (fehlt der Block, sind es 0). */
const count = (html, title) => {
  const m = new RegExp(`title="${title}"[^>]*>\\s*<span[^>]*>\\s*(\\d+)\\s*<`).exec(html);
  return m ? +m[1] : 0;
};

function parseProfile(html) {
  const i = html.indexOf('id="userprofile"');
  if (i < 0) throw new Error('Profilseite nicht erkannt (id="userprofile" fehlt)');
  const box = html.slice(i, html.indexOf('id="newsSectionWrapper"', i) > 0 ? html.indexOf('id="newsSectionWrapper"', i) : i + 20000);
  if (!/title="Sterne"/.test(box)) throw new Error('Profilseite: Sterne nicht gefunden');
  const school = /<a[^>]*href="(\/schule\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(box);
  // Ohne Link steht die Schule nur als Text in der Infozeile („16 Jahre · BRG Kufstein“) – dann kein Bundesland.
  const schoolText = school
    ? plain(school[2])
    : [...box.matchAll(/<div class="text-center">\s*<span>([^<]+)<\/span>\s*<\/div>/g)].map((m) => plain(m[1])).find((t) => !/^\d+\s*Jahre$/.test(t)) || '';
  return {
    name: plain((/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(box) || [])[1]),
    sterne: count(box, 'Sterne'),
    goldsterne: count(box, 'Goldsterne'),
    rang: plain((/<div class="font-bold">([\s\S]*?)<\/div>/.exec(box) || [])[1]),
    alter: +((/(\d+)\s*Jahre/.exec(plain(box)) || [])[1] || 0) || null,
    schule: schoolText,
    schuleUrl: school ? new URL(school[1], BASE).href : '',
  };
}

/**
 * Bundesland aus einer österreichischen Postleitzahl – nur so genau, wie es für die Med-Uni-Regel nötig ist:
 * 6000–6699, 9900–9999 und 9782 Nikolsdorf (Osttirol) = Tirol, 6700–6999 = Vorarlberg. Alles andere: anderes Bundesland.
 */
function bundeslandAusPlz(plz) {
  const n = +plz;
  if (!/^\d{4}$/.test(String(plz))) return null;
  if ((n >= 6000 && n <= 6699) || n >= 9900 || n === 9782) return 'Tirol';
  if (n >= 6700 && n <= 6999) return 'Vorarlberg';
  return 'anderes Bundesland';
}

function parseSchool(html) {
  const i = html.indexOf('id="contentSection"');
  const text = plain(html.slice(Math.max(0, i)).replace(/<script[\s\S]*?<\/script>/g, ' '));
  // Adresse wie „Negrellistraße 50a, 6830 Rankweil · 450 Schüler:innen“
  const m = /,\s*(\d{4})\s+([^·,]+?)\s*(?:·|$)/.exec(text);
  return { plz: m ? m[1] : '', ort: m ? m[2].trim() : '', bundesland: m ? bundeslandAusPlz(m[1]) : null };
}

/** Profil plus Bundesland der Schule. Fehlt die Adresse, ist bundesland null (dann melden, nicht raten). */
async function fetchProfile(profileUrl) {
  const p = parseProfile(await get(profileUrl));
  const s = p.schuleUrl ? parseSchool(await get(p.schuleUrl)) : { plz: '', ort: '', bundesland: null };
  return { ...p, ...s, url: new URL(profileUrl, BASE).href };
}

/** Nur das Profil (ohne Schulseite): Sterne, Goldsterne, Rang, Schule – für die Claim-Entscheidung. */
async function fetchBasics(profileUrl) {
  return parseProfile(await get(profileUrl));
}

module.exports = { fetchProfile, fetchBasics, parseProfile, parseSchool, bundeslandAusPlz };

// Schnelltest:  node lib/profile.js <profil-url>
if (require.main === module) {
  fetchProfile(process.argv[2] || '/profil/081d62c73887c7ec58a8').then(console.log, (e) => {
    console.error(e.message);
    process.exit(1);
  });
}
