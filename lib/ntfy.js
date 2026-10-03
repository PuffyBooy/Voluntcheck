// Push über ntfy (https://ntfy.sh) – braucht keinen eigenen HTTPS-Server, nur die ntfy-App am Handy.
'use strict';

const NTFY_SERVER = (process.env.NTFY_SERVER || 'https://ntfy.sh').replace(/\/+$/, '');
const NTFY_TOPIC = process.env.NTFY_TOPIC || '';
const NTFY_TOKEN = process.env.NTFY_TOKEN || '';

const enabled = () => !!NTFY_TOPIC;

/** Nachricht schicken. JSON-Variante, damit Umlaute in Titel/Text funktionieren. */
async function send({ title, message, click, tags = [], priority = 4 }) {
  if (!NTFY_TOPIC) return false;
  const res = await fetch(NTFY_SERVER, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(NTFY_TOKEN ? { Authorization: 'Bearer ' + NTFY_TOKEN } : {}) },
    body: JSON.stringify({ topic: NTFY_TOPIC, title, message, click, tags, priority }),
  });
  if (!res.ok) throw new Error(`ntfy HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return true;
}

module.exports = { send, enabled };
