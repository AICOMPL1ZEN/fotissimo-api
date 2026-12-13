import { currentUser } from './auth.js';
import {
  ALLOWED_MIME,
  MAX_UPLOAD_BYTES,
  UPLOAD_URL_TTL_SEC,
  newObjectKey,
  presignUpload,
  publicUrl,
} from './storage.js';

// Route heisst /kb/presign, weil das deployte Frontend (src/lib/sdk-stub.js,
// kb.save) genau diesen Pfad und Body { name, mimeType, size } erwartet.
// /media/upload-request ist ein Alias mit identischem Vertrag.
export default async function mediaRoutes(app) {
  const handler = async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return reply.code(401).send({ ok: false, error: 'Nicht angemeldet' });

    const mimeType = String(
      req.body?.mimeType || req.body?.mime_type || req.body?.type || '',
    )
      .trim()
      .toLowerCase();
    const sizeBytes = Number(req.body?.sizeBytes ?? req.body?.size_bytes ?? req.body?.size);

    if (!ALLOWED_MIME.has(mimeType)) {
      return reply.code(415).send({
        ok: false,
        error: `Dateityp nicht erlaubt: ${mimeType || 'unbekannt'}`,
      });
    }
    if (!Number.isInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_UPLOAD_BYTES) {
      return reply.code(400).send({
        ok: false,
        error: `sizeBytes muss zwischen 1 und ${MAX_UPLOAD_BYTES} liegen`,
      });
    }

    const key = newObjectKey(user.id, mimeType);
    const uploadUrl = await presignUpload(key, mimeType);
    const url = publicUrl(key);
    return {
      ok: true,
      key,
      uploadUrl,
      publicUrl: url,
      s3Url: url, // Alias: Frontend liest publicUrl || s3Url
      expiresIn: UPLOAD_URL_TTL_SEC,
    };
  };

  const opts = {
    bodyLimit: 16 * 1024,
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  };
  app.post('/kb/presign', opts, handler);
  app.post('/media/upload-request', opts, handler);
}