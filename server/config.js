/* ============================================================
   WIESEL CAPITAL — Server-Konfiguration
   ============================================================
   Alle Einstellungen kommen aus Umgebungsvariablen (auf Railway
   unter "Variables", lokal aus einer optionalen .env-Datei):

     DATABASE_URL    Postgres-Verbindung. Fehlt sie, läuft die
                     Website normal weiter, nur der Blog ist aus.
     ADMIN_PASSWORD  Passwort für /admin. Fehlt es, ist der
                     Login gesperrt.
     SITE_URL        Öffentliche Adresse (Standard:
                     https://wiesel-capital.com) — für Canonical-
                     Links, Open Graph und die Sitemap.
     PORT            Setzt Railway automatisch.
     HUBSPOT_REPORT_FORM_GUID
                     Optional: ID eines HubSpot-Formulars mit den
                     Feldern Vorname, Nachname, E-Mail, Telefon. Ist sie
                     gesetzt, gehen Report-Anfragen (/report) zusätzlich
                     an HubSpot. Gespeichert werden sie immer in der
                     eigenen Datenbank.
     HUBSPOT_SUBSCRIPTION_TYPE_ID
                     Optional: Nummer des HubSpot-Abonnementtyps für
                     Marketing-E-Mails. Ist sie gesetzt, wird die
                     Einwilligung dort mit eingetragen.
     BREVO_API_KEY, MAIL_FROM
                     Versand der Bestätigungs-E-Mail (Double-Opt-in) über
                     Brevo. MAIL_FROM ist die Absenderadresse, z. B.
                     report@wiesel-capital.com. Fehlt eines von beiden,
                     gibt es den Report ohne Bestätigung direkt nach dem
                     Formular.
     MAIL_FROM_NAME, MAIL_REPLY_TO
                     Optional: Absendername (Standard: Wiesel Capital) und
                     Antwortadresse (Standard: info@wiesel-capital.com).
   ============================================================ */

import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');

try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch {
  /* keine .env vorhanden — in Produktion der Normalfall */
}

export const PORT = Number(process.env.PORT) || 8080;
export const DATABASE_URL = process.env.DATABASE_URL || '';
export const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
export const SITE_URL = (process.env.SITE_URL || 'https://wiesel-capital.com').replace(/\/+$/, '');

/* HubSpot: Portal-ID wie im Tracking-Embed und in js/erstgespraech.js. */
export const HUBSPOT_PORTAL_ID = process.env.HUBSPOT_PORTAL_ID || '149183646';
export const HUBSPOT_REPORT_FORM_GUID = (process.env.HUBSPOT_REPORT_FORM_GUID || '').trim();
export const HUBSPOT_SUBSCRIPTION_TYPE_ID = Number(process.env.HUBSPOT_SUBSCRIPTION_TYPE_ID) || 0;

/* E-Mail-Versand über Brevo (server/mail.js). Der Server kann auf Railway
   keine E-Mails per SMTP verschicken — der Tarif sperrt diese Ports —,
   deshalb läuft der Versand über die Web-Schnittstelle eines Maildienstes. */
export const BREVO_API_KEY = (process.env.BREVO_API_KEY || '').trim();
export const MAIL_FROM = (process.env.MAIL_FROM || '').trim();
export const MAIL_FROM_NAME = (process.env.MAIL_FROM_NAME || 'Wiesel Capital').trim();
export const MAIL_REPLY_TO = (process.env.MAIL_REPLY_TO || 'info@wiesel-capital.com').trim();

export const POSTS_PER_PAGE = 9;
export const DEFAULT_AUTHOR = 'Finn Wiesel';
