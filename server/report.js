/* ============================================================
   WIESEL CAPITAL — Report-Landingpages und Report-Anfragen
   ============================================================
   Der Weg eines Interessenten:

     1. /report-1 … /report-6 (oder /report)
        Landingpage mit Formular. Jede Nummer zeigt eine andere
        Titelseite (server/report-variants.js).
     2. POST /api/report-anfrage
        Die Anfrage wird gespeichert, eine E-Mail mit Bestätigungs-
        link geht raus → /report-bestaetigen ("Schau in dein Postfach").
     3. /report-freischalten?t=<schlüssel>
        Der Link aus der E-Mail: bestätigt die Adresse (Double-Opt-in),
        übergibt die Anfrage an HubSpot → /report-danke.
     4. /report-danke und /report-pdf
        Danke-Seite und der Report selbst. Beides gibt es nur mit dem
        persönlichen Schlüssel aus der E-Mail — die PDF-Datei liegt
        nicht im öffentlichen Bereich.

   Ohne eingerichteten E-Mail-Versand (BREVO_API_KEY, MAIL_FROM)
   entfallen die Schritte 2 und 3: Dann führt das Formular direkt
   auf die Danke-Seite, und die Anfrage ist als "ohne Bestätigung"
   gekennzeichnet.

   Daneben:
     POST /api/report-besuch   zählt die Besucher je Seite
     POST /api/report-erneut   schickt die E-Mail noch einmal

   Alle Anfragen stehen unter /admin/anfragen.
   ============================================================ */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import * as db from './db.js';
import * as auth from './auth.js';
import { cleanLine } from './sanitize.js';
import { esc } from './util.js';
import {
  ROOT, SITE_URL, ADMIN_PASSWORD, DATABASE_URL,
  HUBSPOT_PORTAL_ID, HUBSPOT_REPORT_FORM_GUID, HUBSPOT_SUBSCRIPTION_TYPE_ID,
} from './config.js';
import { VARIANTS, variantOf } from './report-variants.js';
import { mailConfigured, sendMail } from './mail.js';
import { confirmMail, reportMail } from './views/report-mail.js';

export const reportRouter = express.Router();

/* Wortlaut der Einwilligung, wie er neben dem Kästchen im Formular steht
   (report.html). Er wird mit jeder Anfrage gespeichert — als Nachweis, wozu
   eingewilligt wurde. Wird der Text auf der Seite geändert, hier mitändern. */
export const CONSENT_TEXT = 'Ja, ich möchte den Report erhalten. Ich willige ein, dass die Wiesel Capital GmbH mich per E-Mail und Telefon kontaktiert – zum Report und zu ihren Angeboten rund um Finanzbildung und Investoren-Mentoring. Meine Einwilligung kann ich jederzeit widerrufen, zum Beispiel per E-Mail an info@wiesel-capital.com.';

/* Derselbe Inhalt in der Anrede der Bestätigungs-E-Mail. */
const CONSENT_REMINDER = 'Mit der Bestätigung willigst du ein, dass die Wiesel Capital GmbH dich per E-Mail und Telefon kontaktiert – zum Report und zu ihren Angeboten rund um Finanzbildung und Investoren-Mentoring. Deine Einwilligung kannst du jederzeit widerrufen, zum Beispiel per E-Mail an info@wiesel-capital.com.';

/* Nie bestätigte Anfragen: Nach so vielen Tagen werden Name, E-Mail und
   Telefon entfernt. */
const UNCONFIRMED_DAYS = 30;

/* Höchstens so viele E-Mails je Anfrage, mit Mindestabstand — damit niemand
   über das Formular ein fremdes Postfach füllen kann. */
const MAX_MAILS = 5;
const MAIL_GAP_MS = 30 * 1000;


/* ── Schutz vor Massen-Einsendungen ──
   Pro Adresse und insgesamt begrenzt; die Gesamtgrenze greift auch, wenn
   jemand seine Adresse ständig wechselt. */

const HOUR = 60 * 60 * 1000;

