/* ============================================================
   WIESEL CAPITAL — E-Mails rund um den Report
   ============================================================
   1. Bestätigung der E-Mail-Adresse (Double-Opt-in)
   2. Der Report nach der Bestätigung

   Die Bestätigungs-E-Mail enthält bewusst keine Werbung: Sie
   geht an eine Adresse, deren Inhaber noch nicht bestätigt hat,
   dass er sie selbst eingetragen hat.

   Jede E-Mail gibt es als HTML und als reinen Text.
   ============================================================ */

import { SITE_URL } from '../config.js';
import { esc } from '../util.js';

const ANBIETER = 'Wiesel Capital GmbH · Johannesweg 70 · 33397 Rietberg · Geschäftsführer: Finn Alexander Wiesel · Amtsgericht Gütersloh, HRB 14601';

/* Gerüst für E-Mail-Programme: Tabellen und Angaben direkt am Element,
   weil viele Programme Stylesheets ignorieren. */
function layout({ preheader, heading, paragraphs, button, after = [], footer }) {
  const p = text => `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#2b3a2e;">${text}</p>`;
  const small = text => `<p style="margin:0 0 10px;font-size:13px;line-height:1.6;color:#6b776d;">${text}</p>`;
  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<title>${esc(heading)}</title>
</head>
<body style="margin:0;padding:0;background:#f4efe6;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4efe6;">
  <tr><td align="center" style="padding:28px 14px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden;font-family:Helvetica,Arial,sans-serif;">
      <tr><td style="background:#18271b;padding:22px 32px;">
        <img src="${SITE_URL}/logo-wiesel-capital-white.png" width="150" alt="Wiesel Capital" style="display:block;border:0;width:150px;height:auto;color:#ffffff;font-size:18px;font-weight:bold;"/>
      </td></tr>
      <tr><td style="padding:34px 32px 10px;">
        <h1 style="margin:0 0 18px;font-size:23px;line-height:1.3;color:#18271b;">${esc(heading)}</h1>
        ${paragraphs.map(p).join('\n        ')}
        <table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px 0 28px;">
          <tr><td style="border-radius:999px;background:#b8902a;">
            <a href="${esc(button.url)}" style="display:inline-block;padding:15px 30px;font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:999px;">${esc(button.label)}</a>
          </td></tr>
        </table>
        ${after.map(p).join('\n        ')}
      </td></tr>
      <tr><td style="padding:20px 32px 28px;border-top:1px solid #ece5d6;">
        ${footer.map(small).join('\n        ')}
        ${small(`${esc(ANBIETER)} · <a href="${SITE_URL}/impressum" style="color:#6b776d;">Impressum</a> · <a href="${SITE_URL}/datenschutz" style="color:#6b776d;">Datenschutz</a>`)}
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
}

const textFooter = `${ANBIETER}\nImpressum: ${SITE_URL}/impressum · Datenschutz: ${SITE_URL}/datenschutz`;


/* ── 1. BESTÄTIGUNG ── */

export function confirmMail({ firstName, link, consent }) {
  const anrede = `Hallo ${firstName},`;
  return {
    subject: 'Bitte bestätige deine E-Mail-Adresse',
    html: layout({
      preheader: 'Ein Klick, dann öffnet sich dein Report.',
      heading: 'Nur noch ein Klick bis zu deinem Report',
      paragraphs: [
        esc(anrede),
        'du hast auf wiesel-capital.com unseren kostenlosen Report für Unternehmer angefordert. Bitte bestätige kurz deine E-Mail-Adresse&nbsp;– danach öffnet sich der Report.',
      ],
      button: { url: link, label: 'E-Mail bestätigen und Report öffnen' },
      footer: [
        esc(consent),
        'Du hast nichts angefordert? Dann ignoriere diese E-Mail einfach. Ohne deine Bestätigung bekommst du keine weiteren Nachrichten von uns.',
      ],
    }),
    text: [
      anrede,
      '',
      'du hast auf wiesel-capital.com unseren kostenlosen Report für Unternehmer angefordert. Bitte bestätige kurz deine E-Mail-Adresse – danach öffnet sich der Report:',
      '',
      link,
      '',
      consent,
      '',
      'Du hast nichts angefordert? Dann ignoriere diese E-Mail einfach. Ohne deine Bestätigung bekommst du keine weiteren Nachrichten von uns.',
      '',
      textFooter,
    ].join('\n'),
  };
}


/* ── 2. DER REPORT ── */

export function reportMail({ firstName, link }) {
  const anrede = `Hallo ${firstName},`;
  const termin = `${SITE_URL}/erstgespraech`;
  const abmelden = 'Du möchtest keine Nachrichten mehr von uns? Antworte auf diese E-Mail mit „Abmelden“ oder schreib an info@wiesel-capital.com – dann kontaktieren wir dich nicht mehr.';
  const risiko = 'Wiesel Capital bietet Finanzbildung und Mentoring zu systematischen Anlagestrategien – keine Anlageberatung, Anlagevermittlung oder Vermögensverwaltung. Geldanlage ist mit Risiken bis zum vollständigen Verlust des eingesetzten Kapitals verbunden.';
  return {
    subject: 'Dein Report für Unternehmer',
    html: layout({
      preheader: '20 Seiten, rund 15 Minuten Lesezeit.',
      heading: 'Dein Report ist freigeschaltet',
      paragraphs: [
        esc(anrede),
        'danke für deine Bestätigung. Über diesen Link kommst du jederzeit wieder zu deinem Report&nbsp;– 20&nbsp;Seiten, rund 15&nbsp;Minuten Lesezeit.',
      ],
      button: { url: link, label: 'Report öffnen' },
      after: [
        `<strong style="color:#18271b;">Dein nächster Schritt:</strong> In 30&nbsp;Minuten schauen wir gemeinsam auf deine Situation und prüfen, ob das Wiesel-System zu dir passt&nbsp;– kostenlos. <a href="${termin}" style="color:#b8902a;font-weight:bold;">Termin für das Strategiegespräch wählen</a>`,
      ],
      footer: [esc(abmelden), esc(risiko)],
    }),
    text: [
      anrede,
      '',
      'danke für deine Bestätigung. Über diesen Link kommst du jederzeit wieder zu deinem Report – 20 Seiten, rund 15 Minuten Lesezeit:',
      '',
      link,
      '',
      'Dein nächster Schritt: In 30 Minuten schauen wir gemeinsam auf deine Situation und prüfen, ob das Wiesel-System zu dir passt – kostenlos. Termin wählen:',
      termin,
      '',
      abmelden,
      '',
      risiko,
      '',
      textFooter,
    ].join('\n'),
  };
}
