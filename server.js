// campus a college – Volontärs-Alarm
// Schaut regelmäßig in die öffentliche News-Sitemap, prüft neue Artikel und schickt Web-Push ans Handy.
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const webpush = require('web-push');
const scraper = require('./lib/scraper');
const ntfy = require('./lib/ntfy');

// ---------- Konfiguration (Umgebungsvariablen) ----------
const PORT = +(process.env.PORT || 3000);
const APP_PASSWORD = process.env.APP_PASSWORD || '';
const POLL_MINUTES = Math.max(3, +(process.env.POLL_MINUTES || 10));
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:redaktion@example.com';
const MAX_ARTICLES = 300;

if (!APP_PASSWORD || APP_PASSWORD.length < 6) {
  console.error('Bitte APP_PASSWORD setzen (mind. 6 Zeichen), z. B.  APP_PASSWORD=geheim123 npm start');
  process.exit(1);
}

// Standard-Sperrliste aus blocked-tags.txt (Kampagnen-Tags von Honorar- und Sachpreis-Aufgaben). In der App änderbar.
const DEFAULT_BLOCKED = scraper.loadBlockedFile(path.join(__dirname, 'blocked-tags.txt'));

// ---------- Zustand ----------
fs.mkdirSync(DATA_DIR, { recursive: true });
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const VAPID_FILE = path.join(DATA_DIR, 'vapid.json');

let state = {
  initialized: false,
  seenUrls: [],
  seenIds: [],
  failures: {},
  articles: [],
  blockedTags: DEFAULT_BLOCKED,
  subscriptions: [],
  lastPoll: null,
  lastError: null,
  sitemapCount: 0,
};
try {
  state = { ...state, ...JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) };
} catch {}
const seenUrls = new Set(state.seenUrls);
const seenIds = new Set(state.seenIds);

function save() {
  state.seenUrls = [...seenUrls];
  state.seenIds = [...seenIds];
  state.articles = state.articles.slice(0, MAX_ARTICLES);
  const tmp = STATE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, STATE_FILE);
}

// VAPID-Schlüssel: aus Umgebung oder einmalig erzeugt und gespeichert
let vapid;
if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
  vapid = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
} else {
  try {
    vapid = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
  } catch {
    vapid = webpush.generateVAPIDKeys();
    fs.writeFileSync(VAPID_FILE, JSON.stringify(vapid));
    console.log('Neue VAPID-Schlüssel erzeugt:', VAPID_FILE);
  }
}
webpush.setVapidDetails(VAPID_SUBJECT, vapid.publicKey, vapid.privateKey);

// ---------- Push ----------
async function pushAll(payload) {
  const body = JSON.stringify(payload);
  const dead = [];
  let sent = 0;
  await Promise.all(
    state.subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(sub, body, { TTL: 60 * 60 * 24, urgency: 'high' });
        sent++;
      } catch (e) {
        if (e.statusCode === 404 || e.statusCode === 410) dead.push(sub.endpoint);
        else console.error('Push-Fehler:', e.statusCode || '', e.body || e.message);
      }
    })
  );
  if (dead.length) {
    state.subscriptions = state.subscriptions.filter((s) => !dead.includes(s.endpoint));
    save();
  }
  return sent;
}

async function notifyArticle(a) {
  if (ntfy.enabled()) {
    await ntfy
      .send({ title: `Neu von ${a.author || 'Volontär*in'}`, message: a.title + (a.ressort ? `\n${a.ressort}` : ''), click: a.url, tags: ['newspaper'] })
      .catch((e) => console.error('ntfy-Fehler:', e.message));
  }
  return pushAll({
    title: `Neu von ${a.author || 'Volontär*in'}`,
    body: a.title + (a.ressort ? ` · ${a.ressort}` : ''),
    url: a.url,
    image: a.image || undefined,
    tag: 'cac-' + a.id,
  });
}

// ---------- Abfrage ----------
let polling = false;

