// Bearbeiten-Seite → strukturiertes Artikelobjekt (Titel, Vorspann, Fließtext mit Formatierung, Bilder, Kategorie, Typ,
// Co-Autor-Vorschläge, frühere Rückmeldungen, Schule mit Bundesland). Fehlt ein Pflicht-Element, wirft parseEditPage()
// einen Fehler mit dem Namen des Elements – der Text wird dann nicht geprüft, sondern gemeldet.
'use strict';

const S = require('./selectors');
const { bundeslandAusPlz } = require('./profile');

// Kooperation IKB (Innsbrucker Kommunalbetriebe): nur Schüler*innen aus Innsbruck und Umgebung; redigiert nur Max Langer
const IKB = /\bIKB\b|innsbrucker\s+kommunalbetriebe/i;

const decode = (s) =>
  String(s || '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
const plain = (h) => decode(String(h || '').replace(/<svg[\s\S]*?<\/svg>/g, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const attr = (tag, name) => decode((new RegExp(`\\b${name}="([^"]*)"`).exec(tag || '') || [])[1] || '');

class PageError extends Error {
  constructor(element) {
    super(`Bearbeiten-Seite: „${element}“ nicht gefunden – Seite geändert? Text wird nicht geprüft.`);
    this.element = element;
  }
}

function need(re, html, element) {
  const m = re.exec(html);
  if (!m) throw new PageError(element);
  return m;
}

/** Ausgewählte Optionen eines <select> (Text + Attribute). */
function selected(selectHtml) {
  return [...String(selectHtml || '').matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/g)]
    .filter((m) => /\bselected\b/.test(m[1]))
    .map((m) => ({ value: attr(m[1], 'value'), text: plain(m[2]), name: attr(m[1], 'data-name'), address: attr(m[1], 'data-address') }))
    .filter((o) => o.value !== '');
}

const span = (h, cls) => plain((new RegExp(`<span[^>]*class="${cls}"[^>]*>([\\s\\S]*?)<\\/span>`).exec(h) || [])[1]);
/** Bild im Text: der Editor speichert <figure class="image-figure"><img alt=…><figcaption>caption-text + credits-text</figcaption>. */
const figureInfo = (inner) => {
  const a = (/<img\b([^>]*)>/i.exec(inner) || [])[1] || '';
  return { src: attr(a, 'src'), alt: attr(a, 'alt'), caption: span(inner, 'caption-text'), credits: span(inner, 'credits-text') };
};
/** Absatz besteht nur aus fett gesetztem Text (aus dem HTML entschieden, damit * in Gender-Stern/Kursiv nicht stört). */
const onlyBold = (raw) => !!plain(raw) && /<(strong|b)\b/i.test(raw) && !plain(raw.replace(/<(strong|b)\b[^>]*>[\s\S]*?<\/\1>/gi, ''));

/**
 * Quill-HTML → lesbarer Text mit Formatierung:
 *   ## Zwischenüberschrift · **fett** · *kursiv* · [Linktext](URL) · > Zitat · - Listenpunkt · [Bild: …]
 * Absätze, die NUR fett sind, werden zusätzlich markiert (häufiger Fehler: fett statt Button „Zwischenüberschrift“).
 */
function bodyToText(html) {
  html = String(html).replace(/<figure\b[^>]*>([\s\S]*?)<\/figure>/gi, (_, inner) => {
    const f = figureInfo(inner);
    const bits = [f.alt, f.caption && 'Bildtext: ' + f.caption, f.credits && 'Credits: ' + f.credits].filter(Boolean);
    return `<p>[Bild im Text: ${f.src}${bits.length ? ' · ' + bits.join(' · ') : ''}]</p>`;
  });
  const inline = (h) =>
    String(h)
      .replace(/<img\b([^>]*)>/gi, (_, a) => {
        const bits = [attr(a, 'alt'), attr(a, 'title'), attr(a, 'data-title'), attr(a, 'data-description'), attr(a, 'data-copyright')].filter(Boolean);
        return ` [Bild im Text: ${attr(a, 'src')}${bits.length ? ' · ' + bits.join(' · ') : ''}] `;
      })
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_, a, t) => `[${plain(t)}](${attr(a, 'href')})`)
      .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, __, t) => (plain(t) ? `**${t}**` : t))
      .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, __, t) => (plain(t) ? `*${t}*` : t))
      .replace(/<u\b[^>]*>([\s\S]*?)<\/u>/gi, '_$1_')
      .replace(/<s\b[^>]*>([\s\S]*?)<\/s>/gi, '~~$1~~')
      .replace(/<[^>]+>/g, '');
  const blocks = [];
  const re = /<(p|h[1-6]|blockquote|li|pre)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[1].toLowerCase();
    const raw = m[2];
    const text = decode(inline(raw)).replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
    if (!text) continue;
    if (/^h[1-6]$/.test(tag)) blocks.push('#'.repeat(Math.min(+tag[1], 3)) + ' ' + text);
    else if (tag === 'blockquote') blocks.push('> ' + text);
    else if (tag === 'li') blocks.push('- ' + text);
    else if (onlyBold(raw) && plain(raw).length < 140) blocks.push(text + '   ⟵ [nur fett formatiert, nicht als Zwischenüberschrift]');
    else blocks.push(text);
  }
  return blocks.join('\n\n');
}