function limiter({ perIp, total }) {
  const byIp = new Map();
  let all = [];
  const recent = list => list.filter(t => t > Date.now() - HOUR);
  setInterval(() => {
    all = recent(all);
    for (const [ip, list] of byIp) {
      const kept = recent(list);
      if (kept.length) byIp.set(ip, kept); else byIp.delete(ip);
    }
  }, 10 * 60 * 1000).unref();
  return {
    blocked(ip) {
      all = recent(all);
      return recent(byIp.get(ip) || []).length >= perIp || all.length >= total;
    },
    note(ip) {
      all.push(Date.now());
      byIp.set(ip, [...recent(byIp.get(ip) || []), Date.now()]);
    },
  };
}

const requestLimit = limiter({ perIp: 10, total: 300 });
const resendLimit = limiter({ perIp: 8, total: 300 });
const visitLimit = limiter({ perIp: 80, total: 30000 });


/* ── Eingaben prüfen ── */

const given = value => [true, 'true', 'on', 'ja', '1', 1].includes(value);

function readLead(body) {
  const firstName = cleanLine(body.vorname, 60);
  const lastName = cleanLine(body.nachname, 60);
  const email = cleanLine(body.email, 160).toLowerCase();
  const phone = cleanLine(body.telefon, 40);

  if (firstName.length < 2) return { error: 'Bitte gib deinen Vornamen ein.', field: 'vorname' };
  if (lastName.length < 2) return { error: 'Bitte gib deinen Nachnamen ein.', field: 'nachname' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { error: 'Bitte gib eine gültige E-Mail-Adresse ein.', field: 'email' };
  const digits = phone.replace(/\D/g, '');
  if (!/^[+0-9 ()/.-]+$/.test(phone) || digits.length < 6 || digits.length > 16) {
    return { error: 'Bitte gib eine gültige Telefonnummer ein.', field: 'telefon' };
  }
  if (!given(body.einwilligung)) {
    return { error: 'Bitte setz den Haken – ohne deine Einwilligung dürfen wir dir den Report nicht schicken.', field: 'einwilligung' };
  }
  return {
    input: {
      firstName,
      lastName,
      email,
      phone,
      // Woher der Besucher kam (z. B. "facebook / paid / cover-test") — vom Formular aus der Adresse gelesen.
      source: cleanLine(body.quelle, 200),
      consentText: CONSENT_TEXT,
    },
  };
}

/* Zwei Hinweise auf ein Skript statt eines Menschen:

   - Ein Link im Namen. Das tippt niemand — solche Einsendungen werden
     wortlos verworfen.
   - Das unsichtbare Feld "nachricht" ist ausgefüllt. Das ist fast immer ein
     Skript, aber nicht sicher (Ausfüllhilfen im Browser). Damit nie eine echte
     Anfrage verloren geht, wird sie trotzdem gespeichert — als "Spam-Verdacht"
     gekennzeichnet, ohne E-Mail und ohne Weitergabe an HubSpot. */
const isLinkSpam = body => /https?:|www\./i.test(`${body.vorname ?? ''} ${body.nachname ?? ''}`);
const hiddenFieldFilled = body => Boolean(cleanLine(body.nachricht, 200));


/* ── Persönlicher Schlüssel ──
   Jede Anfrage bekommt einen zufälligen Schlüssel. Er steckt im Link der
   E-Mail und öffnet Danke-Seite und Report. Zusätzlich merkt ihn sich der
   Browser in einem Cookie, damit die Danke-Seite ohne den Schlüssel in der
   Adresszeile auskommt (und er nicht bei Statistik-Diensten landet). */

const REPORT_COOKIE = 'wc_report';
const newToken = () => crypto.randomBytes(24).toString('base64url');

function cookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

function rememberToken(req, res, token) {
  const attrs = [`${REPORT_COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${90 * 24 * 60 * 60}`];
  if (req.secure) attrs.push('Secure');
  res.append('Set-Cookie', attrs.join('; '));
}

async function leadFromToken(value) {
  const token = String(value ?? '');
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token) || !db.dbReady()) return null;
  return db.findLeadByToken(token);
}

const tokenOf = req => (typeof req.query.t === 'string' && req.query.t) || cookie(req, REPORT_COOKIE);


/* ── E-Mails ── */

const mayMail = lead => lead.mail_count < MAX_MAILS
  && (!lead.mail_sent_at || Date.now() - new Date(lead.mail_sent_at).getTime() > MAIL_GAP_MS);

