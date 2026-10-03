'use strict';
const $ = (s) => document.querySelector(s);
let PW = localStorage.getItem('cac-pw') || '';
let data = null;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), 2800);
}

async function api(path, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-app-password': PW, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) {
    showLogin('Passwort stimmt nicht.');
    throw new Error('401');
  }
  const j = await res.json();
  if (!res.ok) throw new Error(j.error || res.status);
  return j;
}

function showLogin(err = '') {
  $('#app').classList.add('hidden');
  $('#login').classList.remove('hidden');
  $('#loginErr').textContent = err;
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  PW = $('#pw').value;
  localStorage.setItem('cac-pw', PW);
  await start();
});

$('#logoutBtn').addEventListener('click', () => {
  localStorage.removeItem('cac-pw');
  PW = '';
  showLogin();
});

function ago(iso) {
  if (!iso) return 'noch nie';
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return 'gerade eben';
  if (m < 60) return `vor ${m} Min.`;
  const h = Math.round(m / 60);
  if (h < 24) return `vor ${h} Std.`;
  return new Date(iso).toLocaleDateString('de-AT');
}

function isBlocked(tag) {
  return (data?.blockedTags || []).some((p) => new RegExp('^' + p.replace(/[.+?^${}()|[\]\\/]/g, '\\$&').replace(/\*/g, '.*') + '$').test(tag));
}

function card(a) {
  const tags = (a.tags || [])
    .map((t) => `<button class="chip ${isBlocked(t) ? 'block' : ''}" data-tag="${esc(t)}" title="Tag ausschließen">#${esc(t)}</button>`)
    .join('');
  const meta = [a.ressort, a.date, a.initial ? 'Startbestand' : ago(a.foundAt)].filter(Boolean).map(esc).join(' · ');
  return `<div class="card art ${a.notify ? 'hit' : ''}">
    <a class="art" href="${esc(a.url)}" target="_blank" rel="noopener">
      <div class="meta">${meta}</div>
      <div class="t">${esc(a.title)}</div>
      <div class="by"><b>${esc(a.author)}</b> · ${esc(a.role)}${a.school ? ' · ' + esc(a.school) : ''}</div>
    </a>
    ${tags ? `<div class="chips">${tags}</div>` : ''}
    <div class="why">${a.notify ? '🔔 ' : ''}${esc(a.reason)}</div>
  </div>`;
}

function render() {
  const hits = data.articles.filter((a) => a.notify);
  $('#tab-hits').innerHTML = hits.length
    ? hits.map(card).join('')
    : `<div class="empty">Noch keine Treffer seit dem Start.<br>Neue Volontärs-Artikel erscheinen hier und als Benachrichtigung.</div>`;
  $('#tab-all').innerHTML = data.articles.length ? data.articles.map(card).join('') : `<div class="empty">Noch nichts gefunden.</div>`;
  $('#blocked').innerHTML = data.blockedTags.length
    ? data.blockedTags.map((t) => `<button class="chip block" data-remove="${esc(t)}">${esc(t)} ✕</button>`).join('')
    : `<span class="muted">Keine – jeder Volontärs-Artikel löst aus.</span>`;

  const err = data.lastError;
  $('#status').innerHTML = err
    ? `<span class="status-dot err"></span>Fehler ${ago(err.at)}: ${esc(err.message)}`
    : `<span class="status-dot"></span>Geprüft ${ago(data.lastPoll?.at)} · alle ${data.pollMinutes} Min. · ${data.sitemapCount || '–'} Artikel`;
}

async function refresh() {
  data = await api('/api/state');
  render();
  await updatePushState();
}

// Tabs
document.querySelectorAll('.tabs button').forEach((b) =>
  b.addEventListener('click', () => {
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
    ['hits', 'all', 'settings'].forEach((t) => $('#tab-' + t).classList.toggle('hidden', t !== b.dataset.tab));
  })
);

