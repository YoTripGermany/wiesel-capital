/* ============================================================
   WIESEL CAPITAL — E-Mail-Versand
   ============================================================
   Verschickt die E-Mails rund um den Report (Bestätigung der
   Adresse, Link zum Report) über Brevo. Die Texte stehen in
   server/views/report-mail.js.

   Einrichtung: BREVO_API_KEY und MAIL_FROM setzen (siehe
   server/config.js). Die Absender-Domain muss bei Brevo
   bestätigt sein, sonst nimmt Brevo die E-Mail nicht an.
   ============================================================ */

import { BREVO_API_KEY, MAIL_FROM, MAIL_FROM_NAME, MAIL_REPLY_TO } from './config.js';

export const mailConfigured = () => Boolean(BREVO_API_KEY && MAIL_FROM);

/** Verschickt eine E-Mail. Wirft einen Fehler, wenn Brevo sie nicht annimmt. */
export async function sendMail({ to, toName, subject, html, text, tag }) {
  if (!mailConfigured()) throw new Error('E-Mail-Versand ist nicht eingerichtet');
  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: { email: MAIL_FROM, name: MAIL_FROM_NAME },
      to: [{ email: to, ...(toName ? { name: toName } : {}) }],
      ...(MAIL_REPLY_TO ? { replyTo: { email: MAIL_REPLY_TO, name: MAIL_FROM_NAME } } : {}),
      subject,
      htmlContent: html,
      textContent: text,
      ...(tag ? { tags: [tag] } : {}),
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Brevo antwortet mit HTTP ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ''}`);
  }
}
