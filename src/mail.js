import nodemailer from 'nodemailer';

for (const key of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM']) {
  if (!process.env[key]) throw new Error(`${key} ist nicht gesetzt`);
}

const port = Number(process.env.SMTP_PORT || 587);
const transport = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port,
  secure: port === 465,
  requireTLS: port !== 465,
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
});

const FROM = process.env.MAIL_FROM;
const BRAND = 'Fotissimo · AI COMPL1ZEN UG';
const FOOTER_TEXT = `\n\n${BRAND}`;

const esc = (s) =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function layout({ intro, buttonLabel, link, notes }) {
  const href = esc(link);
  const noteHtml = notes.map((n) => `<p style="margin:0 0 12px;color:#555;font-size:14px;line-height:1.5">${esc(n)}</p>`).join('');
  return `<!DOCTYPE html>
<html lang="de">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#111">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;margin:0 auto;background:#fff;border-radius:8px">
    <tr><td style="padding:32px">
      <p style="margin:0 0 16px;font-size:16px">Hallo,</p>
      <p style="margin:0 0 24px;font-size:16px;line-height:1.5">${esc(intro)}</p>
      <p style="margin:0 0 24px">
        <a href="${href}" style="display:inline-block;background:#1b2a4a;color:#fff;text-decoration:none;font-weight:bold;padding:12px 24px;border-radius:6px">${esc(buttonLabel)}</a>
      </p>
      ${noteHtml}
      <p style="margin:24px 0 0;color:#777;font-size:12px;line-height:1.5">Falls der Button nicht funktioniert, kopiere diesen Link in die Adresszeile deines Browsers:<br><span style="word-break:break-all">${href}</span></p>
    </td></tr>
  </table>
  <p style="text-align:center;color:#999;font-size:12px;margin:16px 0 0">${esc(BRAND)}</p>
</body>
</html>`;
}

export function sendConfirmMail(to, link) {
  const notes = [
    'Der Link gilt 30 Minuten und funktioniert nur einmal. Danach bist du direkt angemeldet.',
    'Öffne den Link am besten im selben Browser, in dem du Fotissimo nutzt.',
    'Wenn du dich nicht registriert hast, ignoriere diese Mail. Die Adresse wird dann automatisch gelöscht.',
  ];
  return transport.sendMail({
    from: FROM,
    to,
    subject: 'Bitte bestätige deine E-Mail-Adresse für Fotissimo',
    text:
      `Hallo,\n\nbitte bestätige deine E-Mail-Adresse mit diesem Link:\n\n${link}\n\n` +
      notes.join('\n') +
      FOOTER_TEXT,
    html: layout({
      intro: 'bitte bestätige deine E-Mail-Adresse für Fotissimo.',
      buttonLabel: 'E-Mail-Adresse bestätigen',
      link,
      notes,
    }),
  });
}

export function sendLoginMail(to, link) {
  const notes = [
    'Der Link gilt 15 Minuten und funktioniert nur einmal.',
    'Öffne ihn auf dem Gerät und im Browser, in dem du angemeldet sein möchtest.',
    'Wenn du dich nicht anmelden wolltest, ignoriere diese Mail.',
  ];
  return transport.sendMail({
    from: FROM,
    to,
    subject: 'Dein Anmeldelink für Fotissimo',
    text:
      `Hallo,\n\nmelde dich mit diesem Link bei Fotissimo an:\n\n${link}\n\n` +
      notes.join('\n') +
      FOOTER_TEXT,
    html: layout({
      intro: 'mit dem folgenden Button meldest du dich bei Fotissimo an.',
      buttonLabel: 'Bei Fotissimo anmelden',
      link,
      notes,
    }),
  });
}