/** Offene Anfrage: Bitte um Bestätigung. Bestätigte Anfrage: der Link zum Report. */
async function sendLeadMail(lead) {
  const mail = lead.status === 'bestaetigt'
    ? reportMail({ firstName: lead.first_name, link: `${SITE_URL}/report-danke?t=${lead.token}` })
    : confirmMail({ firstName: lead.first_name, link: `${SITE_URL}/report-freischalten?t=${lead.token}`, consent: CONSENT_REMINDER });
  await sendMail({
    to: lead.email,
    toName: `${lead.first_name} ${lead.last_name}`.trim(),
    tag: lead.status === 'bestaetigt' ? 'report-link' : 'report-bestaetigung',
    ...mail,
  });
  await db.noteMailSent(lead.id);
}

/** Für den Test aus dem Admin-Bereich: die Bestätigungs-E-Mail als Muster. */
export async function sendSampleMail(to) {
  const mail = confirmMail({ firstName: 'Max', link: `${SITE_URL}/report`, consent: CONSENT_REMINDER });
  await sendMail({ to, tag: 'report-test', ...mail, subject: `[Test] ${mail.subject}` });
}


/* ── HubSpot (optional) ──
   Übergeben wird über ein HubSpot-Formular: Vorname, Nachname, E-Mail,
   Telefon. Dazu — wenn das Formular diese Felder kennt — die Titelseite
   (report_cover) und die Herkunft (report_quelle). Lehnt HubSpot die
   Zusatzfelder ab, geht die Anfrage ohne sie rüber; die Titelseite steht
   dann trotzdem im Seitennamen der Einsendung. */