async function poll({ reason = 'Zeitplan' } = {}) {
  if (polling) return { skipped: true };
  polling = true;
  const started = Date.now();
  let newCount = 0;
  let notified = 0;
  try {
    const urls = await scraper.fetchAllArticleUrls();
    state.sitemapCount = urls.size;

    if (!state.initialized) {
      // Erster Lauf: alles Bestehende als bekannt markieren (keine Benachrichtigungsflut),
      // aber die 20 zuletzt geänderten Artikel zur Ansicht laden.
      for (const u of urls.keys()) seenUrls.add(u);
      // Hinweis: Artikel, die in der Sitemap stehen, aber noch 404 liefern, gelten hier als bekannt.
      const recent = [...urls.entries()].sort((a, b) => (b[1] || '').localeCompare(a[1] || '')).slice(0, 20);
      for (const [u] of recent) {
        try {
          const a = await scraper.fetchArticle(u);
          if (a.newsId) seenIds.add(a.newsId);
          const ev = scraper.evaluate(a, state.blockedTags);
          state.articles.push({ ...a, ...ev, foundAt: new Date().toISOString(), initial: true });
        } catch (e) {
          console.warn('Startbestand:', u, e.message);
        }
      }
      state.initialized = true;
      console.log(`Erster Lauf: ${urls.size} bestehende Artikel als bekannt markiert.`);
    } else {
      const fresh = [...urls.keys()].filter((u) => !seenUrls.has(u));
      newCount = fresh.filter((u) => !state.failures[u]).length;
      if (fresh.length > 60) console.warn(`Ungewöhnlich viele neue URLs (${fresh.length}) – verarbeite trotzdem.`);
      for (const u of fresh) {
        try {
          const a = await scraper.fetchArticle(u);
          seenUrls.add(u);
          delete state.failures[u];
          if (a.newsId && seenIds.has(a.newsId)) continue; // gleicher Artikel, neue Adresse
          if (a.newsId) seenIds.add(a.newsId);
          const ev = scraper.evaluate(a, state.blockedTags);
          const entry = { ...a, ...ev, foundAt: new Date().toISOString() };
          state.articles.unshift(entry);
          if (ev.notify) {
            entry.pushed = await notifyArticle(entry);
            notified++;
          }
          console.log(`${ev.notify ? '🔔' : '  '} ${a.title} – ${a.author} (${a.role}) – ${ev.reason}`);
        } catch (e) {
          // 404 = steht schon in der Sitemap, ist aber (noch) nicht öffentlich -> bis zu 7 Tage weiter probieren.
          const f = (state.failures[u] = state.failures[u] || { first: Date.now(), count: 0 });
          f.count++;
          const is404 = /HTTP 404/.test(e.message);
          if (!is404) console.warn(`Fehler bei ${u} (Versuch ${f.count}):`, e.message);
          const giveUp = is404 ? Date.now() - f.first > 7 * 24 * 3600 * 1000 : f.count >= 5;
          if (giveUp) {
            seenUrls.add(u);
            delete state.failures[u];
          }
        }
        await new Promise((r) => setTimeout(r, 400)); // Seite nicht belasten
      }
    }
    state.lastError = null;
  } catch (e) {
    state.lastError = { at: new Date().toISOString(), message: e.message };
    console.error('Abfrage fehlgeschlagen:', e.message);
  } finally {
    state.lastPoll = { at: new Date().toISOString(), reason, ms: Date.now() - started, newCount, notified };
    save();
    polling = false;
  }
  return state.lastPoll;
}

// ---------- HTTP ----------
const PUBLIC = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function authed(req) {
  const given = Buffer.from(String(req.headers['x-app-password'] || ''));
  const want = Buffer.from(APP_PASSWORD);
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let d = '';
    req.on('data', (c) => {
      d += c;
      if (d.length > 100000) reject(new Error('zu groß'));
    });
    req.on('end', () => {
      try {
        resolve(d ? JSON.parse(d) : {});
      } catch (e) {
        reject(e);
      }
    });
  });
}

function reevaluate() {
  for (const a of state.articles) Object.assign(a, scraper.evaluate(a, state.blockedTags));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  if (p.startsWith('/api/')) {
    if (!authed(req)) return send(res, 401, { error: 'Falsches Passwort' });
    try {
      if (p === '/api/state' && req.method === 'GET') {
        return send(res, 200, {
          articles: state.articles.slice(0, 150),
          blockedTags: state.blockedTags,
          lastPoll: state.lastPoll,
          lastError: state.lastError,
          sitemapCount: state.sitemapCount,
          subscriptions: state.subscriptions.length,
          pollMinutes: POLL_MINUTES,
          vapidPublicKey: vapid.publicKey,
        });
      }
      if (req.method !== 'POST') return send(res, 405, { error: 'Methode nicht erlaubt' });
      const body = await readBody(req);

      if (p === '/api/subscribe') {
        const sub = body.subscription;
        if (!sub || !sub.endpoint || !sub.keys) return send(res, 400, { error: 'Ungültiges Abo' });
        state.subscriptions = state.subscriptions.filter((s) => s.endpoint !== sub.endpoint);
        state.subscriptions.push({ endpoint: sub.endpoint, keys: sub.keys, label: String(body.label || '').slice(0, 60), at: new Date().toISOString() });
        save();
        return send(res, 200, { ok: true, subscriptions: state.subscriptions.length });
      }
      if (p === '/api/unsubscribe') {
        state.subscriptions = state.subscriptions.filter((s) => s.endpoint !== body.endpoint);
        save();
        return send(res, 200, { ok: true });
      }
      if (p === '/api/blocked-tags') {
        if (!Array.isArray(body.tags)) return send(res, 400, { error: 'tags fehlt' });
        state.blockedTags = [...new Set(body.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean))].slice(0, 200);
        reevaluate();
        save();
        return send(res, 200, { ok: true, blockedTags: state.blockedTags });
      }
      if (p === '/api/test-push') {
        const sent = await pushAll({ title: 'Test von campus a college', body: 'Benachrichtigungen funktionieren 👍', url: scraper.BASE, tag: 'cac-test' });
        return send(res, 200, { ok: true, sent });
      }
      if (p === '/api/poll-now') {
        return send(res, 200, await poll({ reason: 'manuell' }));
      }
      return send(res, 404, { error: 'Unbekannt' });
    } catch (e) {
      return send(res, 500, { error: e.message });
    }
  }

  // Statische Dateien
  let file = p === '/' ? '/index.html' : p;
  const full = path.normalize(path.join(PUBLIC, file));
  if (!full.startsWith(PUBLIC)) return send(res, 403, { error: 'nein' });
  fs.readFile(full, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end('Nicht gefunden');
    }
    const ext = path.extname(full);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' || file === '/sw.js' ? 'no-cache' : 'public, max-age=3600',
    });
    res.end(data);
  });
});

server.listen(PORT, () => {
  console.log(`Volontärs-Alarm läuft auf Port ${PORT}, Abfrage alle ${POLL_MINUTES} Min.`);
  poll({ reason: 'Start' });
  setInterval(() => poll(), POLL_MINUTES * 60 * 1000);
});
