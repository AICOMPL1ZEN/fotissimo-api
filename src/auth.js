import crypto from 'node:crypto';
import { q } from './db.js';
import { sendConfirmMail, sendLoginMail } from './mail.js';

const APP_URL = process.env.APP_URL.replace(/\/$/, '');
const PEPPER = process.env.TOKEN_PEPPER;
const CONFIRM_MIN = 30;
const LOGIN_MIN = 15;
const MAX_ATTEMPTS = 5;
const RESEND_SEC = 60;
const IDLE_MIN = Number(process.env.SESSION_IDLE_MIN || 240);
const MAX_HOURS = Number(process.env.SESSION_MAX_HOURS || 24);
const COOKIE = 'fotissimo_sid';
const COOKIE_OPTS = {
  path: '/',
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
  domain: process.env.COOKIE_DOMAIN || undefined,
};

const NEUTRAL = { ok: true, message: 'Falls die Adresse gültig ist, haben wir dir eine E-Mail geschickt.' };
const INVALID = { ok: false, error: 'Der Code ist ungültig oder abgelaufen. Bitte fordere einen neuen an.' };
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/;

const hash = (v) => crypto.createHmac('sha256', PEPPER).update(v).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('base64url');
const newCode = () => String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
const normEmail = (e) => String(e || '').trim().toLowerCase();
const safeEqual = (a, b) =>
  !!a && !!b && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));

async function recentlySent(userId, purpose) {
  const { rows } = await q(
    `SELECT 1 FROM email_tokens
     WHERE user_id = $1 AND purpose = $2 AND created_at > now() - make_interval(secs => $3) LIMIT 1`,
    [userId, purpose, RESEND_SEC],
  );
  return rows.length > 0;
}

async function issueToken(userId, purpose, minutes, withCode) {
  const token = newToken();
  const code = withCode ? newCode() : null;
  await q(`UPDATE email_tokens SET used_at = now() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`, [userId, purpose]);
  await q(
    `INSERT INTO email_tokens (user_id, purpose, token_hash, code_hash, expires_at)
     VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5))`,
    [userId, purpose, hash(token), code ? hash(`${userId}:${code}`) : null, minutes],
  );
  return { token, code };
}

async function sendLogin(userId, email, log) {
  if (await recentlySent(userId, 'login')) return;
  const { token, code } = await issueToken(userId, 'login', LOGIN_MIN, true);
  sendLoginMail(email, `${APP_URL}/#login=${token}`, code).catch((e) => log.error(e, 'Login-Mail fehlgeschlagen'));
}

async function createSession(request, reply, userId) {
  const oldSid = request.cookies[COOKIE];
  if (oldSid) await q(`DELETE FROM sessions WHERE id_hash = $1`, [hash(oldSid)]);
  const sid = newToken();
  await q(
    `INSERT INTO sessions (id_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(hours => $3))`,
    [hash(sid), userId, MAX_HOURS],
  );
  await q(`UPDATE users SET last_login_at = now() WHERE id = $1`, [userId]);
  reply.setCookie(COOKIE, sid, COOKIE_OPTS);
}

export async function currentUser(request) {
  const sid = request.cookies[COOKIE];
  if (!sid) return null;
  const { rows } = await q(
    `UPDATE sessions s SET last_seen_at = now()
     FROM users u
     WHERE s.id_hash = $1 AND u.id = s.user_id AND u.status = 'active'
       AND s.expires_at > now() AND s.last_seen_at > now() - make_interval(mins => $2)
     RETURNING u.id, u.email, u.role, u.plan`,
    [hash(sid), IDLE_MIN],
  );
  return rows[0] || null;
}

export async function cleanup() {
  await q(
    `DELETE FROM users u
     WHERE u.status = 'pending' AND u.created_at < now() - interval '30 minutes'
       AND NOT EXISTS (
         SELECT 1 FROM email_tokens t
         WHERE t.user_id = u.id AND t.purpose = 'confirm' AND t.used_at IS NULL AND t.expires_at > now()
       )`,
  );
  await q(`DELETE FROM email_tokens WHERE expires_at < now() - interval '1 day'`);
  await q(`DELETE FROM sessions WHERE expires_at < now() OR last_seen_at < now() - make_interval(mins => $1)`, [IDLE_MIN]);
}

