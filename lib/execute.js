// Freigabe ausführen: auf der echten Bearbeiten-Seite (im unsichtbaren Browser, damit die Seite selbst Editor, Autor,
// Co-Autor*innen und Pflichtfelder wie beim Klicken behandelt) Feedback eintragen, bei „Veröffentlichen“ die
// freigegebenen kleinen Korrekturen vornehmen, Notizen am Textende löschen, ggf. Tag „Best of campus a college“ setzen –
// und dann Zurückweisen bzw. Veröffentlichen auslösen. Passt etwas nicht (Text inzwischen geändert, gesperrt, Korrektur
// nicht eindeutig zu finden, Co-Autor*innen offen …), wird ABGEBROCHEN und gemeldet – nichts wird geraten.
'use strict';

const BEST_OF = 'Best of campus a college';

class Abbruch extends Error {}

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
/** Markdown-Markierungen aus dem gelesenen Fließtext entfernen (so wie der Text im Editor wirklich steht). */
const plainMd = (s) =>
  String(s || '')
    .replace(/\s*⟵ \[nur fett formatiert, nicht als Zwischenüberschrift\]/g, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?=[^*\w]|$)/g, '$1$2');
/** „neu“ in Abschnitte zerlegen: *kursiv* und **fett** werden zu Formatierungen im Editor. */
function segments(s) {
  const out = [];
  const re = /\*\*([^*]+)\*\*|(^|[^*\w])\*([^*\n]+)\*(?=[^*\w]|$)/g;
  let last = 0;
  let m;
  while ((m = re.exec(s))) {
    const start = m.index + (m[2] ? m[2].length : 0);
    if (start > last) out.push({ text: s.slice(last, start) });
    if (m[1] != null) out.push({ text: m[1], bold: true });
    else out.push({ text: m[3], italic: true });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out.filter((x) => x.text);
}

const LOCKED = /(gesperrt|blockiert|wird (?:gerade |bereits |derzeit )?von .{2,60}? bearbeitet|in bearbeitung (?:durch|von)|bereits (?:in bearbeitung|geclaimt|reserviert))/i;

/**
 * Seite vorbereiten. plan = { aktion: 'zurueckweisen'|'veroeffentlichen', feedback, korrekturen: [{stelle,alt,neu}],
 * notizen: [..], bestOf: bool, coAutoren: [..] }, snap = gespeicherte Version (texte/<id>/v<n>.json).
 * Liefert die Liste der Änderungen. Wirft Abbruch, wenn etwas nicht eindeutig ist.
 */
async function prepare(page, snap, plan) {
  // 1) Seite wie erwartet?
  await page.waitForSelector('#article-form', { state: 'attached', timeout: 30000 }).catch(() => {
    throw new Abbruch('Bearbeiten-Seite nicht erkannt (Formular fehlt) – Login abgelaufen oder Seite geändert');
  });
  await page.waitForSelector('#story-editor .ql-editor', { state: 'attached', timeout: 30000 }).catch(() => {
    throw new Abbruch('Editor auf der Bearbeiten-Seite nicht gefunden');
  });
  for (const sel of ['#rejected_comment', '#published_comment', '#submit-action', '#bodytext', '#title', '#author-select'])
    if (!(await page.$(sel))) throw new Abbruch(`Element ${sel} fehlt auf der Bearbeiten-Seite – Seite geändert?`);
  // Sperr-Hinweise nur außerhalb des Formulars suchen – im Text selbst darf „gesperrt“ ruhig vorkommen.
  const outside = await page.evaluate(() => {
    const cs = document.getElementById('contentSection') || document.body;
    const form = document.getElementById('article-form');
    return cs.innerText.replace(form ? form.innerText : '', ' ');
  });
  const lock = LOCKED.exec(outside);
  if (lock) throw new Abbruch(`Text ist gesperrt („${lock[0]}“) – nichts eingetragen`);
  // Nur Texte, die noch „Ausstehend“ sind – sonst wurde er inzwischen (von jemand anderem oder einem früheren Lauf)
  // schon veröffentlicht/zurückgewiesen, und ein zweites Abschicken würde ihn wieder umstellen.
  const status = await page.evaluate(() => {
    const el = document.getElementById('news-status');
    return el ? el.value : null;
  });
  if (status === null) throw new Abbruch('Element #news-status fehlt auf der Bearbeiten-Seite – Seite geändert?');
  if (status !== 'pending') throw new Abbruch(`Text steht nicht mehr auf „Ausstehend“ (Status: ${status || 'leer'}) – schon bearbeitet? Nichts abgeschickt`);

  // 2) Hat jemand den Text inzwischen geändert? Dann nichts überschreiben.
  const now = await page.evaluate(() => ({
    title: document.getElementById('title').value,
    teaser: (document.getElementById('teaser') || {}).value || '',
    body: document.getElementById('bodytext').value,
  }));
  const a = snap.artikel;
  if (norm(now.title) !== norm(a.titel) || norm(now.teaser) !== norm(a.vorspann) || norm(now.body) !== norm(a.fliesstextHtml))
    throw new Abbruch('Der Text wurde seit der Prüfung geändert (Titel, Vorspann oder Fließtext) – nichts überschrieben');
  // Beim Abschicken schreibt die Seite den Fließtext aus dem Editor ins Formular – zeigt der Editor nicht denselben Text
  // (z. B. leer, weil er nicht richtig geladen hat), würde der Text überschrieben.
  const editorOk = await page.evaluate(() => {
    const q = Quill.find(document.getElementById('story-editor'));
    const d = document.createElement('div');
    d.innerHTML = document.getElementById('bodytext').value;
    const n = (s) => s.replace(/\s+/g, '');
    return !!q && n(q.root.textContent) === n(d.textContent);
  });
  if (!editorOk) throw new Abbruch('Der Editor zeigt nicht den gespeicherten Fließtext (nicht richtig geladen?) – nichts abgeschickt');

  // 3) Autor gesetzt (die Seite lädt die Liste nach)? Sonst würde der Text ohne Autor gespeichert.
  const assigned = await page.evaluate(() => (document.getElementById('assigned-author') || {}).value || '');
  await page
    .waitForFunction((uid) => document.getElementById('author-select').value === uid, assigned, { timeout: 30000 })
    .catch(() => {
      throw new Abbruch('Autor*in wurde auf der Seite nicht geladen – nichts eingetragen');
    });

  const changes = [];
  if (plan.aktion === 'veroeffentlichen') {
    if (plan.coAutoren && plan.coAutoren.length)
      throw new Abbruch(`Co-Autor*innen müssen noch eingetragen werden (${plan.coAutoren.join(', ')}) – bitte selbst eintragen und veröffentlichen`);

    // 4) Kleine Korrekturen: im Editor (Fließtext) oder in Titel/Vorspann/Bildtitel/Bildtext – nur wenn eindeutig.
    for (const k of plan.korrekturen || []) {
      const alt = plainMd(k.alt);
      if (!alt.trim()) throw new Abbruch(`Korrektur ohne „alt“-Text (${k.stelle}) – nicht eindeutig`);
      const segs = segments(String(k.neu || ''));
      // Übrig gebliebene Markdown-Sternchen (z. B. „*TikTok*s“) würden als Zeichen im Text landen – Gendersternchen
      // („Leser*innen“) stehen immer direkt nach einem Buchstaben und sind davon nicht betroffen.
      if (segs.some((x) => !x.bold && !x.italic && /(^|[^\w*])\*+[^*\s]/.test(x.text)))
        throw new Abbruch(`Korrektur „${String(k.neu).slice(0, 60)}“ enthält Formatierung, die sich nicht eindeutig umsetzen lässt – bitte selbst ausbessern`);
      // Stand Markdown (*kursiv*, **fett**) schon in „alt“, beschreibt „neu“ die Formatierung der Stelle vollständig.
      // Sonst muss die Stelle einheitlich formatiert sein; diese Formatierung bekommt dann auch der neue Text.
      const altMd = alt !== String(k.alt || '').replace(/\s*⟵ \[nur fett formatiert, nicht als Zwischenüberschrift\]/g, '');
      const r = await page.evaluate(
        ({ alt, segs, altMd }) => {
          const count = (hay, needle) => hay.split(needle).length - 1;
          const q = Quill.find(document.getElementById('story-editor'));
          // Text mit denselben Positionen wie im Editor: Bilder/Umbrüche (Embeds) zählen als ein Zeichen.
          const text = q.getContents().ops.map((op) => (typeof op.insert === 'string' ? op.insert : '\uFFFC')).join('');
          const n = count(text, alt);
          if (n === 1) {
            const idx = text.indexOf(alt);
            const fmt = (i) => q.getFormat(i, 1);
            const first = fmt(idx);
            for (let i = 1; i < alt.length; i++) {
              const f = fmt(idx + i);
              if ((f.link || '') !== (first.link || '')) return { fehler: 'enthält einen Link nur teilweise' };
              if (!altMd && (!!f.bold !== !!first.bold || !!f.italic !== !!first.italic)) return { fehler: 'ist uneinheitlich formatiert' };
            }
            q.deleteText(idx, alt.length, 'api');
            let pos = idx;
            for (const s of segs) {
              const bold = altMd ? !!s.bold : !!(s.bold || first.bold);
              const italic = altMd ? !!s.italic : !!(s.italic || first.italic);
              q.insertText(pos, s.text, { bold, italic, link: first.link || false }, 'api');
              pos += s.text.length;
            }
            return { ort: 'Fließtext' };
          }
          if (n > 1) return { fehler: `kommt im Fließtext ${n}-mal vor` };
          for (const [id, ort] of [['falMediaDescription', 'Bildtext'], ['falMediaTitle', 'Bildtitel'], ['title', 'Titel'], ['teaser', 'Vorspann'], ['falMediaCopyright', 'Copyright']]) {
            const el = document.getElementById(id);
            if (!el) continue;
            const c = count(el.value, alt);
            if (c === 1) {
              el.value = el.value.replace(alt, segs.map((s) => s.text).join(''));
              el.dispatchEvent(new Event('input', { bubbles: true }));
              return { ort };
            }
            if (c > 1) return { fehler: `kommt im ${ort} ${c}-mal vor` };
          }
          return { fehler: 'nicht gefunden' };
        },
        { alt, segs, altMd }
      );
      if (r.fehler) throw new Abbruch(`Korrektur „${alt.slice(0, 60)}“ ${r.fehler} – bitte selbst ausbessern`);
      changes.push(`${r.ort}: „${alt.trim().slice(0, 50)}“ → „${String(k.neu || '').trim().slice(0, 50) || '(gelöscht)'}“`);
    }

    // 5) Notizen an die Redaktion am Textende löschen (nur im letzten Drittel, nur wenn eindeutig).
    for (const note of plan.notizen || []) {
      const t = plainMd(note).trim();
      if (!t) continue;
      const r = await page.evaluate((t) => {
        const q = Quill.find(document.getElementById('story-editor'));
        const text = q.getContents().ops.map((op) => (typeof op.insert === 'string' ? op.insert : '\uFFFC')).join('');
        const idx = text.lastIndexOf(t);
        if (idx < 0 || text.indexOf(t) !== idx) return { fehler: idx < 0 ? 'nicht gefunden' : 'nicht eindeutig' };
        if (idx < text.length * 0.66) return { fehler: 'steht nicht am Textende' };
        q.deleteText(idx, t.length, 'api');
        return {};
      }, t);
      if (r.fehler) throw new Abbruch(`Notiz „${t.slice(0, 50)}“ ${r.fehler} – bitte selbst löschen`);
      changes.push(`Notiz am Textende gelöscht: „${t.slice(0, 50)}“`);
    }

    // 6) Tag „Best of campus a college“
    if (plan.bestOf) {
      const r = await page.evaluate((name) => {
        const sel = document.getElementById('tags-select');
        if (!sel) return { fehler: 'Tag-Auswahl fehlt' };
        const opt = [...sel.options].find((o) => o.text.trim() === name);
        if (!opt) return { fehler: 'Tag nicht gefunden' };
        if (opt.selected) return { schon: true };
        if (sel.selectedOptions.length >= 5) return { fehler: 'schon 5 Tags gesetzt' };
        opt.selected = true;
        return {};
      }, BEST_OF);
      if (r.fehler) throw new Abbruch(`Tag „${BEST_OF}“: ${r.fehler} – bitte selbst setzen`);
      if (!r.schon) changes.push(`Tag „${BEST_OF}“ gesetzt`);
    }
  }

  // 7) Feedback ins richtige Feld
  const field = plan.aktion === 'veroeffentlichen' ? '#published_comment' : '#rejected_comment';
  await page.evaluate(
    ({ field, text }) => {
      const el = document.querySelector(field);
      el.value = text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    },
    { field, text: plan.feedback }
  );
  changes.push(`Feedback eingetragen (${plan.feedback.length} Zeichen)`);
  return changes;
}

/**
 * Zurückweisen/Veröffentlichen so auslösen, wie der Knopf im Dialog es tut (rejectSubmit/publishSubmit der Seite),
 * und den abgeschickten Formular-Request zurückgeben. probelauf: Request wird abgefangen und NICHT gesendet.
 */
async function submit(page, aktion, { probelauf = false, timeoutMs = 60000 } = {}) {
  const isUpdate = (req) => req.method() === 'POST' && /action%5D=update/.test(req.url());
  let gotCapture;
  const capturedP = new Promise((r) => (gotCapture = r));
  if (probelauf)
    await page.route((u) => u.pathname === '/artikel/edit', async (route) => {
      const req = route.request();
      if (!isUpdate(req)) return route.fallback();
      const headers = await req.allHeaders();
      gotCapture({ url: req.url(), contentType: headers['content-type'] || '', body: req.postDataBuffer() });
      await route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>Probelauf – nicht gesendet</body></html>' });
    });
  const reqPromise = page.waitForRequest(isUpdate, { timeout: timeoutMs }).catch(() => null);
  await page.evaluate((aktion) => {
    const el = [...document.querySelectorAll('[x-data]')].find((e) => /articleForm\(/.test(e.getAttribute('x-data')));
    const data = Alpine.$data(el);
    if (aktion === 'veroeffentlichen') data.publishSubmit();
    else data.rejectSubmit();
  }, aktion);
  const req = await reqPromise;
  if (!req) throw new Abbruch('Die Seite hat das Formular nicht abgeschickt (Pflichtfeld-Prüfung der Seite?) – nichts gespeichert');
  if (probelauf) {
    const captured = await capturedP;
    await page.waitForLoadState('load').catch(() => {});
    return { probelauf: true, felder: parseMultipart(captured.body, captured.contentType) };
  }
  const res = await req.response().catch(() => null);
  await page.waitForLoadState('load', { timeout: timeoutMs }).catch(() => {});
  return { probelauf: false, status: res ? res.status() : null, url: page.url() };
}

/** multipart/form-data → [[name, wert]] (Dateien nur als Name/Größe). */
function parseMultipart(buf, contentType) {
  const b = (/boundary=([^;]+)/.exec(contentType || '') || [])[1];
  if (!b || !buf) return [];
  const parts = buf.toString('latin1').split('--' + b).slice(1, -1);
  return parts.map((p) => {
    const [head, ...rest] = p.replace(/^\r\n/, '').split('\r\n\r\n');
    const name = (/name="([^"]*)"/.exec(head) || [])[1] || '';
    const file = /filename="/.test(head);
    const value = Buffer.from(rest.join('\r\n\r\n').replace(/\r\n$/, ''), 'latin1').toString('utf8');
    return [name, file ? `[Datei, ${value.length} Bytes]` : value];
  });
}

module.exports = { prepare, submit, parseMultipart, segments, plainMd, Abbruch, BEST_OF };
