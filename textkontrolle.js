// Textkontrolle (Dry-Run): geclaimte Texte aus der Warteschlange von Claude prüfen lassen, Ergebnis im Branch "state"
// unter pruefungen/ ablegen und per ntfy melden. Trägt NICHTS ein und klickt NICHTS – das kommt erst nach deiner Freigabe.
//   ANTHROPIC_API_KEY=… STATE_DIR=… [ARTIKEL=<artikel-id>] node textkontrolle.js
'use strict';

const fs = require('fs');
const path = require('path');
const history = require('./lib/history');
const profile = require('./lib/profile');
const ntfy = require('./lib/ntfy');
const { review } = require('./lib/review');
const budget = require('./lib/budget');

const STATE_DIR = process.env.STATE_DIR || path.join(__dirname, 'data');
const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const TK = CONFIG.textkontrolle;
const OUT = path.join(STATE_DIR, 'pruefungen');
const MAX_AGE_H = 24; // ältere Einträge in der Warteschlange werden nicht mehr geprüft (Text ist längst weiter)
const REPO = process.env.GITHUB_REPOSITORY || 'PuffyBooy/Voluntcheck';
const stateLink = (rel) => `https://github.com/${REPO}/blob/state/${rel}`;
// Freigabe-Seite im Geldfass (Admin → Bot → Freigabe): <BASIS>/freigabe/<artikel>-v<n>. BASIS = Repo-Variable
// STEUERZENTRALE_URL, sonst TEAM_API_URL + /admin/bot; nur ohne beides die alte GitHub-Pages-Seite (?id=…).
const FREIGABE_BASIS = (() => {
  // nur http(s)-Adressen ohne Leerzeichen, ohne Schrägstrich am Ende
  const clean = (v) => {
    const u = String(v || '').trim().replace(/\/+$/, '');
    return /^https?:\/\/[^\s/]+(\/\S*)?$/i.test(u) ? u : '';
  };
  const geldfass = clean(process.env.TEAM_API_URL);
  return clean(process.env.STEUERZENTRALE_URL) || (geldfass ? geldfass + '/admin/bot' : '');
})();
const freigabeLink = (id) =>
  FREIGABE_BASIS ? `${FREIGABE_BASIS}/freigabe/${id}` : `https://${REPO.split('/')[0].toLowerCase()}.github.io/${REPO.split('/')[1]}/?id=${id}`;

const vorname = (name) => String(name || '').trim().split(/\s+/)[0] || '';

/** Med-Uni-Regel: Bundesland der Schule (aus der Bearbeiten-Seite, sonst aus dem Profil). */
function medUniInfo(a, prof) {
  if (!a.medUni) return null;
  const bl = (a.schule && a.schule.bundesland) || (prof && prof.bundesland) || null;
  const erlaubt = CONFIG.medUni.bundeslaender;
  return {
    bundesland: bl && bl !== 'anderes Bundesland' ? bl : bl ? `nicht ${erlaubt.join('/')}` : 'unbekannt',
    teilnahmeberechtigt: bl === null ? null : erlaubt.includes(bl),
    schule: a.schule ? `${a.schule.name} (${a.schule.adresse})` : prof ? `${prof.schule} (${prof.plz} ${prof.ort})` : '',
    zitateNoetig: CONFIG.medUni.zitateNoetig,
    themen: CONFIG.medUni.themen,
  };
}

