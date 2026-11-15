// Prüfung eines Texts durch Claude: Systemprompt = die Richtliniendateien (unverändert) + Aufgabe, User-Prompt = das
// Artikelobjekt mit Versionsvergleich. Websuche für den Faktencheck ist immer dabei. Antwort: JSON nach festem Schema.
// API-Key über die Umgebungsvariable ANTHROPIC_API_KEY.
'use strict';

const fs = require('fs');
const path = require('path');
const Anthropic = require('@anthropic-ai/sdk').default;
const { jsonSchemaOutputFormat } = require('@anthropic-ai/sdk/helpers/json-schema');

const ROOT = path.join(__dirname, '..');

// Listenpreise in $ pro 1 Mio. Tokens (Stand 10/2026); Websuche 10 $ pro 1.000 Suchen.
const PRICES = {
  'claude-opus-5-5': { in: 4, out: 20, cacheWrite: 5, cacheRead: 0.2 },
  'claude-sonnet-5-5': { in: 2, out: 10, cacheWrite: 2.5, cacheRead: 0.2 },
};
const SEARCH_PRICE = 0.01;

const str = { type: 'string' };
const OPTIONAL = ['tags_empfehlung', 'aufmacher_kandidat'];
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'entscheidung', 'begruendung_fuer_mich', 'feedback', 'kleine_korrekturen', 'co_autoren', 'tag_best_of', 'tags_empfehlung', 'aufmacher_kandidat', 'goldstern_kandidat',
    'goldstern_einschaetzung', 'goldstern_check', 'goldstern_feedback', 'goldstern_tipps_feedback', 'goldstern_empfehlung', 'kategorie_hinweis', 'faktencheck', 'textsorte',
    'notizen_am_textende', 'med_uni',
  ],
  properties: {
    entscheidung: { type: 'string', enum: ['ZURUECKWEISEN', 'VEROEFFENTLICHEN'] },
    begruendung_fuer_mich: str,
    feedback: str,
    kleine_korrekturen: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['stelle', 'alt', 'neu'], properties: { stelle: str, alt: str, neu: str } },
    },
    co_autoren: { type: 'array', items: str },
    tag_best_of: { type: 'boolean' },
    tags_empfehlung: { type: 'array', items: { type: 'string', enum: ['atbo', 'Das solltet ihr lesen', 'Topstory'] } },
    aufmacher_kandidat: { type: 'boolean' },
    goldstern_kandidat: { type: 'boolean' },
    goldstern_einschaetzung: { type: 'string', enum: ['KANDIDAT', 'POTENZIAL', 'NEIN'] },
    goldstern_check: {
      anyOf: [
        { type: 'null' },
        { type: 'array', items: { type: 'object', additionalProperties: false, required: ['kriterium', 'erfuellt', 'beleg'], properties: { kriterium: str, erfuellt: { type: 'boolean' }, beleg: str } } },
      ],
    },
    goldstern_feedback: { anyOf: [str, { type: 'null' }] },
    goldstern_tipps_feedback: { anyOf: [str, { type: 'null' }] },
    goldstern_empfehlung: { anyOf: [str, { type: 'null' }] },
    kategorie_hinweis: { anyOf: [str, { type: 'null' }] },
    faktencheck: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['aussage', 'ergebnis', 'quelle'], properties: { aussage: str, ergebnis: str, quelle: str } },
    },
    textsorte: str,
    notizen_am_textende: { type: 'array', items: str },
    med_uni: {
      anyOf: [
        { type: 'null' },
        {
          type: 'object',
          additionalProperties: false,
          required: ['teilnahmeberechtigt', 'thema', 'expertin', 'zitate_gefunden', 'zitate'],
          properties: { teilnahmeberechtigt: { type: 'boolean' }, thema: str, expertin: str, zitate_gefunden: { type: 'integer' }, zitate: { type: 'array', items: str } },
        },
      ],
    },
  },
};

