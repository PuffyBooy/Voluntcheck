// Textkontrolle (Dry-Run): geclaimte Texte aus der Warteschlange von Claude prüfen lassen, Ergebnis im Branch "state"
// unter pruefungen/ ablegen und per ntfy melden. Trägt NICHTS ein und klickt NICHTS – das kommt erst nach deiner Freigabe.
// Alex' Texte: Claude-Key aus dem Geldfass (Steuerzentrale → Einstellungen → Textkontrolle) vor dem Secret
// ANTHROPIC_API_KEY, Einstellungen (Modell, Aufwand, Suchen, Texte pro Lauf, Dollar-Limit) von dort vor config.json,
// Richtlinien aus config.json (prompts/kontrollregeln.md …) + prompts/aufgabe-textkontrolle.md.
// Texte von Team-Mitgliedern mit Kontrollieren (Eintrag mit owner): mit IHREM Claude-Key aus dem Geldfass geprüft, nach
// IHREN eigenen Kontroll-Richtlinien (tkPrompt, nie Alex' Dateien) + prompts/aufgabe-format.md, mit ihrem Modell/Aufwand
// und ihrem Monatslimit; Kosten getrennt (kosten.json → personen), Nachricht nur an IHR ntfy-Thema, Freigabe auf ihrer
// Seite im Geldfass (/bot/freigabe).
//   [ANTHROPIC_API_KEY=…] STATE_DIR=… [TEAM_API_URL=… TEAM_API_TOKEN=… TEAM_PRIVATE_KEY=…] [ARTIKEL=<artikel-id>] node textkontrolle.js
'use strict';

const fs = require('fs');
const path = require('path');
const history = require('./lib/history');
const profile = require('./lib/profile');
const ntfy = require('./lib/ntfy');
const { review } = require('./lib/review');
const budget = require('./lib/budget');
const team = require('./lib/team');
const Anthropic = require('@anthropic-ai/sdk').default;

const STATE_DIR = process.env.STATE_DIR || path.join(__dirname, 'data');
const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
const TK = CONFIG.textkontrolle;
// Alex' Einstellungen: config.json, überschrieben von dem, was im Geldfass gesetzt ist (nach dem Laden der Team-Liste)
let ALEX = { ...TK };
const maxSuchen = (t) => (Number.isInteger(t.maxSuchen) && t.maxSuchen >= 1 ? t.maxSuchen : 8);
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
// Freigabe-Seite eines Mitglieds im Geldfass („Mein Bot“ → Kontrollieren): <Geldfass>/bot/freigabe/<artikel>-v<n>
const memberFreigabeLink = (id) => team.url(`/bot/freigabe/${id}`);

const vorname = (name) => String(name || '').trim().split(/\s+/)[0] || '';

/** Med-Uni-Regel: Bundesland der Schule (aus der Bearbeiten-Seite, sonst aus dem Profil). */
/**
 * Kooperation IKB (Innsbrucker Kommunalbetriebe): nur Schüler*innen aus Innsbruck und Umgebung. Der Bot entscheidet das nie
 * selbst – nur Innsbruck-Stadt (PLZ 6020) gilt als klar, alles andere fragt Alex (Kontrollregeln 16.11.2026).
 */
function ikbInfo(a, prof) {
  if (!a.ikb) return null;
  const plz = (a.schule && a.schule.plz) || (prof && prof.plz) || '';
  const ort = (a.schule && a.schule.adresse) || (prof ? `${prof.plz || ''} ${prof.ort || ''}` : '');
  const schule = a.schule ? `${a.schule.name} (${a.schule.adresse})` : prof ? `${prof.schule} (${prof.plz} ${prof.ort})` : 'unbekannt';
  const n = +plz;
  let einschaetzung;
  if (plz === '6020' || /\binnsbruck\b/i.test(ort)) einschaetzung = 'Innsbruck – teilnahmeberechtigt';
  else if (n >= 6000 && n <= 6199) einschaetzung = 'vermutlich Innsbruck-Umgebung – bitte Alex fragen';
  else if (!plz) einschaetzung = 'Wohnort/Schule unbekannt – bitte Alex fragen';
  else einschaetzung = 'eher nicht Innsbruck und Umgebung – bitte Alex fragen, nicht selbst zurückweisen';
  const zitate = 'Pflicht: Zitat einer IKB-Expertin bzw. eines IKB-Experten mit vollem Namen und Funktion bei der IKB – Zitate ohne Namen oder von Bürgermeister*in/Politik zählen nicht';
  return { schule, plz, klar: plz === '6020' || /\binnsbruck\b/i.test(ort), einschaetzung, zitate };
}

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

