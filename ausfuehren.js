// Freigabe ausführen: eine Prüfung (pruefungen/<id>-v<n>.json) auf der Plattform umsetzen – Feedback eintragen und
// Zurückweisen bzw. Veröffentlichen drücken. Läuft im unsichtbaren Browser auf der echten Bearbeiten-Seite.
// Danach: Prüfung als „ausgeführt“ markieren, Zeile in die Honorarnote, Nachricht aufs Handy.
//   CAC_USER=… CAC_PASSWORD=… STATE_DIR=… ARTIKEL=18182[-v1] [AKTION=vorschlag|zurueckweisen|veroeffentlichen]
//   [VARIANTE=normal|goldstern|tipps] [FEEDBACK=…] [KORREKTUREN=alle|keine|0,2] [PROBELAUF=true] node ausfuehren.js
'use strict';

const fs = require('fs');
const path = require('path');
const admin = require('./lib/admin');
const ntfy = require('./lib/ntfy');
const history = require('./lib/history');
const honorarnote = require('./lib/honorarnote');
const anerkennung = require('./lib/anerkennung');
const execute = require('./lib/execute');

const STATE_DIR = process.env.STATE_DIR || path.join(__dirname, 'data');
const OUT = path.join(STATE_DIR, 'pruefungen');
const PROBELAUF = process.env.PROBELAUF === 'true';
const REPO = process.env.GITHUB_REPOSITORY || 'PuffyBooy/Voluntcheck';
const stateLink = (rel) => `https://github.com/${REPO}/blob/state/${rel}`;
let abgeschickt = false; // Formular in diesem Lauf schon an die Plattform geschickt?

/** Prüfung finden: „18182-v1“ oder nur „18182“ (dann die neueste Version). */
function findReview(arg) {
  const m = /^(\d+)(?:-v(\d+))?$/.exec(String(arg || '').trim());
  if (!m) throw new execute.Abbruch(`Ungültige Artikel-Angabe „${arg}“ (erwartet z. B. 18182 oder 18182-v1)`);
  const all = history.reviews(STATE_DIR, m[1]);
  const r = m[2] ? all.find((x) => String(x.version) === m[2]) : all[all.length - 1];
  if (!r) throw new execute.Abbruch(`Keine Prüfung für Artikel ${arg} gefunden`);
  return r;
}

function pickKorrekturen(list, arg) {
  const a = String(arg || 'alle').trim().toLowerCase();
  if (a === 'alle' || a === '') return list;
  if (a === 'keine') return [];
  const idx = a.split(/[\s,]+/).filter(Boolean).map(Number);
  if (idx.some((i) => !Number.isInteger(i) || i < 0 || i >= list.length)) throw new execute.Abbruch(`Ungültige Auswahl der Korrekturen „${arg}“`);
  return idx.map((i) => list[i]);
}

function save(review) {
  const base = `${review.newsId}-v${review.version}`;
  fs.writeFileSync(path.join(OUT, base + '.json'), JSON.stringify(review, null, 1) + '\n');
  return base;
}

