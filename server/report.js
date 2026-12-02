/* ============================================================
   WIESEL CAPITAL — Report-Anfragen (Landingpage /report)
   ============================================================
   Das Formular auf /report schickt Vorname, E-Mail und Telefon
   hierher:

     POST /api/report-anfrage

   Jede Anfrage wird in der eigenen Datenbank gespeichert und ist
   unter /admin/anfragen einsehbar. Ist HUBSPOT_REPORT_FORM_GUID
   gesetzt, geht sie zusätzlich an HubSpot — ein Fehler dort
   kostet keine Anfrage, sie bleibt in der Datenbank.

   Danach führt die Seite auf /report-danke, wo der Report
   geöffnet werden kann.
   ============================================================ */

import express from 'express';
import * as db from './db.js';
import { cleanLine } from './sanitize.js';
import { SITE_URL, HUBSPOT_PORTAL_ID, HUBSPOT_REPORT_FORM_GUID } from './config.js';

export const reportRouter = express.Router();

const DANKE = '/report-danke';

/* Wortlaut der Einwilligung, wie er unter dem Formular steht (report.html).
   Er wird mit jeder Anfrage gespeichert — als Nachweis, wozu eingewilligt
   wurde. Wird der Text auf der Seite geändert, hier mitändern. */
export const CONSENT_TEXT = 'Mit dem Absenden willigst du ein, dass Wiesel Capital dich per E-Mail und Telefon zum Report und zum Investoren-Mentoring kontaktiert. Die Einwilligung kannst du jederzeit widerrufen.';


/* ── Schutz vor Massen-Einsendungen ──
   Pro Adresse und insgesamt begrenzt; die Gesamtgrenze greift auch, wenn
   jemand seine Adresse ständig wechselt. */

const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_IP = 6;
const MAX_TOTAL = 240;
const perIp = new Map();
let total = [];

const recent = list => list.filter(t => t > Date.now() - WINDOW_MS);

function tooMany(ip) {
  total = recent(total);
  const mine = recent(perIp.get(ip) || []);
  if (mine.length) perIp.set(ip, mine); else perIp.delete(ip);
  return mine.length >= MAX_PER_IP || total.length >= MAX_TOTAL;
}

function note(ip) {
  total.push(Date.now());
  perIp.set(ip, [...(perIp.get(ip) || []), Date.now()]);
}


/* ── Eingaben prüfen ── */

function readLead(body) {
  const firstName = cleanLine(body.vorname, 60);
  const email = cleanLine(body.email, 160).toLowerCase();
  const phone = cleanLine(body.telefon, 40);

  if (firstName.length < 2) return { error: 'Bitte gib deinen Vornamen ein.', field: 'vorname' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { error: 'Bitte gib eine gültige E-Mail-Adresse ein.', field: 'email' };
  const digits = phone.replace(/\D/g, '');
  if (!/^[+0-9 ()/.-]+$/.test(phone) || digits.length < 6 || digits.length > 16) {
    return { error: 'Bitte gib eine gültige Telefonnummer ein.', field: 'telefon' };
  }
  return {
    lead: {
      firstName,
      email,
      phone,
      // Woher der Besucher kam (z. B. "google / cpc / unternehmer-report") — vom Formular aus der Adresse gelesen.
      source: cleanLine(body.quelle, 200),
      consentText: CONSENT_TEXT,
    },
  };
}

/* Zwei Hinweise auf ein Skript statt eines Menschen:

   - Ein Link im Vornamen. Das tippt niemand — solche Einsendungen werden
     wortlos verworfen.
   - Das unsichtbare Feld "nachricht" ist ausgefüllt. Das ist fast immer ein
     Skript, aber nicht sicher (Ausfüllhilfen im Browser). Damit nie eine echte
     Anfrage verloren geht, wird sie trotzdem gespeichert — gekennzeichnet mit
     "Spam-Verdacht" und ohne Weitergabe an HubSpot. */
const isLinkSpam = body => /https?:|www\./i.test(String(body.vorname ?? ''));
const hiddenFieldFilled = body => Boolean(cleanLine(body.nachricht, 200));


/* ── HubSpot (optional) ── */

function cookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

async function sendToHubspot(lead, hutk) {
  const field = (name, value) => ({ objectTypeId: '0-1', name, value });
  const response = await fetch(
    `https://api.hsforms.com/submissions/v3/integration/submit/${HUBSPOT_PORTAL_ID}/${HUBSPOT_REPORT_FORM_GUID}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: [field('firstname', lead.firstName), field('email', lead.email), field('phone', lead.phone)],
        context: {
          pageUri: `${SITE_URL}/report`,
          pageName: 'Report für Unternehmer',
          // Verknüpft die Anfrage mit dem bisherigen Besuchsverlauf — nur vorhanden, wenn dem Tracking zugestimmt wurde.
          ...(/^[a-f0-9]{32}$/.test(hutk) ? { hutk } : {}),
        },
      }),
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
}


/* ── Route ── */

const parsers = [express.json({ limit: '10kb' }), express.urlencoded({ extended: false, limit: '10kb' })];

reportRouter.post('/api/report-anfrage', parsers, async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  // Das Formular funktioniert auch ohne JavaScript: dann kommt es als normales Formular an und wird weitergeleitet.
  const wantsJson = req.is('application/json');
  const ok = () => (wantsJson ? res.json({ ok: true, weiter: DANKE }) : res.redirect(303, DANKE));
  const fail = (status, error, field) => (wantsJson
    ? res.status(status).json({ error, ...(field ? { feld: field } : {}) })
    : res.redirect(303, '/report#anfrage'));

  if (isLinkSpam(body)) return ok();

  const { lead, error, field } = readLead(body);
  if (error) return fail(422, error, field);
  const suspicious = hiddenFieldFilled(body);
  if (suspicious) lead.source = ['Spam-Verdacht', lead.source].filter(Boolean).join(' · ').slice(0, 200);

  if (tooMany(req.ip)) return fail(429, 'Das waren zu viele Anfragen in kurzer Zeit. Bitte versuche es später noch einmal.');
  if (!db.dbReady()) {
    console.error('[report] Anfrage nicht gespeichert — Datenbank nicht erreichbar.');
    return fail(503, 'Das hat gerade nicht funktioniert. Bitte versuche es in ein paar Minuten noch einmal oder schreib uns an info@wiesel-capital.com.');
  }

  note(req.ip);
  const id = await db.createLead(lead);
  ok();

  // Erst nach der Antwort: Der Besucher wartet nicht auf HubSpot.
  if (HUBSPOT_REPORT_FORM_GUID && !suspicious) {
    sendToHubspot(lead, cookie(req, 'hubspotutk'))
      .then(() => db.markLeadSent(id))
      .catch(err => console.error(`[report] Anfrage ${id} nicht an HubSpot übermittelt:`, err.message));
  }
});
