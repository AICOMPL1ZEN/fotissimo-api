import crypto from 'node:crypto';
import { q } from './db.js';
import { currentUser } from './auth.js';

// 5 MB Limit gezielt für Foto-Metadaten + komprimiertes Data-URL-Thumbnail
const KB_BODY_LIMIT = 5 * 1024 * 1024;

function rowToItem(row) {
  const meta = row.metadata && typeof row.metadata === 'object' ? { ...row.metadata } : {};
  if (row.thumb_data_url && !meta.thumb) {
    meta.thumb = row.thumb_data_url;
  }
  if (row.storage_key && !meta.storageKey) {
    meta.storageKey = row.storage_key;
  }
  if (row.mime_type && !meta.mimeType) {
    meta.mimeType = row.mime_type;
  }
  if (row.size_bytes !== null && row.size_bytes !== undefined && meta.size === undefined) {
    meta.size = Number(row.size_bytes);
  }

  return {
    id: row.id,
    spaceId: row.space_id || 'default',
    title: row.title || '',
    content: row.content || '',
    mimeType: row.mime_type || meta.mimeType || null,
    size: row.size_bytes !== null && row.size_bytes !== undefined ? Number(row.size_bytes) : (meta.size ?? null),
    storageKey: row.storage_key || null,
    thumb: row.thumb_data_url || meta.thumb || null,
    metadata: meta,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function upsertItem(userId, body) {
  const rawMeta = body?.metadata && typeof body.metadata === 'object' ? { ...body.metadata } : {};

  const id = String(body?.id || rawMeta.id || crypto.randomUUID()).trim().slice(0, 128);
  const spaceId = String(body?.spaceId || body?.space_id || rawMeta.spaceId || 'default').trim().slice(0, 64) || 'default';
  const title = String(body?.title ?? rawMeta.title ?? rawMeta.name ?? '').trim().slice(0, 500);
  const content = typeof body?.content === 'string' ? body.content.slice(0, 100_000) : '';

  const thumbDataUrl =
    typeof body?.thumb === 'string' && body.thumb
      ? body.thumb
      : typeof rawMeta.thumb === 'string' && rawMeta.thumb
        ? rawMeta.thumb
        : typeof rawMeta.dataUrl === 'string' && rawMeta.dataUrl
          ? rawMeta.dataUrl
          : null;

  const storageKey =
    typeof body?.storageKey === 'string' && body.storageKey
      ? body.storageKey.trim().slice(0, 512)
      : typeof rawMeta.storageKey === 'string' && rawMeta.storageKey
        ? rawMeta.storageKey.trim().slice(0, 512)
        : null;

  const mimeType =
    typeof (body?.mimeType || body?.mime_type || rawMeta.mimeType || rawMeta.type) === 'string'
      ? String(body?.mimeType || body?.mime_type || rawMeta.mimeType || rawMeta.type).trim().slice(0, 120)
      : null;

  const rawSize = body?.size ?? body?.size_bytes ?? rawMeta.size;
  const sizeBytes = Number.isFinite(Number(rawSize)) && Number(rawSize) >= 0 ? Math.trunc(Number(rawSize)) : null;

  // Verhindere doppelte Speicherung der großen Base64-Thumb-Daten im JSONB UND in der Spalte
  if (thumbDataUrl && rawMeta.thumb === thumbDataUrl) {
    delete rawMeta.thumb;
  }

  const { rows } = await q(
    `INSERT INTO kb_items (
       id, user_id, space_id, title, content, mime_type, size_bytes, storage_key, thumb_data_url, metadata, created_at, updated_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, COALESCE($11::timestamptz, now()), now())
     ON CONFLICT (id) DO UPDATE SET
       space_id = EXCLUDED.space_id,
       title = EXCLUDED.title,
       content = EXCLUDED.content,
       mime_type = COALESCE(EXCLUDED.mime_type, kb_items.mime_type),
       size_bytes = COALESCE(EXCLUDED.size_bytes, kb_items.size_bytes),
       storage_key = COALESCE(EXCLUDED.storage_key, kb_items.storage_key),
       thumb_data_url = COALESCE(EXCLUDED.thumb_data_url, kb_items.thumb_data_url),
       metadata = kb_items.metadata || EXCLUDED.metadata,
       updated_at = now()
     WHERE kb_items.user_id = EXCLUDED.user_id
     RETURNING *`,
    [
      id,
      userId,
      spaceId,
      title,
      content,
      mimeType,
      sizeBytes,
      storageKey,
      thumbDataUrl,
      JSON.stringify(rawMeta),
      body?.createdAt || rawMeta.createdAt || null,
    ],
  );

  return rows[0] ? rowToItem(rows[0]) : null;
}
const GPS_KEY = /gps|latitude|longitude|geo|location|standort|^lat$|^lon$|^lng$/i;

function stripGps(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (GPS_KEY.test(k)) continue;
    out[k] = v && typeof v === 'object' ? stripGps(v) : v;
  }
  return out;
}

export default async function kbRoutes(app) {
  const writeOpts = {
    bodyLimit: KB_BODY_LIMIT,
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  };

  // Alle Einträge des eingeloggten Nutzers abrufen
  app.get('/kb', async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return reply.code(401).send({ ok: false, error: 'Nicht angemeldet' });

    const spaceId = req.query?.spaceId || req.query?.space_id;
    const params = [user.id];
    let sql = `SELECT * FROM kb_items WHERE user_id = $1`;

    if (spaceId) {
      params.push(String(spaceId));
      sql += ` AND space_id = $2`;
    }
    sql += ` ORDER BY created_at DESC LIMIT 1000`;

    const { rows } = await q(sql, params);
    const items = rows.map(rowToItem);
    return { ok: true, items };
  });

  // Einzelnen Eintrag abrufen
  app.get('/kb/:id', async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return reply.code(401).send({ ok: false, error: 'Nicht angemeldet' });

    const id = String(req.params?.id || '').trim();
    const { rows } = await q(`SELECT * FROM kb_items WHERE id = $1 AND user_id = $2`, [id, user.id]);
    if (!rows[0]) return reply.code(404).send({ ok: false, error: 'Eintrag nicht gefunden' });

    return { ok: true, item: rowToItem(rows[0]) };
  });
  // Öffentlicher Freigabe-Abruf ohne Login: nur mit gültigem Token, nur freigegebene Felder
  app.get('/public/kb/:id', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    const id = String(req.params?.id || '').trim().slice(0, 128);
    const token = String(req.query?.token || '').trim();
    const notFound = () => reply.code(404).send({ ok: false, error: 'Freigabe nicht verfügbar' });

    if (!id || token.length < 16 || token.length > 200) return notFound();

    const { rows } = await q(
      `SELECT * FROM kb_items
       WHERE id = $1
         AND metadata->'share'->>'isPublic' = 'true'
         AND metadata->'share'->>'token' = $2`,
      [id, token],
    );
    if (!rows[0]) return notFound();

    const item = rowToItem(rows[0]);
    const share = item.metadata.share || {};
    const hideGps = share.hideGps !== false;

    const meta = { ...item.metadata };
    delete meta.share;
    delete meta.sharedWith;
    delete meta.userId;
    delete meta.storageKey;

    reply.header('Cache-Control', 'no-store');
    return {
      ok: true,
      item: {
        id: item.id,
        title: item.title,
        mimeType: item.mimeType,
        thumb: item.thumb,
        createdAt: item.createdAt,
        metadata: {
          ...(hideGps ? stripGps(meta) : meta),
          share: { allowDownload: share.allowDownload !== false, hideGps },
        },
      },
    };
  });

  // Neuen Eintrag speichern oder bestehenden aktualisieren (Upsert)
  app.post('/kb', writeOpts, async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return reply.code(401).send({ ok: false, error: 'Nicht angemeldet' });

    const item = await upsertItem(user.id, req.body || {});
    if (!item) return reply.code(403).send({ ok: false, error: 'Zugriff verweigert (ID gehört einem anderen Konto)' });

    return { ok: true, item };
  });

  // Update per PUT /kb/:id (falls sdk-stub PUT nutzt)
  app.put('/kb/:id', writeOpts, async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return reply.code(401).send({ ok: false, error: 'Nicht angemeldet' });

    const body = { ...(req.body || {}), id: String(req.params?.id || '').trim() };
    const item = await upsertItem(user.id, body);
    if (!item) return reply.code(404).send({ ok: false, error: 'Eintrag nicht gefunden' });

    return { ok: true, item };
  });

  // Einzelnen Eintrag unwiderruflich löschen
  app.delete('/kb/:id', async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return reply.code(401).send({ ok: false, error: 'Nicht angemeldet' });

    const id = String(req.params?.id || '').trim();
    const { rows } = await q(
      `DELETE FROM kb_items WHERE id = $1 AND user_id = $2 RETURNING id, storage_key`,
      [id, user.id],
    );

    if (!rows[0]) return reply.code(404).send({ ok: false, error: 'Eintrag nicht gefunden' });
    return { ok: true, id: rows[0].id, deleted: true };
  });

  // Komplette Mediathek des eingeloggten Nutzers leeren (für kb.clear)
  app.delete('/kb', async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return reply.code(401).send({ ok: false, error: 'Nicht angemeldet' });

    const { rowCount } = await q(`DELETE FROM kb_items WHERE user_id = $1`, [user.id]);
    return { ok: true, deletedCount: rowCount };
  });
}