async function main() {
  const review = findReview(process.env.ARTIKEL);
  const base = `${review.newsId}-v${review.version}`;
  const titel = review.artikel.titel;
  if (review.status === 'ausgefuehrt') throw new execute.Abbruch(`„${titel}“ wurde schon ausgeführt (${review.ausgefuehrt && review.ausgefuehrt.aktion})`);

  const r = review.ergebnis;
  const wahl = (process.env.AKTION || 'vorschlag').trim();
  const aktion = wahl === 'vorschlag' ? (r.entscheidung === 'VEROEFFENTLICHEN' ? 'veroeffentlichen' : 'zurueckweisen') : wahl;
  if (!['zurueckweisen', 'veroeffentlichen'].includes(aktion)) throw new execute.Abbruch(`Unbekannte Aktion „${wahl}“`);
  // Variante „goldstern“: das zweite Feedback (Veröffentlichen + Goldstern-Empfehlung) – nur bei Kandidaten
  // Varianten: normal · goldstern (Veröffentlichen + Goldstern-Empfehlung) · tipps (Zurückweisen mit Goldstern-Tipps)
  const variante = (process.env.VARIANTE || 'normal').trim();
  const VARIANTEN = {
    normal: { text: r.feedback },
    goldstern: { text: r.goldstern_feedback, aktion: 'veroeffentlichen', name: 'Goldstern-Variante', geht: '„Veröffentlichen“' },
    tipps: { text: r.goldstern_tipps_feedback, aktion: 'zurueckweisen', name: 'Variante mit Goldstern-Tipps', geht: '„Zurückweisen“' },
  };
  const v = VARIANTEN[variante];
  if (!v) throw new execute.Abbruch(`Unbekannte Variante „${variante}“`);
  if (variante !== 'normal' && !v.text) throw new execute.Abbruch(`Für diesen Text gibt es keine ${v.name}`);
  if (v.aktion && aktion !== v.aktion) throw new execute.Abbruch(`Die ${v.name} geht nur mit ${v.geht}`);
  const feedback = String(process.env.FEEDBACK || '').trim() || v.text;
  if (!feedback.trim()) throw new execute.Abbruch('Kein Feedback vorhanden');
  const plan = {
    aktion,
    feedback,
    korrekturen: aktion === 'veroeffentlichen' ? pickKorrekturen(r.kleine_korrekturen || [], process.env.KORREKTUREN) : [],
    notizen: aktion === 'veroeffentlichen' ? r.notizen_am_textende || [] : [],
    bestOf: aktion === 'veroeffentlichen' && !!r.tag_best_of,
    coAutoren: r.co_autoren || [],
  };
  const snap = history.versions(STATE_DIR, review.newsId).find((s) => s.version === review.version);
  if (!snap) throw new execute.Abbruch(`Gespeicherte Version v${review.version} fehlt – kann nicht prüfen, ob der Text inzwischen geändert wurde`);

  console.log(`${PROBELAUF ? 'Probelauf' : 'Ausführen'}: ${aktion} – „${titel}“ (Artikel ${review.newsId}, Runde ${review.version}) · ${plan.korrekturen.length} Korrektur(en)`);

  const session = admin.createSession();
  if (!session.enabled) throw new Error('CAC_USER / CAC_PASSWORD fehlen');
  await session.login();
  const { chromium } = require('playwright-core');
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  let result;
  let changes;
  try {
    const context = await browser.newContext({ locale: 'de-AT' });
    await context.addCookies(session.cookieList());
    const page = await context.newPage();
    await page.goto(snap.editLink, { waitUntil: 'load', timeout: 60000 });
    if (!/^\/artikel\/edit\//.test(new URL(page.url()).pathname)) throw new execute.Abbruch(`Bearbeiten-Seite nicht geöffnet (gelandet auf ${new URL(page.url()).pathname})`);
    changes = await execute.prepare(page, snap, plan);
    if (!PROBELAUF) {
      // Vor dem Klick vermerken: geht danach etwas schief, weiß die Seite, dass vielleicht schon abgeschickt wurde.
      abgeschickt = true;
      review.gesendet = { aktion, variante, am: new Date().toISOString() };
      save(review);
    }
    result = await execute.submit(page, aktion, { probelauf: PROBELAUF });
  } finally {
    await browser.close();
  }

  if (PROBELAUF) {
    const P = 'tx_hirokicampus_articleedit';
    const get = (n) => result.felder.filter(([k]) => k === n).map(([, v]) => v);
    console.log('Würde senden:', JSON.stringify({ submitAction: get('submitAction'), autor: get(`${P}[author]`), coAutoren: get('coAuthors[]'), kategorie: get(`${P}[news][categories]`), tags: get(`${P}[tags][]`) }));
    console.log('Felder:', result.felder.map(([k]) => k.replace(P, 'tx')).join(', '));
    console.log('Änderungen:', changes.join(' | '));
    if (ntfy.enabled())
      await ntfy.send({ title: `🧪 Probelauf ok: ${aktion === 'veroeffentlichen' ? 'Veröffentlichen' : 'Zurückweisen'} – ${titel}`.slice(0, 200), message: `Nichts gesendet. ${changes.length} Schritt(e) vorbereitet.`, tags: ['test_tube'], priority: 3 }).catch(() => {});
    return;
  }

  // Hat die Plattform übernommen? Der Text darf nicht mehr unter „Ausstehend“ stehen (bis zu 3 Versuche).
  const editPath = new URL(snap.editLink).pathname;
  let still = true;
  for (let i = 0; i < 3 && still; i++) {
    if (i) await new Promise((ok) => setTimeout(ok, 5000));
    still = await session
      .listPending()
      .then((rows) => rows.some((row) => row.hrefs.some((h) => h === editPath)))
      .catch((e) => {
        if (i === 2) throw e;
        return true;
      });
  }
  if (still) throw new Error(`Nach dem Abschicken steht „${titel}“ noch unter „Ausstehend“ (HTTP ${result.status}) – bitte selbst nachsehen`);

  review.status = 'ausgefuehrt';
  delete review.gesendet;
  review.ausgefuehrt = { aktion, variante, am: new Date().toISOString(), feedback, aenderungen: changes, feedbackGeaendert: feedback !== v.text };
  save(review);
  fs.appendFileSync(
    path.join(OUT, base + '.md'),
    `\n## ${aktion === 'veroeffentlichen' ? '✅ Veröffentlicht' : '↩️ Zurückgewiesen'} am ${new Date().toLocaleString('de-AT', { timeZone: 'Europe/Vienna' })}\n\n${changes.map((c) => `- ${c}`).join('\n')}\n` +
      (review.ausgefuehrt.feedbackGeaendert ? `\nEingetragenes Feedback (von dir geändert):\n\n${feedback}\n` : '')
  );
  const korr = plan.korrekturen.length;
  honorarnote.add(path.join(STATE_DIR, 'honorarnote', 'honorarnote-textbearbeitung.md'), {
    titel,
    details: [
      `Runde ${review.version}`,
      korr ? `selbst ausgebessert: ${korr} Kleinigkeit${korr > 1 ? 'en' : ''}` : '',
      plan.notizen.length ? 'Notiz gelöscht' : '',
      plan.bestOf ? 'Tag: Best of campus a college' : '',
      variante === 'goldstern' ? 'Goldstern-Empfehlung' : '',
      variante === 'tipps' ? 'mit Goldstern-Tipps' : '',
    ].filter(Boolean),
    autor: review.autor.name,
    aktion: aktion === 'veroeffentlichen' ? 'Veröffentlicht' : 'Zurückgewiesen',
  });
  console.log(`✔ ${aktion === 'veroeffentlichen' ? 'Veröffentlicht' : 'Zurückgewiesen'}: ${titel} · ${changes.join(' | ')}`);
  // Abrechnung bei campus-a-anerkennung.at (ohne Nachfrage, wie in den Kontrollregeln). Fehler stoppen die Freigabe nicht.
  let gemeldet = '';
  if (anerkennung.enabled())
    gemeldet = await anerkennung
      .melden(review.newsId, titel)
      .then(({ neu }) => (neu ? '\n💶 Abrechnung gemeldet' : '\n💶 Diesen Monat schon gemeldet'))
      .catch((e) => {
        console.error('Abrechnung nicht gemeldet:', e.message);
        return `\n⚠️ Abrechnung nicht gemeldet (${e.message}) – bitte selbst nachtragen`;
      });
  if (ntfy.enabled())
    await ntfy
      .send({
        title: `${aktion === 'veroeffentlichen' ? '✅ Veröffentlicht' : '↩️ Zurückgewiesen'}: ${titel}`.slice(0, 200),
        message: `${review.autor.name} · Runde ${review.version}${korr ? ` · ${korr} Korrektur(en)` : ''}${gemeldet}` +
          (variante === 'goldstern' ? `\n⭐ Jetzt der Redaktion empfehlen: ${snap.editLink}\n${r.goldstern_empfehlung || ''}` : ''),
        click: stateLink(`pruefungen/${base}.md`),
        tags: ['white_check_mark'],
        priority: 3,
      })
      .catch(() => {});
}

main().catch(async (e) => {
  const abbruch = e instanceof execute.Abbruch;
  console.error(`${abbruch ? 'Abgebrochen' : 'Fehler'}${abgeschickt ? ' (nach dem Abschicken)' : ''}: ${e.message}`);
  // Letzten Versuch in der Prüfung vermerken (die Freigabe-Seite zeigt ihn an)
  try {
    const review = findReview(process.env.ARTIKEL);
    review.letzterVersuch = { am: new Date().toISOString(), probelauf: PROBELAUF, fehler: e.message, ...(abgeschickt ? { abgeschickt: true } : {}) };
    save(review);
  } catch {}
  const title = abgeschickt ? '⚠️ Abgeschickt, aber nicht bestätigt – bitte auf der Plattform nachsehen' : `⚠️ Nicht ausgeführt${PROBELAUF ? ' (Probelauf)' : ''}`;
  if (ntfy.enabled()) await ntfy.send({ title, message: e.message.slice(0, 300), tags: ['warning'], priority: 4 }).catch(() => {});
  process.exit(1);
});