/** Grobe Schema-Prüfung (eigene Antwort ohne Structured Output). Liefert die Liste der Fehler. */
function validate(r) {
  const errs = [];
  if (!r || typeof r !== 'object') return ['keine JSON-Antwort'];
  // tags_empfehlung/aufmacher_kandidat sind neu (Kontrollregeln 15.11.2026) – fehlen sie, gelten leer/false
  for (const k of SCHEMA.required) if (!(k in r) && !OPTIONAL.includes(k)) errs.push(`Feld fehlt: ${k}`);
  if ('tags_empfehlung' in r && !Array.isArray(r.tags_empfehlung)) errs.push('tags_empfehlung ist keine Liste');
  if ('aufmacher_kandidat' in r && typeof r.aufmacher_kandidat !== 'boolean') errs.push('aufmacher_kandidat ist nicht true/false');
  if (!['ZURUECKWEISEN', 'VEROEFFENTLICHEN'].includes(r.entscheidung)) errs.push('entscheidung ungültig');
  for (const k of ['begruendung_fuer_mich', 'feedback', 'textsorte']) if (typeof r[k] !== 'string') errs.push(`${k} ist kein Text`);
  for (const k of ['kleine_korrekturen', 'co_autoren', 'faktencheck', 'notizen_am_textende']) if (!Array.isArray(r[k])) errs.push(`${k} ist keine Liste`);
  for (const k of ['tag_best_of', 'goldstern_kandidat']) if (typeof r[k] !== 'boolean') errs.push(`${k} ist nicht true/false`);
  if (Array.isArray(r.kleine_korrekturen) && r.kleine_korrekturen.some((k) => !k || typeof k.alt !== 'string' || typeof k.neu !== 'string')) errs.push('kleine_korrekturen unvollständig');
  if (!['KANDIDAT', 'POTENZIAL', 'NEIN'].includes(r.goldstern_einschaetzung)) errs.push('goldstern_einschaetzung ungültig');
  if (r.goldstern_check != null && !Array.isArray(r.goldstern_check)) errs.push('goldstern_check ist keine Liste');
  return errs;
}

/** Systemprompt aus den Richtliniendateien (vollständig, nicht gekürzt) + Aufgabe. */
function systemPrompt(files) {
  const parts = files.map((f) => `<richtlinie datei="${path.basename(f)}">\n${fs.readFileSync(path.join(ROOT, f), 'utf8').trim()}\n</richtlinie>`);
  parts.push(fs.readFileSync(path.join(ROOT, 'prompts', 'aufgabe-textkontrolle.md'), 'utf8').trim());
  return parts.join('\n\n');
}

/** Letzten JSON-Block aus dem Antworttext holen. */
function extractJson(text) {
  const blocks = [...String(text).matchAll(/```json\s*([\s\S]*?)```/g)].map((m) => m[1]);
  const candidates = blocks.length ? blocks.reverse() : [String(text).slice(String(text).indexOf('{'), String(text).lastIndexOf('}') + 1)];
  for (const c of candidates) {
    try {
      return JSON.parse(c);
    } catch {}
  }
  return null;
}

function addUsage(total, u) {
  if (!u) return total;
  total.input += u.input_tokens || 0;
  total.output += u.output_tokens || 0;
  total.cacheWrite += u.cache_creation_input_tokens || 0;
  total.cacheRead += u.cache_read_input_tokens || 0;
  total.searches += (u.server_tool_use && u.server_tool_use.web_search_requests) || 0;
  return total;
}

function cost(model, u) {
  const p = PRICES[model] || PRICES['claude-opus-5-5'];
  return +((u.input * p.in + u.output * p.out + u.cacheWrite * p.cacheWrite + u.cacheRead * p.cacheRead) / 1e6 + u.searches * SEARCH_PRICE).toFixed(4);
}

/**
 * Text prüfen. input = { artikel, autor, runde, fruehereRueckmeldungen, fruehereBotPruefungen, versionsvergleich, medUni }.
 * Liefert { ergebnis, model, usage, kosten, rohtext, repariert }.
 */