/**
 * Kosten pro Monat mitschreiben (pruefungen/kosten.json). Texte eines Mitglieds (owner) stehen getrennt unter
 * personen[<id>] – sie zahlt mit ihrem eigenen Key und das zählt nicht gegen Alex' Dollar-Limit.
 */
function logCost(p) {
  return budget.update(STATE_DIR, (m) => {
    if (p.owner) {
      m.personen = m.personen && typeof m.personen === 'object' ? m.personen : {};
      const x = { texte: 0, dollar: 0, ...(m.personen[p.owner] || {}) };
      x.texte++;
      x.dollar = +(x.dollar + p.kosten).toFixed(4);
      m.personen[p.owner] = x;
      return;
    }
    m.texte++;
    m.dollar = +(m.dollar + p.kosten).toFixed(4);
    m.suchen += p.usage.searches;
    m.tokensIn += p.usage.input + p.usage.cacheWrite + p.usage.cacheRead;
    m.tokensOut += p.usage.output;
  });
}

/**
 * Nachricht zu einer Prüfung: Alex' Texte an NTFY_TOPIC, die eines Mitglieds NUR an dessen Thema (mit seiner Lautstärke) –
 * ohne eigenes Thema (oder mit Alex' Thema) bekommt niemand etwas, nie fällt es auf Alex' Thema zurück.
 */
function sendFor(member, msg) {
  if (!member) return ntfy.enabled() ? ntfy.send(msg) : Promise.resolve(false);
  if (!member.ntfyTopic || ntfy.isOwnTopic(member.ntfyTopic)) return Promise.resolve(false);
  return ntfy.send({ ...msg, ...(member.prioritaet ? { priority: member.prioritaet } : {}), topic: member.ntfyTopic });
}

/**
 * Alex' Claude-Key: aus dem Geldfass (erst jetzt entschlüsselt), sonst '' → der Client nimmt ANTHROPIC_API_KEY.
 * Ist der Key im Geldfass nicht lesbar, gilt das Secret (falls da), sonst Fehler.
 */
function alexKey() {
  if (!team.hasOwnerAnthropicKey()) return '';
  try {
    return team.ownerAnthropicKey();
  } catch (e) {
    if (!process.env.ANTHROPIC_API_KEY) throw e;
    console.error(`Claude-API-Key aus dem Geldfass: ${e.message} – nehme das Secret ANTHROPIC_API_KEY`);
    return '';
  }
}