// Tags ausschließen / entfernen
document.addEventListener('click', async (e) => {
  const add = e.target.closest('[data-tag]');
  const rem = e.target.closest('[data-remove]');
  if (add) {
    const t = add.dataset.tag;
    if (isBlocked(t)) return toast(`#${t} ist schon ausgeschlossen`);
    if (!confirm(`Artikel mit #${t} künftig ignorieren (Honorar/Sachpreis)?`)) return;
    data = { ...data, ...(await api('/api/blocked-tags', { tags: [...data.blockedTags, t] })) };
    await refresh();
    toast(`#${t} ausgeschlossen`);
  } else if (rem) {
    const t = rem.dataset.remove;
    await api('/api/blocked-tags', { tags: data.blockedTags.filter((x) => x !== t) });
    await refresh();
    toast(`${t} entfernt`);
  }
});

$('#addTag').addEventListener('submit', async (e) => {
  e.preventDefault();
  const t = $('#newTag').value.trim().replace(/^#/, '').toLowerCase();
  if (!t) return;
  await api('/api/blocked-tags', { tags: [...data.blockedTags, t] });
  $('#newTag').value = '';
  await refresh();
});

$('#pollBtn').addEventListener('click', async () => {
  $('#pollBtn').disabled = true;
  try {
    const r = await api('/api/poll-now', {});
    await refresh();
    toast(r.skipped ? 'Läuft gerade schon' : `${r.newCount} neue Artikel, ${r.notified} Treffer`);
  } finally {
    $('#pollBtn').disabled = false;
  }
});

// ---------- Push ----------
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;

function b64ToUint8(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

async function currentSub() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

async function updatePushState() {
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  $('#iosHint').classList.toggle('hidden', !(isIOS && !standalone));
  if (!supported) {
    $('#pushState').textContent = isIOS && !standalone ? 'Erst zum Home-Bildschirm hinzufügen' : 'Dieser Browser kann keine Push-Nachrichten';
    $('#subBtn').disabled = true;
    $('#testBtn').disabled = true;
    return;
  }
  const sub = await currentSub();
  if (Notification.permission === 'denied') {
    $('#pushState').textContent = 'Blockiert – in den Einstellungen erlauben';
  } else {
    $('#pushState').textContent = sub ? `Aktiv auf diesem Gerät · ${data?.subscriptions ?? 0} Gerät(e) gesamt` : 'Auf diesem Gerät aus';
  }
  $('#subBtn').textContent = sub ? 'Ausschalten' : 'Aktivieren';
  $('#subBtn').disabled = false;
  $('#testBtn').disabled = !sub;
}

$('#subBtn').addEventListener('click', async () => {
  $('#subBtn').disabled = true;
  try {
    const existing = await currentSub();
    if (existing) {
      await api('/api/unsubscribe', { endpoint: existing.endpoint });
      await existing.unsubscribe();
      toast('Benachrichtigungen aus');
    } else {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') throw new Error('Keine Erlaubnis für Benachrichtigungen');
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToUint8(data.vapidPublicKey) });
      await api('/api/subscribe', { subscription: sub.toJSON(), label: navigator.platform || '' });
      toast('Benachrichtigungen aktiv 🔔');
    }
  } catch (e) {
    toast(e.message);
  }
  await refresh();
});

$('#testBtn').addEventListener('click', async () => {
  const r = await api('/api/test-push', {});
  toast(`Test an ${r.sent} Gerät(e) geschickt`);
});

// ---------- Start ----------
async function start() {
  if (!PW) return showLogin();
  try {
    await refresh();
    $('#login').classList.add('hidden');
    $('#app').classList.remove('hidden');
  } catch (e) {
    if (e.message !== '401') showLogin('Server nicht erreichbar: ' + e.message);
  }
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js');
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && PW && refresh().catch(() => {}));
setInterval(() => document.visibilityState === 'visible' && PW && refresh().catch(() => {}), 60000);
start();