function markdown(p) {
  const r = p.ergebnis;
  const a = p.artikel;
  const lines = [
    `# ${r.goldstern_kandidat ? '⭐ Veröffentlichen + Goldstern' : r.entscheidung === 'VEROEFFENTLICHEN' ? '✅ Veröffentlichen' : '↩️ Zurückweisen'}: ${a.titel}`,
    '',
    `**${p.autor.name || '?'}** · ${p.autor.rang || '?'} · ${p.autor.sterne ?? '?'} Sterne · ${p.autor.goldsterne ?? '?'} Goldsterne · ${a.schule ? a.schule.name + ', ' + (a.schule.bundesland || '?') : 'Schule ?'}`,
    `${a.kategorie} · ${a.typ}${a.kampagne ? ' „' + a.kampagne + '“' : ''} · Runde ${p.version} · ${a.zeichen} Zeichen · [Bearbeiten](${p.editLink})`,
    '',
    `> **Dry-Run** – nichts eingetragen, nichts geklickt. Geprüft ${new Date(p.geprueftAm).toLocaleString('de-AT', { timeZone: 'Europe/Vienna' })} mit ${p.model}, ca. ${p.kosten.toFixed(2)} $.`,
    '',
    '## Begründung für dich',
    '',
    r.begruendung_fuer_mich,
    '',
    '## Feedback für ' + (vorname(p.autor.name) || 'die Autorin/den Autor') + (r.goldstern_kandidat ? ' (Veröffentlichen + Goldstern-Empfehlung)' : ''),
    '',
    r.goldstern_kandidat ? r.goldstern_feedback : r.feedback,
    '',
  ];
  // Goldstern gut sichtbar gleich nach dem Kopf
  const gold = [];
  if (r.goldstern_kandidat) {
    gold.push('## ⭐ Goldstern-Kandidat', '', `> ${r.goldstern_empfehlung || ''}`, '');
    for (const c of r.goldstern_check || []) gold.push(`- ${c.erfuellt ? '✅' : '❌'} **${c.kriterium}** – ${c.beleg}`);
    gold.push('');
  } else if (r.goldstern_einschaetzung === 'POTENZIAL') {
    gold.push('## ☆ Goldstern-Potenzial (noch nicht)', '');
    for (const c of r.goldstern_check || []) gold.push(`- ${c.erfuellt ? '✅' : '❌'} **${c.kriterium}** – ${c.beleg}`);
    gold.push('');
  }
  if (r.goldstern_tipps_feedback) gold.push('**Zweiter Knopf – Zurückweisen mit Goldstern-Tipps:**', '', r.goldstern_tipps_feedback, '');
  lines.splice(lines.indexOf('## Begründung für dich'), 0, ...gold);
  if (p.medUni) lines.push('## Med Uni Innsbruck', '', `Bundesland: ${p.medUni.bundesland} → ${p.medUni.teilnahmeberechtigt === false ? '**nicht teilnahmeberechtigt**' : p.medUni.teilnahmeberechtigt ? 'teilnahmeberechtigt' : 'unklar'}`, r.med_uni ? `Expert*in: ${r.med_uni.expertin} · ${r.med_uni.zitate_gefunden} Zitat(e)` : '', '');
  if (r.kleine_korrekturen.length) {
    lines.push('## Kleine Korrekturen', '', '| Stelle | alt | neu |', '|---|---|---|');
    for (const k of r.kleine_korrekturen) lines.push(`| ${[k.stelle, k.alt, k.neu].map((x) => String(x).replace(/\|/g, '/').replace(/\n/g, ' ')).join(' | ')} |`);
    lines.push('');
  }
  lines.push('## Faktencheck', '');
  for (const f of r.faktencheck) lines.push(`- ${f.aussage} → **${f.ergebnis}**${f.quelle ? ` ([Quelle](${f.quelle}))` : ''}`);
  if (!r.faktencheck.length) lines.push('- (keine überprüfbaren Aussagen gefunden)');
  lines.push('', '## Sonst', '');
  lines.push(`- Textsorte: ${r.textsorte}`);
  lines.push(`- Co-Autor*innen eintragen: ${r.co_autoren.length ? r.co_autoren.join(', ') : '–'}${a.coAutorenVorschlag ? ` (Vorschlag im Feld: „${a.coAutorenVorschlag}“)` : ''}`);
  lines.push(`- Notizen am Textende (werden vor dem Veröffentlichen gelöscht): ${r.notizen_am_textende.length ? r.notizen_am_textende.map((n) => `„${n}“`).join(' · ') : '–'}`);
  if ((r.tags_empfehlung || []).length || r.aufmacher_kandidat) lines.push(`- Weitere Tags (Vorschlag): ${(r.tags_empfehlung || []).join(', ') || '–'}${r.aufmacher_kandidat ? ' · 📰 Aufmacher-Kandidat' : ''}`);
  lines.push(`- Tag „Best of campus a college“: ${r.tag_best_of ? 'ja' : 'nein'} · Goldstern: ${({ KANDIDAT: 'Kandidat (siehe oben)', POTENZIAL: 'Potenzial, noch nicht' })[r.goldstern_einschaetzung] || (r.goldstern_kandidat ? 'Kandidat' : 'nein')}`);
  if (r.kategorie_hinweis) lines.push(`- Kategorie: ${r.kategorie_hinweis}`);
  if (p.hinweise.length) lines.push('', '## Hinweise des Bots', '', ...p.hinweise.map((h) => `- ${h}`));
  return lines.join('\n') + '\n';
}