async function sendToHubspot(lead, hutk) {
  const variant = variantOf(lead.variant);
  const field = (name, value) => ({ objectTypeId: '0-1', name, value });
  const core = [
    field('firstname', lead.first_name),
    field('lastname', lead.last_name),
    field('email', lead.email),
    field('phone', lead.phone),
  ];
  const extra = [
    field('report_cover', variant.key ? variant.label : ''),
    field('report_quelle', lead.source),
  ].filter(f => f.value);
  const legal = HUBSPOT_SUBSCRIPTION_TYPE_ID ? {
    legalConsentOptions: {
      consent: {
        consentToProcess: true,
        text: 'Ich bin damit einverstanden, dass die Wiesel Capital GmbH meine Angaben speichert und verarbeitet.',
        communications: [{ value: true, subscriptionTypeId: HUBSPOT_SUBSCRIPTION_TYPE_ID, text: lead.consent_text }],
      },
    },
  } : {};
  const context = {
    pageUri: `${SITE_URL}${variant.path}`,
    pageName: variant.key ? `Report für Unternehmer – ${variant.label}` : 'Report für Unternehmer',
    // Verknüpft die Anfrage mit dem bisherigen Besuchsverlauf — nur vorhanden, wenn dem Tracking zugestimmt wurde.
    ...(/^[a-f0-9]{32}$/.test(hutk) ? { hutk } : {}),
  };

  // Vom vollständigen zum schlichtesten Versuch; gleiche Versuche nur einmal.
  const attempts = [
    { fields: [...core, ...extra], ...legal },
    { fields: core, ...legal },
    { fields: core },
  ].map(a => JSON.stringify({ ...a, context })).filter((a, i, all) => all.indexOf(a) === i);

  let problem = '';
  for (const [i, body] of attempts.entries()) {
    const response = await fetch(
      `https://api.hsforms.com/submissions/v3/integration/submit/${HUBSPOT_PORTAL_ID}/${HUBSPOT_REPORT_FORM_GUID}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(8000) },
    );
    if (response.ok) {
      if (i > 0) console.warn(`[report] Anfrage ${lead.id}: HubSpot hat nicht alle Angaben angenommen (${problem}) — ohne sie übermittelt.`);
      return;
    }
    problem = `HTTP ${response.status} ${(await response.text().catch(() => '')).slice(0, 300)}`.trim();
    if (response.status !== 400) break;
  }
  throw new Error(problem);
}

/** Läuft nach der Antwort an den Besucher: Er wartet nicht auf HubSpot, und ein
    Fehler dort kostet keine Anfrage — sie bleibt in der Datenbank. */
function passToHubspot(lead, req) {
  if (!HUBSPOT_REPORT_FORM_GUID || lead.suspicious) return;
  sendToHubspot(lead, cookie(req, 'hubspotutk'))
    .then(() => db.markLeadSent(lead.id))
    .catch(err => console.error(`[report] Anfrage ${lead.id} nicht an HubSpot übermittelt:`, err.message));
}


/* ── Seiten ── */

const templates = new Map();

/** Liest eine HTML-Datei aus dem Hauptordner; neu nur, wenn sie sich geändert hat. */
function template(file) {
  const full = path.join(ROOT, file);
  const mtime = fs.statSync(full).mtimeMs;
  const hit = templates.get(file);
  if (hit && hit.mtime === mtime) return hit.html;
  const html = fs.readFileSync(full, 'utf8');
  templates.set(file, { mtime, html });
  return html;
}

/* In report.html stehen zwei Fassungen einzelner Sätze: zwischen <!--doi--> und
   <!--/doi--> für den Ablauf mit Bestätigungs-E-Mail, zwischen <!--direkt--> und
   <!--/direkt--> für den Ablauf ohne. Hier bleibt die passende stehen. */
function forMode(html) {
  const [keep, drop] = mailConfigured() ? ['doi', 'direkt'] : ['direkt', 'doi'];
  return html
    .replace(new RegExp(`<!--${drop}-->[\\s\\S]*?<!--/${drop}-->`, 'g'), '')
    .replace(new RegExp(`<!--/?${keep}-->`, 'g'), '');
}

const DEFAULT_COVER = VARIANTS.get('').cover;
const DEFAULT_URL = '"https://wiesel-capital.com/report"';

function landingPage(variant) {
  let html = forMode(template('report.html'));
  if (variant.key) {
    html = html
      .replaceAll(DEFAULT_URL, `"https://wiesel-capital.com${variant.path}"`)
      .replaceAll(DEFAULT_COVER, variant.cover)
      .replace('name="variante" value=""', `name="variante" value="${variant.key}"`);
  }
  return html;
}

function thanksPage(lead) {
  return template('report-danke.html')
    .replace('<span data-report-greeting>Danke!</span>', `<span data-report-greeting>Danke, ${esc(lead.first_name)}!</span>`)
    .replaceAll('href="report-pdf"', `href="report-pdf?t=${lead.token}"`)
    .replaceAll(DEFAULT_COVER, variantOf(lead.variant).cover);
}

/* Beim Start prüfen, ob die Stellen, die oben ersetzt werden, in den Dateien
   noch so stehen — sonst zeigten alle sechs Seiten unbemerkt dasselbe. */
for (const [file, marks] of [
  ['report.html', [DEFAULT_URL, DEFAULT_COVER, 'name="variante" value=""', '<!--doi-->', '<!--direkt-->']],
  ['report-danke.html', ['<span data-report-greeting>Danke!</span>', 'href="report-pdf"', DEFAULT_COVER]],
]) {
  const html = template(file);
  for (const mark of marks) {
    if (!html.includes(mark)) console.error(`[report] In ${file} fehlt die Stelle ${mark} — die Seite wird nicht richtig angepasst.`);
  }
}

const sendPage = (res, html) => res.set('Cache-Control', 'no-store').type('html').send(html);
const queryOf = req => (req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '');

/* Die Vorlagen selbst sind keine Seiten. */
reportRouter.get(['/report.html', '/report-danke.html'], (req, res) => {
  res.redirect(301, req.path.replace(/\.html$/, '') + queryOf(req));
});

reportRouter.get('/report', (req, res) => {
  if (req.path !== '/report') return res.redirect(301, `/report${queryOf(req)}`);
  sendPage(res, landingPage(VARIANTS.get('')));
});


/* ── 3. Bestätigung (Link aus der E-Mail) ── */

reportRouter.get('/report-freischalten', async (req, res) => {
  res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
  const lead = await leadFromToken(req.query.t);
  if (!lead) return res.redirect(303, '/report?hinweis=link');

  // Nur ein echter Seitenaufruf bestätigt — keine bloße Abfrage der Kopfzeilen.
  const fresh = lead.status === 'offen' && req.method === 'GET' ? await db.confirmLead(lead.id, req.ip) : null;
  rememberToken(req, res, lead.token);
  res.redirect(303, `/report-danke?t=${lead.token}${fresh ? '&neu=1' : ''}`);

  if (fresh) {
    passToHubspot(fresh, req);
    // Der Link zum Report zum Wiederfinden — erst jetzt, an die bestätigte Adresse.
    if (mailConfigured()) sendLeadMail(fresh).catch(err => console.error(`[report] Report-E-Mail für Anfrage ${fresh.id} nicht verschickt:`, err.message));
  }
});


/* ── 4. Danke-Seite und Report ── */

reportRouter.get('/report-danke', async (req, res) => {
  res.set('X-Robots-Tag', 'noindex, nofollow');
  const lead = await leadFromToken(tokenOf(req));
  if (!lead) return res.redirect(303, '/report');
  if (lead.status === 'offen') return res.redirect(303, `/report-freischalten?t=${lead.token}`);
  rememberToken(req, res, lead.token);
  sendPage(res, thanksPage(lead));
});

reportRouter.get('/report-pdf', async (req, res, next) => {
  const lead = await leadFromToken(tokenOf(req));
  if (!lead || lead.status === 'offen') return res.redirect(303, '/report');
  res.sendFile(path.join(ROOT, variantOf(lead.variant).pdf), {
    cacheControl: false,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'inline; filename="Wiesel-Capital-Report-fuer-Unternehmer.pdf"',
      'Cache-Control': 'private, max-age=3600',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  }, err => {
    if (err && !res.headersSent) next(err);
  });
  // PDF-Anzeigen holen die Datei oft in Stücken; gezählt wird nur der Anfang.
  const range = req.headers.range;
  if (!range || /^bytes=0-/.test(range)) db.noteReportOpened(lead.id).catch(() => {});
});


/* ── Die sechs Testseiten ──
   Steht nach den festen Adressen oben, damit /report-danke und Co. nicht als
   Testseite gelesen werden. Alles andere (z. B. /report-bestaetigen) geht
   weiter an den Datei-Server. */

reportRouter.get('/report-:key', (req, res, next) => {
  const variant = VARIANTS.get(req.params.key);
  if (!variant || !variant.key) return next();
  if (req.path !== variant.path) return res.redirect(301, variant.path + queryOf(req));
  res.set('X-Robots-Tag', 'noindex, follow');
  sendPage(res, landingPage(variant));
});


/* ── 2. Anfrage ── */

const forms = [express.json({ limit: '10kb' }), express.urlencoded({ extended: false, limit: '10kb' })];

reportRouter.post('/api/report-anfrage', forms, async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const variant = variantOf(body.variante);
  const inbox = `/report-bestaetigen${variant.key ? `?c=${variant.key}` : ''}`;

  // Das Formular funktioniert auch ohne JavaScript: Dann kommt es als normales Formular an und wird weitergeleitet.
  const wantsJson = req.is('application/json');
  const go = target => (wantsJson ? res.json({ ok: true, weiter: target }) : res.redirect(303, target));
  const fail = (status, error, field) => (wantsJson
    ? res.status(status).json({ error, ...(field ? { feld: field } : {}) })
    : res.redirect(303, `${variant.path}#anfrage`));

  if (isLinkSpam(body)) return go(inbox);

  const { input, error, field } = readLead(body);
  if (error) return fail(422, error, field);

  if (requestLimit.blocked(req.ip)) return fail(429, 'Das waren zu viele Anfragen in kurzer Zeit. Bitte versuche es später noch einmal.');
  if (!db.dbReady()) {
    console.error('[report] Anfrage nicht gespeichert — Datenbank nicht erreichbar.');
    return fail(503, 'Das hat gerade nicht funktioniert. Bitte versuche es in ein paar Minuten noch einmal oder schreib uns an info@wiesel-capital.com.');
  }
  requestLimit.note(req.ip);

  const doi = mailConfigured();
  const suspicious = hiddenFieldFilled(body);
  const known = await db.findLeadByEmail(input.email);
  let lead;
  if (!known) {
    lead = await db.createLead({
      ...input,
      variant: variant.key,
      status: doi ? 'offen' : 'direkt',
      token: newToken(),
      suspicious,
      ip: req.ip,
    });
  } else if (suspicious) {
    lead = known;   // nichts überschreiben, was ein Mensch eingetragen hat
  } else {
    // Dieselbe Adresse noch einmal: Angaben auffrischen. Die Titelseite der ersten Anfrage bleibt, bestätigt bleibt bestätigt.
    lead = await db.refreshLead(known.id, {
      ...input,
      status: known.status === 'bestaetigt' ? 'bestaetigt' : (doi ? 'offen' : 'direkt'),
      token: newToken(),
      ip: req.ip,
    });
  }

  if (!doi) {
    rememberToken(req, res, lead.token);
    go(`/report-danke?t=${lead.token}`);
    if (!suspicious) passToHubspot(lead, req);
    return;
  }

  if (!suspicious && mayMail(lead)) {
    try {
      await sendLeadMail(lead);
    } catch (err) {
      console.error(`[report] E-Mail für Anfrage ${lead.id} nicht verschickt:`, err.message);
      return fail(503, 'Die E-Mail an dich konnte gerade nicht verschickt werden. Bitte versuche es in ein paar Minuten noch einmal.');
    }
  }
  go(inbox);
  // Wer schon bestätigt hat und sich erneut einträgt (z. B. mit neuer Nummer), wird in HubSpot aufgefrischt.
  if (!suspicious && lead.status === 'bestaetigt') passToHubspot(lead, req);
});


/* ── E-Mail noch einmal schicken (Knopf auf /report-bestaetigen) ──
   Antwortet immer gleich — so lässt sich nicht herausfinden, ob eine Adresse
   schon eingetragen ist. */

reportRouter.post('/api/report-erneut', express.json({ limit: '2kb' }), async (req, res) => {
  if (resendLimit.blocked(req.ip)) {
    return res.status(429).json({ error: 'Das waren zu viele Versuche in kurzer Zeit. Bitte versuche es später noch einmal.' });
  }
  resendLimit.note(req.ip);
  res.json({ ok: true });

  const email = cleanLine(req.body?.email, 160).toLowerCase();
  if (!email || !mailConfigured() || !db.dbReady()) return;
  try {
    const lead = await db.findLeadByEmail(email);
    if (lead && ['offen', 'bestaetigt'].includes(lead.status) && mayMail(lead)) await sendLeadMail(lead);
  } catch (err) {
    console.error('[report] Erneuter Versand fehlgeschlagen:', err.message);
  }
});


/* ── Besucher zählen ──
   Die Seite meldet jeden Aufruf (js/report.js). Gezählt wird je Tag und Seite
   einmal pro Besucher — ohne Cookie: Aus Adresse und Browserkennung entsteht
   ein Kurzwert, der sich jeden Tag ändert und sich nicht zurückrechnen lässt.
   Suchmaschinen, Vorschau-Dienste und der angemeldete Admin zählen nicht. */

const BOTS = /bot|crawl|spider|slurp|facebookexternalhit|meta-external|preview|headless|lighthouse|pingdom|monitor|scan|python|curl|wget/i;
const visitKey = crypto.createHash('sha256').update(`wc-besuch-v1:${ADMIN_PASSWORD || DATABASE_URL}`).digest();
const berlinDay = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());

