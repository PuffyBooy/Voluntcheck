// Push über ntfy (https://ntfy.sh) – braucht keinen eigenen HTTPS-Server, nur die ntfy-App am Handy.
'use strict';

const NTFY_SERVER = (process.env.NTFY_SERVER || 'https://ntfy.sh').replace(/\/+$/, '');
// Themenname bereinigen: Leerzeichen weg, und falls die ganze Adresse eingetragen wurde, nur den letzten Teil nehmen.
const cleanTopic = (t) => String(t || '').trim().replace(/^https?:\/\/[^/]+\//, '').replace(/\/+$/, '');
const NTFY_TOPIC = cleanTopic(process.env.NTFY_TOPIC);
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

// topic (optional): anderes Thema statt NTFY_TOPIC, z. B. das eines Team-Mitglieds – gleicher Server, gleicher Token.
async function send({ title, message, click, tags = [], priority = 4, attach, actions, topic }) {
  const to = topic ? cleanTopic(topic) : NTFY_TOPIC;
  if (!to) return false;
  const res = await fetch(NTFY_SERVER, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(NTFY_TOKEN ? { Authorization: 'Bearer ' + NTFY_TOKEN } : {}) },
    body: JSON.stringify({ topic: to, title, message, click, tags, priority, icon: ICON, attach, actions }),
  });
  if (res.status === 429)
    throw new Error('ntfy: Tageslimit erreicht (ntfy.sh zählt ohne Konto pro IP, GitHub-Rechner teilen sich IPs) – kostenloses ntfy-Konto anlegen und NTFY_TOKEN setzen');
  if (!res.ok) throw new Error(`ntfy HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return true;
}

/** Ist das dein Thema (NTFY_TOPIC), gleich bereinigt? Dann bekäme ein Team-Mitglied damit deine Nachrichten und du seine. */
const isOwnTopic = (t) => !!NTFY_TOPIC && cleanTopic(t) === NTFY_TOPIC;

module.exports = { send, enabled, checkTopic, isOwnTopic, topicLength: () => NTFY_TOPIC.length };
