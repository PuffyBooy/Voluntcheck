// Alle Stellen, an denen der Bot die Bearbeiten-Seite liest, an einem Ort. Ändert campus a college die Seite, wird nur
// hier angepasst. Regeln: Fehlt ein Pflicht-Element, wird der Text NICHT geprüft – der Bot meldet, was fehlt, statt zu raten.
// Stand: erfasste Seite vom 22.10.2026 (TYPO3-Extension hirokicampus_articleedit, Quill-Editor, Alpine.js).
'use strict';

const P = 'tx_hirokicampus_articleedit';

module.exports = {
  PREFIX: P,
  // Formular und Artikel-ID (die Zahl am Ende der URL ist die Autoren-ID, NICHT die Artikel-ID)
  form: /<form\b[^>]*id="article-form"[^>]*>/,
  newsId: new RegExp(`name="${P.replace(/[[\]]/g, '\\$&')}\\[news\\]\\[__identity\\]"[^>]*value="(\\d+)"`),
  // Kopfzeile über dem Formular: „Ausstehend“ + ggf. „Honorar-Artikel "…"“
  statusHead: /<div class="uppercase text-primary font-bold text-sm">([\s\S]*?)<\/div>\s*<div class="shrink-0"/,
  // Versteckte Felder mit Metadaten
  specialType: /<input[^>]*id="is-special-type"[^>]*value="([^"]*)"/,
  newsStatus: /<input[^>]*id="news-status"[^>]*value="([^"]*)"/,
  authorUid: /<input[^>]*id="assigned-author"[^>]*value='?"?(\d+)/,
  definedCoAuthors: /<input[^>]*id="defined-co-authors"[^>]*value="([^"]*)"/,
  // Inhalt
  title: /<input[^>]*id="title"[^>]*>/,
  teaser: /<textarea[^>]*id="teaser"[^>]*>([\s\S]*?)<\/textarea>/,
  bodytext: /<input[^>]*id="bodytext"[^>]*value="([^"]*)"/,
  coAuthorsProposal: /<textarea[^>]*id="coAuthorsProposal"[^>]*>([\s\S]*?)<\/textarea>/,
  rejectedComment: /<textarea[^>]*id="rejected_comment"[^>]*>([\s\S]*?)<\/textarea>/,
  publishedComment: /<textarea[^>]*id="published_comment"[^>]*>([\s\S]*?)<\/textarea>/,
  // Kategorie: Radiobuttons + Beschriftung
  categoryRadio: new RegExp(`<input[^>]*id="(news-category-radio-group-\\d+)"[^>]*name="${P}\\[news\\]\\[categories\\]"[^>]*>`, 'g'),
  labelFor: (id) => new RegExp(`<label[^>]*for="${id}"[^>]*>([\\s\\S]*?)<\\/label>`),
  // Schule (mit Adresse → PLZ → Bundesland)
  schoolSelect: /<select[^>]*id="school-select"[^>]*>([\s\S]*?)<\/select>/,
  // Ressort, Region, Tags (ausgewählte Optionen)
  resortSelect: /<select[^>]*id="resort"[^>]*>([\s\S]*?)<\/select>/,
  regionSelect: /<select[^>]*id="region"[^>]*>([\s\S]*?)<\/select>/,
  tagsSelect: /<select[^>]*id="tags-select"[^>]*>([\s\S]*?)<\/select>/,
  // Artikelfoto
  photoImg: /<img[^>]*data-crop="image"[^>]*>/,
  photoTitle: /<input[^>]*id="falMediaTitle"[^>]*>/,
  photoDescription: /<input[^>]*id="falMediaDescription"[^>]*>/,
  photoCopyright: /<input[^>]*id="falMediaCopyright"[^>]*>/,
  hasPhoto: /<input[^>]*id="hasFalMediaFlagInput"[^>]*value="(\d)"/,
  // Knöpfe, die es geben muss, damit der Bot später zurückweisen/veröffentlichen kann (nur Kontrolle)
  rejectButton: /@click="rejectSubmit\(\)"/,
  publishButton: /@click="publishSubmit\(\)"/,
  // Frühere Rückmeldungen: Inhaltselement oben auf der Seite (vor dem Formular) und Hinweisboxen
  topFrames: /<div id="c\d+" class="frame frame-type-textmedia[^"]*">([\s\S]*?)<\/div>\s*<\/div>\s*<\/div>\s*<\/div>/g,
  notices: /<(div|p|section)[^>]*class="[^"]*(?:alert|notice|message|flash|feedback|info)[^"]*"[^>]*>([\s\S]*?)<\/\1>/gi,
};
