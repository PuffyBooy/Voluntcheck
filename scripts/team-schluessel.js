// Schlüssel und Token für die Team-Funktion erzeugen – einmal, am eigenen Rechner:   node scripts/team-schluessel.js
// Gibt ein neues RSA-Schlüsselpaar (3072 Bit, PEM) und ein zufälliges API-Token aus. Es wird nichts gespeichert oder
// verschickt. Der private Schlüssel gehört nur in das GitHub-Secret TEAM_PRIVATE_KEY, nirgends sonst hin.
'use strict';

const crypto = require('crypto');

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 3072,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const token = crypto.randomBytes(32).toString('base64url');

// Probe: genau so verschlüsselt das Geldfass, genau so entschlüsselt der Bot (RSA-OAEP, SHA-256)
const OAEP = { padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' };
const probe = crypto.privateDecrypt({ key: privateKey, ...OAEP }, crypto.publicEncrypt({ key: publicKey, ...OAEP }, Buffer.from('Probe ✓', 'utf8'))).toString('utf8');
if (probe !== 'Probe ✓') throw new Error('Probe der Verschlüsselung fehlgeschlagen');

const line = '─'.repeat(72);
console.log(`${line}
Team-Funktion einrichten (Volontärs-Bot + Geldfass)
${line}

1) GitHub → Repo Voluntcheck → Settings → Secrets and variables → Actions

   Reiter „Secrets“ → New repository secret
     Name: TEAM_PRIVATE_KEY   Wert: der private Schlüssel unten (alle Zeilen, mit BEGIN/END)
     Name: TEAM_API_TOKEN     Wert: das Token unten

   Reiter „Variables“ → New repository variable
     Name: TEAM_API_URL       Wert: Adresse des Geldfass, z. B. https://campus-a-larp.company

2) Geldfass: in die Datei .env eintragen (je eine Zeile) und das Geldfass neu starten

BOT_PUBLIC_KEY="${publicKey.trim().replace(/\n/g, '\\n')}"
BOT_API_TOKEN="${token}"

${line}
Privater Schlüssel (nur für TEAM_PRIVATE_KEY):

${privateKey.trim()}

${line}
API-Token (TEAM_API_TOKEN im Bot = BOT_API_TOKEN im Geldfass):

${token}

${line}
Gut zu wissen:
- Den privaten Schlüssel nirgends sonst speichern oder weitergeben – nach dem Eintragen dieses Fenster schließen.
- Das Geldfass bekommt nur den öffentlichen Schlüssel: es kann Zugangsdaten verschlüsseln, aber nicht lesen.
- Neues Schlüsselpaar = alle Mitglieder müssen ihre campus-Zugangsdaten im Geldfass neu speichern.
- Probe der Verschlüsselung: ok.
`);