/** Erster Block des Fließtexts (Bilder übersprungen) ist eine Zwischenüberschrift – richtig formatiert oder nur fett? */
function zwischentitelAmAnfang(text) {
  const erster = String(text || '')
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .find((b) => b && !/^\[Bild im Text/.test(b)) || '';
  return /^#{2,}\s/.test(erster) || /⟵ \[nur fett formatiert/.test(erster);
}

/** item: Eintrag der Warteschlange; member: Team-Mitglied mit Kontrollieren, wenn der Text ihm gehört (item.owner). */
async function pruefe(item, member = null) {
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
  // Goldstern-Autor*innen bearbeiten nur Silvia und Bernhard (26.11.2026): keine Prüfung, kein Feedback, nichts melden.
  // Der Bot claimt sie normalerweise gar nicht erst – das hier fängt ab, was trotzdem in der Warteschlange landet.
  if (prof && prof.goldsterne > 0) {
    console.log(`übersprungen: ${a.titel} v${snap.version} – Goldstern-Autor*in, bearbeiten nur Silvia und Bernhard`);
    return;
  }
  const medUni = medUniInfo(a, prof);
  const ikb = ikbInfo(a, prof);
  if (ikb && !ikb.klar) hinweise.push(`IKB-Kooperation (nur Innsbruck und Umgebung): ${ikb.schule} – ${ikb.einschaetzung}.`);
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
    ikb,
    // Redaktionsregel 26.11.2026: keine Zwischenüberschrift direkt nach dem Vorspann vor dem ersten Absatz
    zwischentitelAmAnfang: zwischentitelAmAnfang(a.fliesstext),
  };
  if (!input.versionsvergleich && snap.version > 1) hinweise.push('Vorige Version nicht gespeichert (der Bot hat sie nicht gelesen) – kein Versionsvergleich.');

  // Alex: Key aus dem Geldfass, sonst Client aus ANTHROPIC_API_KEY; seine Richtlinien-Dateien. Mitglied: eigener Client
  // mit SEINEM Key und NUR seinen eigenen Richtlinien (tkPrompt). Keys erst jetzt entschlüsselt, nur im Speicher; taucht
  // einer in einer Fehlermeldung auf, wird er herausgenommen.
  let res;
  let key = '';
  try {
    if (member) {
      const tk = team.textkontrolle(member);
      if (!tk || !tk.promptOk) throw new Error('keine eigenen Kontroll-Richtlinien gespeichert (Mein Bot → Kontrollieren)');
      key = team.anthropicKey(member);
      res = await review(input, { model: tk.modell, effort: tk.aufwand, maxSearches: maxSuchen(TK), richtlinien: { text: tk.prompt }, client: new Anthropic({ apiKey: key }) });
    } else {
      key = alexKey();
      res = await review(input, { model: ALEX.modell, effort: ALEX.aufwand, maxSearches: maxSuchen(ALEX), richtlinien: TK.richtlinien, ...(key ? { client: new Anthropic({ apiKey: key }) } : {}) });
    }
  } catch (e) {
    throw new Error(team.scrub(e.message, { key }));
  } finally {
    key = '';
  }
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
    // Prüfung eines Mitglieds: nur es selbst darf sie freigeben (freigabe.yml mit person = owner)
    ...(member ? { owner: member.id, ownerName: member.name } : {}),
  };
  fs.mkdirSync(OUT, { recursive: true });
  const base = `${a.newsId}-v${snap.version}`;
  fs.writeFileSync(path.join(OUT, base + '.json'), JSON.stringify(p, null, 1) + '\n');
  fs.writeFileSync(path.join(OUT, base + '.md'), markdown({ ...p, artikel: a }));
  const monat = logCost(p);
  const summe = member ? monat.personen[member.id] : monat;
  console.log(
    `✔ ${a.titel} (v${snap.version}) → ${res.ergebnis.entscheidung} · ${res.usage.searches} Suchen · ${res.kosten.toFixed(3)} $` +
      ` (${member ? `für ${member.name}, eigener Key – ` : ''}Monat: ${summe.texte} Texte, ${summe.dollar.toFixed(2)} $)`
  );

  const r = res.ergebnis;
  // Mitglieder: Freigabe auf ihrer Seite im Geldfass; der Link ins private Repo (Branch state) nur für Alex
  const freigabe = member ? memberFreigabeLink(base) : freigabeLink(base);
  const pruefLinks = member ? [] : [{ action: 'view', label: 'Prüfung ansehen', url: stateLink(`pruefungen/${base}.md`) }];
  const send = (msg) => sendFor(member, msg).catch((e) => console.error('ntfy:', e.message));
  if (member || ntfy.enabled()) {
    await send({
      title: `📝 Dry-Run: ${r.goldstern_kandidat ? 'Veröffentlichen + Goldstern' : r.entscheidung === 'VEROEFFENTLICHEN' ? 'Veröffentlichen' : 'Zurückweisen'} – ${a.titel}`.slice(0, 200),
      // Keine Inhalte/Bewertung über ntfy.sh (fremder Server) – die stehen nur im privaten Repo hinter dem Link.
      message:
        `${autor.name} · ${autor.rang} · Runde ${snap.version} · ${r.textsorte}` +
        (r.goldstern_tipps_feedback ? '\n☆ Goldstern-Potenzial: zwei Knöpfe – Veröffentlichen oder Zurückweisen mit Goldstern-Tipps' : '') +
        (hinweise.length ? '\n⚠️ ' + hinweise.length + ' Hinweis(e) des Bots' : ''),
      click: freigabe,
      tags: ['memo'],
      priority: 3,
      actions: [{ action: 'view', label: 'Freigeben', url: freigabe }, ...pruefLinks, { action: 'view', label: 'Text öffnen', url: snap.editLink }],
    });
    // IKB: Alex entscheidet selbst, ob zurückgewiesen wird – die Frage geht immer an ihn (auch bei Texten fürs Team)
    if (ikb && !ikb.klar && ntfy.enabled())
      await ntfy
        .send({ title: `🏔️ IKB – bitte entscheiden: ${a.titel}`.slice(0, 200), message: `${autor.name} · ${ikb.schule}\n${ikb.einschaetzung}\nNur Innsbruck und Umgebung dürfen mitmachen. Zurückweisen oder nicht?`, click: snap.editLink, tags: ['mountain'], priority: 4, actions: [{ action: 'view', label: 'Text öffnen', url: snap.editLink }] })
        .catch((e) => console.error('ntfy:', e.message));
    if (medUni && medUni.teilnahmeberechtigt === false)
      await send({ title: `🚫 Med Uni: nicht teilnahmeberechtigt – ${a.titel}`.slice(0, 200), message: `${autor.name} · ${medUni.schule} · ${medUni.bundesland}\nNichts gelöscht – bitte selbst entscheiden.`, click: snap.editLink, tags: ['no_entry'], priority: 4 });
    if (r.aufmacher_kandidat)
      await send({ title: `📰 Aufmacher-Kandidat: ${a.titel}`.slice(0, 200), message: `Betreff: Aufmacher – ${autor.name}${r.tags_empfehlung.length ? ` · Tag-Vorschlag: ${r.tags_empfehlung.join(', ')}` : ''}\nLink an die Redaktion schicken.`, click: snap.editLink, tags: ['newspaper'], priority: 3, actions: [{ action: 'view', label: 'Text öffnen', url: snap.editLink }, { action: 'view', label: 'Freigabe', url: freigabe }] });
    if (r.goldstern_kandidat && !(a.honorar ?? /Honorar/.test(a.typ)))
      await send({ title: `⭐ Goldstern-Kandidat: ${a.titel}`.slice(0, 200), message: `${autor.name} – Vorschlag: Veröffentlichen + Goldstern-Empfehlung`, click: freigabe, tags: ['star'], priority: 4, actions: [{ action: 'view', label: 'Ansehen & freigeben', url: freigabe }, { action: 'view', label: 'Text öffnen', url: snap.editLink }] });
  }
  return p;
}