/** Kosten pro Monat mitschreiben (pruefungen/kosten.json). */
function logCost(p) {
  return budget.update(STATE_DIR, (m) => {
    m.texte++;
    m.dollar = +(m.dollar + p.kosten).toFixed(4);
    m.suchen += p.usage.searches;
    m.tokensIn += p.usage.input + p.usage.cacheWrite + p.usage.cacheRead;
    m.tokensOut += p.usage.output;
  });
}

async function pruefe(item) {
  const all = history.versions(STATE_DIR, item.newsId);
  const snap = all.find((s) => s.version === item.version);
  if (!snap) throw new Error(`gespeicherte Version v${item.version} nicht gefunden`);
  const prev = all.filter((s) => (s.version || 0) < (snap.version || 0)).pop() || null;
  const a = snap.artikel;
  const hinweise = [];

  let prof = null;
  if (snap.liste && snap.liste.profile) {
    prof = await profile.fetchProfile(snap.liste.profile).catch((e) => {
      hinweise.push('Profil nicht lesbar: ' + e.message);
      return null;
    });
  } else hinweise.push('Kein Profil-Link in der Artikelliste – Sterne unbekannt');
  const autor = {
    name: (prof && prof.name) || (snap.liste && snap.liste.author) || '',
    rang: (prof && prof.rang) || (snap.liste && snap.liste.listRole) || '',
    sterne: prof ? prof.sterne : null,
    goldsterne: prof ? prof.goldsterne : null,
    alter: prof ? prof.alter : null,
  };
  if (snap.version > 1 && !a.fruehereRueckmeldungen.length && !a.kommentarfelder.zurueckweisen)
    hinweise.push(`Runde ${snap.version}, aber kein früheres Feedback auf der Seite gefunden – bitte eine Bearbeiten-Seite einer Zweitversion mit „Seite erfassen“ schicken, damit es erkannt wird.`);
  // Kontrollregeln: Goldstern-Autor*innen auslassen (der Bot claimt sie normalerweise gar nicht erst)
  if (prof && prof.goldsterne > 0) hinweise.push(`Goldstern-Autor*in (${prof.goldsterne} Goldstern${prof.goldsterne === 1 ? '' : 'e'}) – laut Kontrollregeln auslassen, nicht redigieren.`);
  const medUni = medUniInfo(a, prof);
  if (medUni && medUni.teilnahmeberechtigt === null) hinweise.push('Med Uni: Bundesland der Schule unbekannt – bitte selbst prüfen.');
  // Nur Feedback, das wirklich bei der Person angekommen ist. Dry-Run-Vorschläge hat sie nie gesehen.
  const frueher = history.reviews(STATE_DIR, a.newsId).filter((r) => r.version < snap.version && r.status === 'ausgefuehrt');

  const { fliesstextHtml, ...artikel } = a;
  const input = {
    artikel,
    autor,
    runde: snap.version,
    eingereicht: snap.liste ? snap.liste.submitted : '',
    fruehereRueckmeldungenDerRedaktion: [...a.fruehereRueckmeldungen, a.kommentarfelder.zurueckweisen].filter(Boolean),
    // was wirklich eingetragen wurde (ggf. von dir geändert oder die Goldstern-Variante)
    fruehereBotPruefungen: frueher.map((r) => ({ version: r.version, aktion: r.ausgefuehrt ? r.ausgefuehrt.aktion : r.ergebnis.entscheidung, feedback: (r.ausgefuehrt && r.ausgefuehrt.feedback) || r.ergebnis.feedback })),
    versionsvergleich: history.compare(prev, snap),
    medUni,
  };
  if (!input.versionsvergleich && snap.version > 1) hinweise.push('Vorige Version nicht gespeichert (der Bot hat sie nicht gelesen) – kein Versionsvergleich.');

  const res = await review(input, { model: TK.modell, effort: TK.aufwand, richtlinien: TK.richtlinien });
  if (a.honorar ?? /Honorar/.test(a.typ)) {
    // Honorartexte bekommen keinen Goldstern – auch wenn das Modell etwas anderes meint
    Object.assign(res.ergebnis, { goldstern_kandidat: false, goldstern_einschaetzung: 'NEIN', goldstern_check: null, goldstern_feedback: null, goldstern_tipps_feedback: null, goldstern_empfehlung: null });
  }
  if (!res.usage.searches || !res.ergebnis.faktencheck.length) hinweise.push('Kein Faktencheck per Websuche gemacht – bitte selbst prüfen.');
  const p = {
    newsId: a.newsId,
    version: snap.version,
    geprueftAm: new Date().toISOString(),
    dryRun: true,
    editLink: snap.editLink,
    artikel: { ...artikel, fliesstext: undefined },
    autor,
    medUni,
    hinweise,
    ergebnis: res.ergebnis,
    model: res.model,
    usage: res.usage,
    kosten: res.kosten,
    repariert: res.repariert,
    status: 'wartet-auf-freigabe',
  };
  fs.mkdirSync(OUT, { recursive: true });
  const base = `${a.newsId}-v${snap.version}`;
  fs.writeFileSync(path.join(OUT, base + '.json'), JSON.stringify(p, null, 1) + '\n');
  fs.writeFileSync(path.join(OUT, base + '.md'), markdown({ ...p, artikel: a }));
  const monat = logCost(p);
  console.log(`✔ ${a.titel} (v${snap.version}) → ${res.ergebnis.entscheidung} · ${res.usage.searches} Suchen · ${res.kosten.toFixed(3)} $ (Monat: ${monat.texte} Texte, ${monat.dollar.toFixed(2)} $)`);

  const link = stateLink(`pruefungen/${base}.md`);
  const r = res.ergebnis;
  if (ntfy.enabled()) {
    await ntfy
      .send({
        title: `📝 Dry-Run: ${r.goldstern_kandidat ? 'Veröffentlichen + Goldstern' : r.entscheidung === 'VEROEFFENTLICHEN' ? 'Veröffentlichen' : 'Zurückweisen'} – ${a.titel}`.slice(0, 200),
        // Keine Inhalte/Bewertung über ntfy.sh (fremder Server) – die stehen nur im privaten Repo hinter dem Link.
        message:
          `${autor.name} · ${autor.rang} · Runde ${snap.version} · ${r.textsorte}` +
          (r.goldstern_tipps_feedback ? '\n☆ Goldstern-Potenzial: zwei Knöpfe – Veröffentlichen oder Zurückweisen mit Goldstern-Tipps' : '') +
          (hinweise.length ? '\n⚠️ ' + hinweise.length + ' Hinweis(e) des Bots' : ''),
        click: freigabeLink(base),
        tags: ['memo'],
        priority: 3,
        actions: [
          { action: 'view', label: 'Freigeben', url: freigabeLink(base) },
          { action: 'view', label: 'Prüfung ansehen', url: link },
          { action: 'view', label: 'Text öffnen', url: snap.editLink },
        ],
      })
      .catch((e) => console.error('ntfy:', e.message));
    if (medUni && medUni.teilnahmeberechtigt === false)
      await ntfy
        .send({ title: `🚫 Med Uni: nicht teilnahmeberechtigt – ${a.titel}`.slice(0, 200), message: `${autor.name} · ${medUni.schule} · ${medUni.bundesland}\nNichts gelöscht – bitte selbst entscheiden.`, click: snap.editLink, tags: ['no_entry'], priority: 4 })
        .catch((e) => console.error('ntfy:', e.message));
    if (r.aufmacher_kandidat)
      await ntfy
        .send({ title: `📰 Aufmacher-Kandidat: ${a.titel}`.slice(0, 200), message: `Betreff: Aufmacher – ${autor.name}${r.tags_empfehlung.length ? ` · Tag-Vorschlag: ${r.tags_empfehlung.join(', ')}` : ''}\nLink an die Redaktion schicken.`, click: snap.editLink, tags: ['newspaper'], priority: 3, actions: [{ action: 'view', label: 'Text öffnen', url: snap.editLink }, { action: 'view', label: 'Freigabe', url: freigabeLink(base) }] })
        .catch((e) => console.error('ntfy:', e.message));
    if (r.goldstern_kandidat && !(a.honorar ?? /Honorar/.test(a.typ)))
      await ntfy
        .send({ title: `⭐ Goldstern-Kandidat: ${a.titel}`.slice(0, 200), message: `${autor.name} – Vorschlag: Veröffentlichen + Goldstern-Empfehlung`, click: freigabeLink(base), tags: ['star'], priority: 4, actions: [{ action: 'view', label: 'Ansehen & freigeben', url: freigabeLink(base) }, { action: 'view', label: 'Text öffnen', url: snap.editLink }] })
        .catch((e) => console.error('ntfy:', e.message));
  }
  return p;
}

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.log('ANTHROPIC_API_KEY fehlt – keine Prüfung. Gelesene Versionen bleiben gespeichert.');
    return;
  }
  // Verbrauchte Actions-Minuten laufend mitzählen (aufgerundet, plus 1 Minute für Node/npm-Installation). Laufend statt
  // erst am Ende: wird der Schritt abgebrochen (Job-Zeitlimit), stehen die Minuten trotzdem in kosten.json.
  const start = Date.now();
  let charged = 0;
  const charge = () => {
    const due = Math.ceil((Date.now() - start) / 60000) + 1;
    if (due > charged) {
      budget.update(STATE_DIR, (m) => {
        m.minuten += due - charged;
      });
      charged = due;
    }
  };
  charge();
  setInterval(charge, 30000).unref();
  process.on('exit', charge);
  const limit = budget.limitReached(STATE_DIR, TK);
  if (limit && !process.env.ARTIKEL) {
    console.log(`Monatslimit erreicht (${limit}) – keine Prüfung. Limits in config.json.`);
    return;
  }
  let q = history.queue(STATE_DIR);
  if (process.env.ARTIKEL) {
    // Von Hand: einen bestimmten Artikel (neueste gespeicherte Version) prüfen, auch wenn er schon geprüft wurde.
    const v = history.versions(STATE_DIR, process.env.ARTIKEL).pop();
    if (!v) throw new Error(`Artikel ${process.env.ARTIKEL}: keine gespeicherte Version`);
    q = [{ newsId: v.artikel.newsId, version: v.version, titel: v.artikel.titel, at: new Date().toISOString(), vonHand: true }, ...q.filter((x) => x.newsId !== v.artikel.newsId)];
  }
  const now = Date.now();
  const stale = q.filter((x) => !x.vonHand && now - Date.parse(x.at) > MAX_AGE_H * 3600000);
  for (const x of stale) console.log(`übersprungen (älter als ${MAX_AGE_H} h): ${x.titel} v${x.version}`);
  const exhausted = q.filter((x) => !x.vonHand && (x.versuche || 0) >= 2); // zweimal abgebrochen (z. B. Zeitlimit)
  for (const x of exhausted) console.log(`aufgegeben nach ${x.versuche} Versuchen: ${x.titel} v${x.version}`);
  q = q.filter((x) => !stale.includes(x) && !exhausted.includes(x));
  const batch = q.slice(0, Math.max(1, TK.maxTexteProLauf));
  console.log(`Zu prüfen: ${q.length} · jetzt: ${batch.length} · Modell ${TK.modell} · Dry-Run`);
  const clean = (list) => list.map(({ vonHand, ...x }) => x);
  history.setQueue(STATE_DIR, clean(q));
  for (const item of batch) {
    const l = budget.limitReached(STATE_DIR, TK);
    if (l && !item.vonHand) {
      console.log(`Monatslimit erreicht (${l}) – Rest bleibt in der Warteschlange.`);
      break;
    }
    // Zeitrahmen: nach 10 Min. keine neue Prüfung mehr anfangen (je Prüfung max. 12 Min.) – passt mit 20 Min. Turbo
    // ins Job-Zeitlimit von 45 Min. Der Rest kommt im nächsten Lauf dran.
    if (Date.now() - start > 10 * 60000) {
      console.log('Zeitrahmen dieses Laufs erreicht – Rest bleibt in der Warteschlange.');
      break;
    }
    // Vor jeder Prüfung den Versuch zählen und die Warteschlange speichern: bricht der Job mitten drin ab
    // (Zeitlimit), wird derselbe Text nicht endlos neu geprüft.
    item.versuche = (item.versuche || 0) + 1;
    history.setQueue(STATE_DIR, clean(q));
    try {
      await pruefe(item);
      q = q.filter((x) => x !== item);
    } catch (e) {
      console.error(`✖ ${item.titel} (v${item.version}): ${e.message}`);
      if (item.versuche >= 2) {
        q = q.filter((x) => x !== item);
        if (ntfy.enabled())
          await ntfy.send({ title: `⚠️ Prüfung fehlgeschlagen: ${item.titel}`.slice(0, 200), message: e.message.slice(0, 300), tags: ['warning'], priority: 3 }).catch(() => {});
      }
    }
    history.setQueue(STATE_DIR, clean(q));
  }
}

main().catch((e) => {
  console.error('Textkontrolle fehlgeschlagen:', e.message);
  process.exit(1);
});