export default async function authRoutes(app) {
  const limited = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

  app.post('/auth/register', limited, async (req) => {
    const email = normEmail(req.body?.email);
    if (email.length > 254 || !EMAIL_RE.test(email)) return NEUTRAL;

    const ins = await q(`INSERT INTO users (email) VALUES ($1) ON CONFLICT (email) DO NOTHING RETURNING id`, [email]);
    const user = ins.rows[0]
      ? { id: ins.rows[0].id, status: 'pending' }
      : (await q(`SELECT id, status FROM users WHERE email = $1`, [email])).rows[0];

    if (!user || user.status === 'blocked') return NEUTRAL;
    if (user.status === 'active') {
      await sendLogin(user.id, email, req.log);
      return NEUTRAL;
    }
    if (await recentlySent(user.id, 'confirm')) return NEUTRAL;

    const { token } = await issueToken(user.id, 'confirm', CONFIRM_MIN, false);
    sendConfirmMail(email, `${APP_URL}/#confirm=${token}`).catch((e) => req.log.error(e, 'Bestätigungs-Mail fehlgeschlagen'));
    return NEUTRAL;
  });

  app.post('/auth/confirm', limited, async (req, reply) => {
    const token = String(req.body?.token || '');
    const { rows } = await q(
      `UPDATE email_tokens SET used_at = now()
       WHERE token_hash = $1 AND purpose = 'confirm' AND used_at IS NULL AND expires_at > now()
       RETURNING user_id`,
      [hash(token)],
    );
    if (!rows[0]) {
      return reply.code(400).send({ ok: false, error: 'Der Link ist abgelaufen oder wurde schon benutzt. Bitte registriere dich erneut.' });
    }
    await q(`UPDATE users SET status = 'active', confirmed_at = now() WHERE id = $1 AND status = 'pending'`, [rows[0].user_id]);
    return { ok: true };
  });

  app.post('/auth/login/request', limited, async (req) => {
    const email = normEmail(req.body?.email);
    const { rows } = await q(`SELECT id FROM users WHERE email = $1 AND status = 'active'`, [email]);
    if (rows[0]) await sendLogin(rows[0].id, email, req.log);
    return NEUTRAL;
  });

  app.post('/auth/login/verify', limited, async (req, reply) => {
    const { token, email, code } = req.body || {};
    let userId = null;

    if (token) {
      const { rows } = await q(
        `UPDATE email_tokens t SET used_at = now()
         FROM users u
         WHERE t.token_hash = $1 AND t.purpose = 'login' AND t.used_at IS NULL AND t.expires_at > now()
           AND u.id = t.user_id AND u.status = 'active'
         RETURNING t.user_id`,
        [hash(String(token))],
      );
      userId = rows[0]?.user_id ?? null;
    } else if (email && code) {
      const { rows } = await q(
        `SELECT t.id, t.user_id, t.code_hash, t.attempts
         FROM email_tokens t JOIN users u ON u.id = t.user_id
         WHERE u.email = $1 AND u.status = 'active' AND t.purpose = 'login'
           AND t.used_at IS NULL AND t.expires_at > now()
         ORDER BY t.created_at DESC LIMIT 1`,
        [normEmail(email)],
      );
      const t = rows[0];
      if (!t || t.attempts >= MAX_ATTEMPTS) return reply.code(400).send(INVALID);

      if (!safeEqual(hash(`${t.user_id}:${String(code).trim()}`), t.code_hash)) {
        await q(
          `UPDATE email_tokens
           SET attempts = attempts + 1,
               used_at = CASE WHEN attempts + 1 >= $2 THEN now() ELSE used_at END
           WHERE id = $1`,
          [t.id, MAX_ATTEMPTS],
        );
        return reply.code(400).send(INVALID);
      }
      const used = await q(
        `UPDATE email_tokens SET used_at = now() WHERE id = $1 AND used_at IS NULL RETURNING user_id`,
        [t.id],
      );
      userId = used.rows[0]?.user_id ?? null;
    }

    if (!userId) return reply.code(400).send(INVALID);
    await createSession(req, reply, userId);
    return { ok: true };
  });

  app.post('/auth/logout', async (req, reply) => {
    const sid = req.cookies[COOKIE];
    if (sid) await q(`DELETE FROM sessions WHERE id_hash = $1`, [hash(sid)]);
    reply.clearCookie(COOKIE, COOKIE_OPTS);
    return { ok: true };
  });

  app.get('/auth/me', async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return reply.code(401).send({ ok: false });
    return { ok: true, user };
  });
}