function parseEditPage(html, { url = '' } = {}) {
  need(S.form, html, 'Artikel-Formular');
  need(S.rejectButton, html, 'Knopf Zurückweisen');
  need(S.publishButton, html, 'Knopf Veröffentlichen');
  const newsId = need(S.newsId, html, 'Artikel-ID')[1];
  const titleTag = need(S.title, html, 'Titel')[0];
  const bodyHtml = decode(need(S.bodytext, html, 'Fließtext')[1]);

  const cats = [...html.matchAll(S.categoryRadio)].map((m) => ({
    value: attr(m[0], 'value'),
    checked: /\bchecked\b/.test(m[0]),
    label: plain((S.labelFor(m[1]).exec(html) || [])[1]),
  }));
  if (!cats.length) throw new PageError('Kategorie');
  const kategorie = cats.find((c) => c.checked);
  if (!kategorie) throw new PageError('ausgewählte Kategorie');

  const head = plain((S.statusHead.exec(html) || [])[1]);
  const special = (S.specialType.exec(html) || [])[1] || '';
  const tags = selected((S.tagsSelect.exec(html) || [])[1]).map((o) => o.text);
  const kampagne = (/(?:Honorar|Sachpreis|Kooperation|Geld|Goodie)[^"„“]*["„“](.+)["“”]/i.exec(head) || [])[1] || '';
  // Nur die Innsbrucker Kooperation – nicht die Tags „MedUni Graz“/„MedUni Wien“
  const INNSBRUCK = /med(?:izinische)?\s*-?\s*uni(?:versit(?:ä|ae)t)?\s+innsbruck/i;
  const medUni = tags.some((t) => INNSBRUCK.test(t)) || INNSBRUCK.test(head);
  const ikb = tags.some((t) => IKB.test(t)) || IKB.test(head) || IKB.test(kampagne);
  const honorar = special === 'fee';
  const grundTyp = honorar ? 'Honorar' : special === 'prize' ? 'Sachpreis' : special ? `Spezial (${special})` : '';
  const typ = [grundTyp, medUni ? 'Kooperation Med Uni Innsbruck' : '', ikb ? 'Kooperation IKB' : ''].filter(Boolean).join(' + ') || 'normal';

  const school = selected((S.schoolSelect.exec(html) || [])[1])[0] || null;
  const plz = school ? (/\b(\d{4})\b/.exec(school.address) || [])[1] || '' : '';

  const photoImg = (S.photoImg.exec(html) || [])[0] || '';
  const hasPhoto = ((S.hasPhoto.exec(html) || [])[1] || '0') === '1';
  const bilder = [];
  if (hasPhoto || photoImg)
    bilder.push({
      art: 'Artikelfoto',
      src: attr(photoImg, 'src'),
      breite: +attr(photoImg, 'width') || null,
      hoehe: +attr(photoImg, 'height') || null,
      bildtitel: attr((S.photoTitle.exec(html) || [])[0], 'value'),
      bildtext: attr((S.photoDescription.exec(html) || [])[0], 'value'),
      copyright: attr((S.photoCopyright.exec(html) || [])[0], 'value'),
    });
  for (const m of bodyHtml.matchAll(/<figure\b[^>]*>([\s\S]*?)<\/figure>|<img\b([^>]*)>/gi)) {
    const f = m[1] != null ? figureInfo(m[1]) : { src: attr(m[2], 'src'), alt: attr(m[2], 'alt'), caption: '', credits: '' };
    bilder.push({ art: 'Bild im Text', src: f.src, bildtitel: f.alt, bildtext: f.caption, copyright: f.credits });
  }

  // Frühere Rückmeldungen: vorbefüllte Kommentarfelder + Inhalte/Hinweise über dem Formular
  const formAt = html.search(S.form);
  const above = html.slice(Math.max(0, html.indexOf('id="contentSection"')), formAt);
  const frueher = [
    ...[...above.matchAll(S.topFrames)].map((m) => plain(m[1])),
    ...[...above.matchAll(S.notices)].map((m) => plain(m[2])),
  ].filter((t) => t && t.length > 3 && !/^Ausstehend/.test(t));
  const rejectedPrefill = plain((S.rejectedComment.exec(html) || [])[1]);
  const publishedPrefill = plain((S.publishedComment.exec(html) || [])[1]);

  let definedCoAuthors = [];
  try {
    definedCoAuthors = JSON.parse(decode((S.definedCoAuthors.exec(html) || [])[1] || '[]'));
  } catch {}

  return {
    newsId,
    url,
    status: head.split(/\s{2,}|(?=Honorar|Sachpreis|Kooperation)/)[0].trim() || (S.newsStatus.exec(html) || [])[1] || '',
    kopfzeile: head,
    titel: attr(titleTag, 'value'),
    vorspann: decode((S.teaser.exec(html) || [])[1] || '').trim(),
    fliesstext: bodyToText(bodyHtml),
    fliesstextHtml: bodyHtml,
    zeichen: plain(bodyHtml).length,
    kategorie: kategorie.label,
    kategorien: cats.map((c) => c.label),
    typ,
    kampagne,
    medUni,
    ikb,
    honorar,
    ressort: (selected((S.resortSelect.exec(html) || [])[1])[0] || {}).text || '',
    region: (selected((S.regionSelect.exec(html) || [])[1])[0] || {}).text || '',
    tags,
    bilder,
    coAutorenVorschlag: decode((S.coAuthorsProposal.exec(html) || [])[1] || '').trim(),
    coAutoren: definedCoAuthors,
    autorUid: (S.authorUid.exec(html) || [])[1] || '',
    schule: school ? { name: school.name || school.text, adresse: school.address, plz, bundesland: bundeslandAusPlz(plz) } : null,
    fruehereRueckmeldungen: frueher,
    kommentarfelder: { zurueckweisen: rejectedPrefill, veroeffentlichen: publishedPrefill },
    oTonPlatzhalter: /\[\s*O-?\s*TON[^\]]*\]/i.test(bodyHtml),
  };
}

module.exports = { parseEditPage, bodyToText, PageError, IKB };

// Schnelltest:  node lib/article.js <gespeicherte-bearbeiten-seite.html>
if (require.main === module) {
  const a = parseEditPage(require('fs').readFileSync(process.argv[2], 'utf8'));
  const { fliesstextHtml, ...rest } = a;
  console.log(JSON.stringify(rest, null, 2));
}