async function review(input, { model = 'claude-opus-5-5', effort = 'high', richtlinien, maxSearches = 8, deadlineMin = 12, client = new Anthropic() } = {}) {
  // Harte Obergrenze pro Text: hängt ein Stream, bricht die Prüfung ab (statt bis zum Job-Zeitlimit zu laufen).
  const until = Date.now() + deadlineMin * 60000;
  const opts = () => ({ signal: AbortSignal.timeout(Math.max(1000, until - Date.now())) });
  const timedOut = (e) => (Date.now() >= until - 500 ? new Error(`Prüfung nach ${deadlineMin} Min. abgebrochen (Zeitlimit)`) : e);
  const system = systemPrompt(richtlinien);
  const user =
    `Heute ist der ${new Date().toLocaleDateString('de-AT', { timeZone: 'Europe/Vienna' })}. Prüfe diesen eingereichten Text nach den Richtlinien. ` +
    `Mach den Faktencheck mit der Websuche und antworte am Ende mit dem JSON-Block.\n\n<eingabe>\n${JSON.stringify(input, null, 1)}\n</eingabe>`;
  const messages = [{ role: 'user', content: user }];
  const usage = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, searches: 0 };
  let msg;
  for (let i = 0; i < 6; i++) {
    msg = await client.beta.messages
      .stream({
        model,
        max_tokens: 64000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        thinking: { type: 'adaptive' },
        output_config: { effort },
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: maxSearches, user_location: { type: 'approximate', country: 'AT', timezone: 'Europe/Vienna' } }],
        messages,
      }, opts())
      .finalMessage()
      .catch((e) => {
        throw timedOut(e);
      });
    addUsage(usage, msg.usage);
    if (msg.stop_reason !== 'pause_turn') break;
    messages.push({ role: 'assistant', content: msg.content }); // Websuche lief zu lange – fortsetzen
  }
  if (msg.stop_reason === 'refusal') throw new Error(`Claude hat die Prüfung abgelehnt (${(msg.stop_details && msg.stop_details.category) || 'ohne Kategorie'})`);
  if (msg.stop_reason === 'max_tokens') throw new Error('Antwort abgeschnitten (max_tokens)');
  const rohtext = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  let ergebnis = extractJson(rohtext);
  let repariert = false;
  if (validate(ergebnis).length) {
    // Antwort nicht im erwarteten Format: einmal in das feste Schema übertragen lassen (ohne Websuche, Inhalt unverändert).
    const fix = await client.messages.parse({
      model,
      max_tokens: 16000,
      output_config: { effort: 'low', format: jsonSchemaOutputFormat(SCHEMA) },
      messages: [
        {
          role: 'user',
          content: `Übertrage diese Prüfung eines Schülertexts exakt in das JSON-Schema. Formuliere nichts um, kürze nichts, erfinde nichts dazu; fehlende Angaben leer lassen.\n\n<pruefung>\n${rohtext}\n</pruefung>`,
        },
      ],
    }, opts()).catch((e) => {
      throw timedOut(e);
    });
    addUsage(usage, fix.usage);
    ergebnis = fix.parsed_output;
    repariert = true;
    const errs = validate(ergebnis);
    if (errs.length) throw new Error('Antwort nicht lesbar: ' + errs.join(', '));
  }
  // Einheitlich machen – danach richten sich die Knöpfe auf der Freigabe-Seite:
  // Kandidat nur mit „Veröffentlichen“ und Goldstern-Feedback (sonst Potenzial) → Knopf „Veröffentlichen + Goldstern“
  const pub = ergebnis.entscheidung === 'VEROEFFENTLICHEN';
  const TAGS = SCHEMA.properties.tags_empfehlung.items.enum;
  ergebnis.tags_empfehlung = pub && Array.isArray(ergebnis.tags_empfehlung) ? [...new Set(ergebnis.tags_empfehlung.filter((t) => TAGS.includes(t)))] : [];
  ergebnis.aufmacher_kandidat = pub && ergebnis.aufmacher_kandidat === true;
  const text = (x) => String(x || '').trim();
  if (ergebnis.goldstern_einschaetzung === 'KANDIDAT' && !(pub && text(ergebnis.goldstern_feedback))) ergebnis.goldstern_einschaetzung = 'POTENZIAL';
  ergebnis.goldstern_kandidat = ergebnis.goldstern_einschaetzung === 'KANDIDAT';
  if (!ergebnis.goldstern_kandidat) Object.assign(ergebnis, { goldstern_feedback: null, goldstern_empfehlung: null });
  // Goldstern-Tipps nur bei Potenzial als zweiter Knopf neben „Veröffentlichen“
  if (!pub || ergebnis.goldstern_einschaetzung !== 'POTENZIAL' || !text(ergebnis.goldstern_tipps_feedback)) ergebnis.goldstern_tipps_feedback = null;
  return { ergebnis, model: msg.model || model, usage, kosten: cost(model, usage), rohtext, repariert };
}

module.exports = { review, validate, extractJson, systemPrompt, cost, SCHEMA };
