// Push über ntfy (https://ntfy.sh) – braucht keinen eigenen HTTPS-Server, nur die ntfy-App am Handy.
'use strict';

const NTFY_SERVER = (process.env.NTFY_SERVER || 'https://ntfy.sh').replace(/\/+$/, '');
// Themenname bereinigen: Leerzeichen weg, und falls die ganze Adresse eingetragen wurde, nur den letzten Teil nehmen.
const NTFY_TOPIC = String(process.env.NTFY_TOPIC || '').trim().replace(/^https?:\/\/[^/]+\//, '').replace(/\/+$/, '');
const NTFY_TOKEN = process.env.NTFY_TOKEN || '';

const enabled = () => !!NTFY_TOPIC;

/** Prüft den Themennamen, ohne ihn preiszugeben. */
function checkTopic() {
  if (!NTFY_TOPIC) return 'NTFY_TOPIC fehlt';
  if (!/^[-_A-Za-z0-9]{1,64}$/.test(NTFY_TOPIC)) return 'NTFY_TOPIC enthält ungültige Zeichen (erlaubt: Buchstaben, Ziffern, - und _)';
  return '';
}

/** Nachricht schicken. JSON-Variante, damit Umlaute in Titel/Text funktionieren. */
const ICON = 'https://www.campus-a-college.at/favicon/campus-a-college/apple-touch-icon.png';

async function send({ title, message, click, tags = [], priority = 4, attach, actions }) {
  if (!NTFY_TOPIC) return false;
  const res = await fetch(NTFY_SERVER, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(NTFY_TOKEN ? { Authorization: 'Bearer ' + NTFY_TOKEN } : {}) },
    body: JSON.stringify({ topic: NTFY_TOPIC, title, message, click, tags, priority, icon: ICON, attach, actions }),
  });
  if (res.status === 429)
    throw new Error('ntfy: Tageslimit erreicht (ntfy.sh zählt ohne Konto pro IP, GitHub-Rechner teilen sich IPs) – kostenloses ntfy-Konto anlegen und NTFY_TOKEN setzen');
  if (!res.ok) throw new Error(`ntfy HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return true;
}

module.exports = { send, enabled, checkTopic, topicLength: () => NTFY_TOPIC.length };
