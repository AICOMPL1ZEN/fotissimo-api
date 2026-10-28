import nodemailer from 'nodemailer';

const port = Number(process.env.SMTP_PORT || 587);
const transport = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port,
  secure: port === 465,
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
});
const FROM = process.env.MAIL_FROM;
const FOOTER = '\n\nFotissimo · AI COMPL1ZEN UG';

export function sendConfirmMail(to, link) {
  return transport.sendMail({
    from: FROM,
    to,
    subject: 'Bitte bestätige deine E-Mail-Adresse für Fotissimo',
    text:
      `Hallo,\n\nbitte bestätige deine E-Mail-Adresse innerhalb von 30 Minuten:\n\n${link}\n\n` +
      'Wenn du dich nicht registriert hast, ignoriere diese Mail. Die Adresse wird dann automatisch gelöscht.' +
      FOOTER,
  });
}

export function sendLoginMail(to, link, code) {
  return transport.sendMail({
    from: FROM,
    to,
    subject: `Dein Fotissimo-Code: ${code}`,
    text:
      `Hallo,\n\ndein Anmeldecode lautet: ${code}\n\nOder melde dich direkt mit diesem Link an:\n${link}\n\n` +
      'Code und Link gelten 15 Minuten und funktionieren nur einmal. ' +
      'Wenn du dich nicht anmelden wolltest, ignoriere diese Mail.' +
      FOOTER,
  });
}