reportRouter.post('/api/report-besuch', express.json({ limit: '2kb' }), (req, res) => {
  res.status(204).end();
  const agent = req.get('user-agent') || '';
  if (!db.dbReady() || !agent || BOTS.test(agent) || auth.isLoggedIn(req)) return;
  if (visitLimit.blocked(req.ip)) return;
  visitLimit.note(req.ip);

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const day = berlinDay();
  const visitor = crypto.createHmac('sha256', visitKey).update(`${day}|${req.ip}|${agent}`).digest('base64url').slice(0, 22);
  db.noteVisit({ day, variant: variantOf(body.variante).key, visitor, source: cleanLine(body.quelle, 200) })
    .catch(err => console.error('[report] Besuch nicht gezählt:', err.message));
});


/* ── Aufräumen ──
   Wer die E-Mail nie bestätigt, hat keine wirksame Einwilligung gegeben: Seine
   Angaben werden nach 30 Tagen entfernt. */

export function startReportJobs() {
  const run = () => {
    if (!db.dbReady()) return;
    db.expireUnconfirmedLeads(UNCONFIRMED_DAYS)
      .then(n => { if (n) console.log(`[report] ${n} unbestätigte Anfrage(n) nach ${UNCONFIRMED_DAYS} Tagen bereinigt.`); })
      .catch(err => console.error('[report] Bereinigung fehlgeschlagen:', err.message));
  };
  setTimeout(run, 60 * 1000).unref();
  setInterval(run, 6 * HOUR).unref();
}