/** Eigenes Monatslimit eines Mitglieds erreicht? Dann einmal im Monat Hinweis an sein Thema. Liefert den Grund oder ''. */
async function memberLimit(member) {
  const tk = team.textkontrolle(member) || {};
  const grund = budget.personLimitReached(STATE_DIR, member.id, tk.maxDollarProMonat);
  if (!grund || budget.personLimitGemeldet(STATE_DIR, member.id)) return grund;
  budget.update(STATE_DIR, (m) => {
    m.personen = m.personen && typeof m.personen === 'object' ? m.personen : {};
    m.personen[member.id] = { texte: 0, dollar: 0, ...(m.personen[member.id] || {}), limitGemeldet: true };
  });
  console.log(`Monatslimit von ${member.name} erreicht (${grund}) – Hinweis an die Person`);
  await sendFor(member, {
    title: '⏸️ Textkontrolle pausiert (dein Monatslimit)',
    message: `${grund}. Bis Monatsende werden deine Texte nicht mehr geprüft. Limit im Geldfass unter „Mein Bot → Kontrollieren“.`,
    click: team.url('/bot'),
    tags: ['pause_button'],
    priority: 3,
  }).catch((e) => console.error('ntfy:', e.message));
  return grund;
}

async function main() {
  let q = history.queue(STATE_DIR);
  // Team-Liste aus dem Geldfass: Mitglieder mit Kontrollieren und Alex' Key/Einstellungen (Steuerzentrale → Einstellungen →
  // Textkontrolle). Nicht erreichbar → Alex wie bisher mit Secret und config.json, Mitglieder-Texte bleiben liegen.
  const members = new Map();
  if (team.enabled() && (q.length || process.env.ARTIKEL)) for (const m of await team.load()) members.set(m.id, m);
  ALEX = { ...TK, ...team.ownerTextkontrolle() };
  const alexHatKey = !!process.env.ANTHROPIC_API_KEY || team.hasOwnerAnthropicKey();
  // Texte von Mitgliedern (owner) brauchen keinen Key von Alex, aber die Team-Liste aus dem Geldfass (ihr eigener Key)
  const teamTexte = team.enabled() && q.some((x) => x.owner);
  // Von Hand (ARTIKEL) prüft immer Alex mit seinem Key
  if (!alexHatKey && (!teamTexte || process.env.ARTIKEL)) {
    console.log('ANTHROPIC_API_KEY fehlt und im Geldfass ist kein Claude-API-Key gespeichert – keine Prüfung. Gelesene Versionen bleiben gespeichert.');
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
  // Minuten-Limit (Alex' Runner) gilt für alle, Dollar-Limit nur für Alex' Texte (Mitglieder haben ihr eigenes)
  const minuten = budget.minutesReached(STATE_DIR, TK);
  if (minuten && !process.env.ARTIKEL) {
    console.log(`Monatslimit erreicht (${minuten}) – keine Prüfung, auch nicht fürs Team. Limits in config.json.`);
    return;
  }
  const limit = budget.limitReached(STATE_DIR, ALEX);
  if (limit && !process.env.ARTIKEL && !teamTexte) {
    console.log(`Monatslimit erreicht (${limit}) – keine Prüfung. Limits im Geldfass (Steuerzentrale → Einstellungen → Textkontrolle) bzw. config.json.`);
    return;
  }
  if (process.env.ARTIKEL) {
    // Von Hand (Alex): einen bestimmten Artikel (neueste gespeicherte Version) prüfen, auch wenn er schon geprüft wurde.
    // Mit Alex' Key – auch wenn der Text einem Mitglied gehört (die Prüfung gehört dann Alex).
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

  // Team: Mitglied zu jedem Eintrag mit owner. Liste nicht geladen (Geldfass weg) → Einträge liegen lassen, nächster Lauf.
  // Mitglied weg oder Kontrollieren aus (Recht entzogen, ausgeschaltet, Key gelöscht) oder keine eigenen
  // Kontroll-Richtlinien → Eintrag verwerfen, mit Hinweis (nie mit Alex' Richtlinien prüfen).
  const grundWeg = (x) => {
    const m = members.get(x.owner);
    if (!m) return `${x.ownerName || 'Person'} nicht mehr im Team`;
    if (!m.korrigieren) return `Kontrollieren für ${x.ownerName || 'die Person'} nicht (mehr) aktiv`;
    if (!team.textkontrolle(m).promptOk) return `${x.ownerName || 'die Person'} hat keine eigenen Kontroll-Richtlinien gespeichert`;
    return '';
  };
  const dropped = q.filter((x) => x.owner && !x.vonHand && team.loaded() && grundWeg(x));
  for (const x of dropped) console.log(`verworfen: ${x.titel} v${x.version} – ${grundWeg(x)}`);
  q = q.filter((x) => !dropped.includes(x));
  // IKB-Beiträge redigiert nur Max Langer – keine Prüfung (auch nicht für schon vorgemerkte Einträge)
  const istIkb = (x) => {
    const v = history.versions(STATE_DIR, x.newsId).find((s) => s.version === x.version);
    return !!(v && v.artikel && v.artikel.ikb);
  };
  const ikbWeg = q.filter((x) => !x.vonHand && istIkb(x));
  for (const x of ikbWeg) console.log(`verworfen: ${x.titel} v${x.version} – Kooperation IKB, redigiert nur Max Langer`);
  q = q.filter((x) => !ikbWeg.includes(x));
  // Eigenes Monatslimit der Mitglieder (Mein Bot → Kontrollieren): erreicht → ihre Texte warten, einmal Hinweis
  const memberGesperrt = new Set();
  for (const id of new Set(q.filter((x) => x.owner && !x.vonHand && members.has(x.owner)).map((x) => x.owner)))
    if (await memberLimit(members.get(id))) memberGesperrt.add(id);
  // Wer kommt jetzt dran? Alex: nur mit Key und unter seinem Dollar-Limit (oder von Hand). Mitglied: Team-Liste geladen,
  // unter seinem eigenen Limit.
  const darf = (x) =>
    x.vonHand ? true : x.owner ? team.loaded() && members.has(x.owner) && !memberGesperrt.has(x.owner) : alexHatKey && !budget.limitReached(STATE_DIR, ALEX);
  const warten = q.filter((x) => !darf(x));
  if (warten.length)
    console.log(
      `${warten.length} Text(e) warten: ` +
        [
          !alexHatKey && warten.some((x) => !x.owner) && 'ohne Claude-API-Key (Geldfass oder ANTHROPIC_API_KEY) keine Prüfung deiner Texte',
          limit && warten.some((x) => !x.owner) && `dein Monatslimit erreicht (${limit})`,
          warten.some((x) => x.owner && memberGesperrt.has(x.owner)) && 'Monatslimit einer Person erreicht',
          warten.some((x) => x.owner && !memberGesperrt.has(x.owner)) && 'Team-Liste nicht geladen',
        ]
          .filter(Boolean)
          .join(' · ')
    );
  const batch = q.filter(darf).slice(0, Math.max(1, ALEX.maxTexteProLauf));
  console.log(`Zu prüfen: ${q.length} · jetzt: ${batch.length} · Modell ${ALEX.modell} · Dry-Run`);
  const clean = (list) => list.map(({ vonHand, ...x }) => x);
  history.setQueue(STATE_DIR, clean(q));
  for (const item of batch) {
    const member = item.owner && !item.vonHand ? members.get(item.owner) : null;
    if (budget.minutesReached(STATE_DIR, TK) && !item.vonHand) {
      console.log(`Monatslimit erreicht (${budget.minutesReached(STATE_DIR, TK)}) – Rest bleibt in der Warteschlange.`);
      break;
    }
    const l = budget.limitReached(STATE_DIR, ALEX);
    if (l && !item.vonHand && !member) {
      console.log(`Monatslimit erreicht (${l}) – ${item.titel} bleibt in der Warteschlange.`);
      continue;
    }
    // Eigenes Limit des Mitglieds kann mitten im Lauf erreicht werden
    const ml = member ? await memberLimit(member) : '';
    if (ml) {
      console.log(`Monatslimit von ${member.name} erreicht (${ml}) – ${item.titel} bleibt in der Warteschlange.`);
      continue;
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
      await pruefe(item, member);
      q = q.filter((x) => x !== item);
    } catch (e) {
      console.error(`✖ ${item.titel} (v${item.version}): ${e.message}`);
      if (item.versuche >= 2) {
        q = q.filter((x) => x !== item);
        await sendFor(member, { title: `⚠️ Prüfung fehlgeschlagen: ${item.titel}`.slice(0, 200), message: e.message.slice(0, 300), tags: ['warning'], priority: 3 }).catch(() => {});
      }
    }
    history.setQueue(STATE_DIR, clean(q));
  }
}

main().catch((e) => {
  console.error('Textkontrolle fehlgeschlagen:', e.message);
  process.exit(1);
});
