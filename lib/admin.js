// Liest den Spezial-Typ (Honorar / Sachpreis) aus der Artikelverwaltung von campus a college.
// NUR LESEN: meldet sich an, fragt die Artikelliste ab (genau wie die Seite /artikel selbst) und meldet sich wieder ab.
// Es wird nichts angeklickt, gespeichert oder verändert. Zugangsdaten und Cookies werden nie ausgegeben.
'use strict';

const BASE = process.env.CAC_BASE || require('./scraper').BASE;

const UA = 'cac-volontaer-alarm/1.0 (privater Benachrichtigungsdienst der Redaktion)';
const TYPES = { fee: 'Honorar', prize: 'Sachpreis' };
// Meldung bei falschen Zugangsdaten (campus leitet zum Login zurück). Gleicher Text für die Selbst-Sperre im Team (check.js).
const LOGIN_FAILED = 'Login fehlgeschlagen (Artikelverwaltung nicht erreichbar) – Zugangsdaten prüfen';

const decode = (s) =>
  String(s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));

const norm = (s) =>
  decode(String(s || '').replace(/<[^>]+>/g, ' '))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

function createSession({ user = process.env.CAC_USER, password = process.env.CAC_PASSWORD } = {}) {
  const cookies = new Map();
  let recordsUrl = '';
  let contentObjectUid = '';
  let loggedIn = false;
  let loginError = null; // höchstens ein Login-Versuch pro Lauf, damit der Account nicht gesperrt wird

  async function request(url, opts = {}, hops = 0) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 30000);
    let res;
    try {
      res = await fetch(new URL(url, BASE), {
        ...opts,
        redirect: 'manual',
        signal: ctrl.signal,
        headers: {
          'User-Agent': UA,
          'Accept-Language': 'de-AT,de',
          ...(cookies.size ? { Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
          ...(opts.headers || {}),
        },
      });
    } finally {
      clearTimeout(t);
    }
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      const k = pair.slice(0, i).trim();
      const v = pair.slice(i + 1).trim();
      if (!v || v === 'deleted') cookies.delete(k);
      else cookies.set(k, v);
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location') && hops < 5) {
      return request(new URL(res.headers.get('location'), new URL(url, BASE)).href, {}, hops + 1);
    }
    return { status: res.status, url: res.url, text: await res.text() };
  }

  async function login() {
    if (loggedIn) return;
    if (loginError) throw loginError;
    try {
      await doLogin();
      loggedIn = true;
    } catch (e) {
      loginError = e;
      throw e;
    }
  }

  async function doLogin() {
    if (!user || !password) throw new Error('CAC_USER / CAC_PASSWORD fehlen');

    const page = await request('/login?redirect=%2Fartikel');
    const i = page.text.indexOf('%5Baction%5D=login&');
    if (i < 0) throw new Error('Login-Formular nicht gefunden');
    const form = page.text.slice(page.text.lastIndexOf('<form', i), page.text.indexOf('</form>', i));
    const action = decode((/action="([^"]+)"/.exec(form) || [])[1]);
    const body = new URLSearchParams();
    for (const m of form.matchAll(/<input[^>]*type="hidden"[^>]*>/g)) {
      const name = (/name="([^"]*)"/.exec(m[0]) || [])[1];
      const value = (/value="([^"]*)"/.exec(m[0]) || [])[1] || '';
      if (name) body.set(decode(name), decode(value));
    }
    body.set('user', user);
    body.set('pass', password);
    body.set('logintype', 'login');

    await request(action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    const list = await request('/artikel');
    recordsUrl = decode((/data-get-records-url="([^"]+)"/.exec(list.text) || [])[1]);
    contentObjectUid = (/data-content-object-uid="(\d+)"/.exec(list.text) || [])[1] || '';
    if (!recordsUrl || !contentObjectUid) throw new Error(LOGIN_FAILED);
    if (!/article_specialtype_/.test(list.text)) throw new Error('Angemeldet, aber kein „Typ“-Filter sichtbar – fehlen dem Account Rechte?');
  }

  async function query(searchTerm, specialType) {
    const fd = new FormData();
    fd.append('searchTerm', searchTerm);
    fd.append('statusFilter', '-1');
    fd.append('specialTypeFilter', specialType);
    fd.append('offset', '0');
    fd.append('limit', '25');
    fd.append('contentObjectUid', contentObjectUid);
    const r = await request(recordsUrl, { method: 'POST', headers: { 'X-Requested-With': 'XMLHttpRequest' }, body: fd });
    if (r.status !== 200) throw new Error(`Artikelliste HTTP ${r.status}`);
    const total = +((/id="totalFilterRecords"[^>]*value="(\d+)"/.exec(r.text) || /value="(\d+)"[^>]*id="totalFilterRecords"/.exec(r.text) || [])[1] ?? NaN);
    if (Number.isNaN(total)) throw new Error('Antwort der Artikelliste nicht lesbar');
    // Spaltenköpfe (falls mitgeliefert), sonst Reihenfolge wie auf /artikel: Titel, Typ, Ressort, ...
    const heads = [...r.text.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => norm(m[1]));
    const typFromHead = heads.indexOf('typ') >= 0;
    const typCol = typFromHead ? heads.indexOf('typ') : 1;
    const rows = [...r.text.matchAll(/<tr[\s\S]*?<\/tr>/g)]
      .map((m) => {
        const cells = [...m[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[0]);
        if (!cells.length) return null;
        // Typ-Zelle: sichtbarer Text plus title-/aria-Attribute (falls dort nur ein Symbol steht)
        const typHtml = cells[typCol] || '';
        const attrs = [...typHtml.matchAll(/(?:title|aria-label|data-tooltip[\w-]*)="([^"]*)"/g)].map((a) => a[1]).join(' ');
        return { text: norm(m[0]), typ: norm(typHtml + ' ' + attrs), cells: cells.map(norm) };
      })
      .filter(Boolean);
    return { total, rows, typFromHead };
  }

  const COLS = ['titel', 'typ', 'ressort', 'sichtbarkeit', 'status', 'autor', 'schule', 'aktionen'];

  /** Rohe Seite der Artikelliste (genau die Abfrage, die /artikel beim Filtern selbst macht). */
  async function fetchList({ status = '-1', search = '', offset = 0, limit = 100 } = {}) {
    await login();
    const fd = new FormData();
    fd.append('searchTerm', search);
    fd.append('statusFilter', status);
    fd.append('specialTypeFilter', '-1');
    fd.append('offset', String(offset));
    fd.append('limit', String(limit));
    fd.append('contentObjectUid', contentObjectUid);
    const r = await request(recordsUrl, { method: 'POST', headers: { 'X-Requested-With': 'XMLHttpRequest' }, body: fd });
    if (r.status !== 200) throw new Error(`Artikelliste HTTP ${r.status}`);
    const total = +((/id="totalFilterRecords"[^>]*value="(\d+)"/.exec(r.text) || /value="(\d+)"[^>]*id="totalFilterRecords"/.exec(r.text) || [])[1] ?? NaN);
    if (Number.isNaN(total)) throw new Error('Antwort der Artikelliste nicht lesbar');
    return { total, html: r.text };
  }

  /** Zeilen der Liste mit benannten Spalten. */
  function parseRows(html) {
    const heads = [...html.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((m) => norm(m[1]).split(' ')[0]);
    const cols = heads.length >= 6 ? heads : COLS;
    return [...html.matchAll(/<tr[\s\S]*?<\/tr>/g)]
      .map((m) => {
        const cells = [...m[0].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[0]);
        if (!cells.length) return null;
        const col = (name) => {
          const i = cols.indexOf(name);
          return i >= 0 && cells[i] !== undefined ? cells[i] : '';
        };
        const attrs = (h) => [...h.matchAll(/(?:title|aria-label|data-tooltip[\w-]*)="([^"]*)"/g)].map((a) => decode(a[1])).join(' ');
        const hrefs = [...m[0].matchAll(/href="([^"]+)"/g)].map((h) => decode(h[1]));
        const plain = (h) => decode(String(h).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
        // Titel-Zelle: „<Titel> 04.10.2026 15:21 | Version 1“
        const titleCell = plain(col('titel'));
        const tm = /^(.*?)\s+(\d{2}\.\d{2}\.\d{4}\s+\d{2}:\d{2})\s*\|\s*Version\s+(\d+)\s*$/.exec(titleCell);
        // Autor-Zelle: „<Name> Volontärin“ – Rang steht am Ende
        const authorCell = plain(col('autor'));
        const am = /^(.*?)\s+(Chefredakteur\S*|Redakteur\S*|Volontär\S*|Praktikant\S*|Administrator\S*|Autor\S*|Schüler\S*)$/.exec(authorCell);
        const statusCell = plain(col('status'));
        return {
          reliable: cells.length === cols.length,
          title: tm ? tm[1] : titleCell,
          titleCell,
          version: tm ? +tm[3] : 0,
          submitted: (/(\d{2}\.\d{2}\.\d{4}\s+\d{2}:\d{2})/.exec(statusCell) || [])[1] || (tm ? tm[2] : ''),
          listRole: am ? am[2] : '',
          typ: norm(col('typ') + ' ' + attrs(col('typ'))),
          ressort: plain(col('ressort')),
          status: /ausstehend/i.test(statusCell) ? 'Ausstehend' : statusCell,
          author: am ? am[1] : authorCell,
          school: plain(col('schule')),
          profile: (hrefs.find((h) => /\/profil\//.test(h)) || ''),
          hrefs,
          uid: (/[?&](?:[^=&]*%5B)?(?:uid|article|news)(?:%5D)?=(\d+)/i.exec(hrefs.join(' ')) || /data-(?:uid|id)="(\d+)"/.exec(m[0]) || [])[1] || '',
          cells: cells.map((c) => plain(c)),
        };
      })
      .filter(Boolean);
  }

  /** Alle ausstehenden Artikel (Status „Ausstehend“), seitenweise bis max. 500. */
  async function listPending() {
    const rows = [];
    for (let offset = 0; offset < 500; offset += 100) {
      const { total, html } = await fetchList({ status: 'pending', offset, limit: 100 });
      rows.push(...parseRows(html));
      if (offset + 100 >= total) break;
    }
    return rows;
  }

  /** Zeile eines Artikels in der Artikelverwaltung (Suche nach Titel, ohne Typ-Filter). */
  async function findRow(title) {
    await login();
    const t = norm(title);
    if (!t) return null;
    const key = t.slice(0, 40);
    const res = await query(decode(title).slice(0, 50), '-1');
    const row = res.rows.find((r) => r.text.includes(key));
    if (!row) return null;
    // Ohne Spaltenköpfe nur vertrauen, wenn die 1. Spalte wirklich der Titel ist (dann ist die 2. der Typ).
    if (!res.typFromHead && !(row.cells[0] || '').includes(key.slice(0, 20))) return { ...row, typ: null };
    return row;
  }

  /**
   * Spezial-Typ eines Artikels: 'fee' (Honorar), 'prize' (Sachpreis), '' (keiner davon) oder null (nicht feststellbar).
   * Gelesen aus der Spalte „Typ“ der Artikelzeile – der Typ-Filter der Liste wird dafür nicht verwendet.
   */
  async function specialType(title) {
    const row = await findRow(title);
    if (!row || row.typ === null) return null;
    if (/honorar|\bfee\b/.test(row.typ)) return 'fee';
    if (/sachpreis|\bprize\b/.test(row.typ)) return 'prize';
    return '';
  }

  /**
   * Text claimen = Bearbeiten-Seite aufrufen (wie ein Klick auf „Bearbeiten“). Die Seite reserviert den Text dann
   * für eine Stunde für diesen Account. Liefert, was die Seite zurückmeldet, damit es geprüft und gemeldet werden kann.
   */
  async function claim(editHref) {
    await login();
    if (!/^\/artikel\/edit\//.test(new URL(editHref, BASE).pathname)) throw new Error('kein Bearbeiten-Link: ' + editHref);
    const r = await request(editHref);
    const finalPath = new URL(r.url || editHref, BASE).pathname;
    const plain = (h) => decode(String(h).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    const main = r.text.slice(Math.max(0, r.text.indexOf('id="contentSection"')));
    // Hinweise/Meldungen der Seite (z. B. „wird gerade von … bearbeitet“)
    const notices = [...main.matchAll(/<(div|p|span)[^>]*class="[^"]*(?:alert|notice|message|flash|warning|error|info|lock)[^"]*"[^>]*>([\s\S]*?)<\/\1>/gi)]
      .map((m) => plain(m[2]))
      .filter((t) => t && t.length < 400)
      // nur Hinweise zu Sperre/Reservierung behalten, keine Formular-Hilfetexte („Bitte nenne die Co-Autoren …“)
      .filter((t) => /sperr|reserv|bearbeit|blockiert|claim|minuten|frei/i.test(t) && !/co-autor|wähle aus|datei hoch/i.test(t));
    const text = plain(main).slice(0, 4000);
    const lockedByOther = /(gesperrt|blockiert|wird (?:gerade |bereits |derzeit )?von .{2,60}? bearbeitet|in bearbeitung (?:durch|von)|bereits (?:in bearbeitung|geclaimt|reserviert))/i.exec(
      notices.join(' ') + ' ' + text
    );
    const isLogin = /%5Baction%5D=login&/.test(r.text);
    const hasForm = /<form[\s\S]*?<\/form>/i.test(main);
    return {
      ok: r.status === 200 && /^\/artikel\/edit\//.test(finalPath) && !isLogin && hasForm && !lockedByOther,
      status: r.status,
      finalPath,
      title: plain((/<title>([\s\S]*?)<\/title>/.exec(r.text) || [])[1] || ''),
      notice: notices.join(' | ').slice(0, 300),
      lockedByOther: lockedByOther ? lockedByOther[0] : '',
      isLogin,
      hasForm,
      html: r.text, // für das Auslesen (Textkontrolle) – wird nicht geloggt
    };
  }

  /** Rohe Bearbeiten-Seite (nur /artikel/edit/…) – z. B. um ihren Aufbau zu erfassen. Ruft sie auf wie ein Klick. */
  async function editPage(editHref) {
    await login();
    if (!/^\/artikel\/edit\//.test(new URL(editHref, BASE).pathname)) throw new Error('kein Bearbeiten-Link: ' + editHref);
    return request(editHref);
  }

  async function logout() {
    if (!loggedIn) return;
    loggedIn = false;
    await request('/login?logintype=logout').catch(() => {});
    cookies.clear();
  }

  /** Sitzungs-Cookies für den Browser (Freigabe ausführen). Werden nie geloggt. */
  const cookieList = () => [...cookies].map(([name, value]) => ({ name, value, domain: new URL(BASE).hostname, path: '/', secure: true, httpOnly: true }));

  return { enabled: !!(user && password), login, specialType, findRow, listPending, fetchList, parseRows, claim, editPage, logout, cookieList };
}

/** Spezial-Typ aus dem Text der Typ-Spalte: 'fee', 'prize' oder ''. */
const typeOf = (typText) => (/honorar|\bfee\b/.test(typText) ? 'fee' : /sachpreis|\bprize\b/.test(typText) ? 'prize' : '');

module.exports = { createSession, TYPES, typeOf, LOGIN_FAILED };
