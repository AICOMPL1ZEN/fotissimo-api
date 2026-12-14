import crypto from 'node:crypto';
import { S3Client, PutObjectCommand, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

for (const key of ['S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY']) {
  if (!process.env[key]) throw new Error(`${key} ist nicht gesetzt`);
}

export const S3_ENDPOINT =
  process.env.S3_ENDPOINT || 'https://e701d97f6e9e26e67482cff087cfec2e.r2.cloudflarestorage.com';
export const S3_BUCKET = process.env.S3_BUCKET || 'fotissimo-media';
export const MEDIA_BASE_URL = (
  process.env.MEDIA_BASE_URL || 'https://media.fotissimo.compl1zen.de'
).replace(/\/$/, '');

export const s3 = new S3Client({
  region: 'auto',
  endpoint: S3_ENDPOINT,
  forcePathStyle: true,
  // Verhindert, dass das SDK Checksum-Parameter (x-amz-checksum-crc32 etc.)
  // in Presign-URLs schreibt: R2 lehnt Browser-PUTs damit mit 403 ab,
  // weil die signierte Null-Pruefsumme nicht zum echten Dateiinhalt passt.
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY_ID,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
  },
});

const EXT_BY_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'application/pdf': 'pdf',
  'application/octet-stream': 'bin',
};

export const ALLOWED_MIME = new Set(Object.keys(EXT_BY_MIME));

// Presigned PUT ist Single-Request: maximal 1 GiB pro Datei (per Env anpassbar,
// R2-Obergrenze fuer einen einzelnen PUT liegt bei 5 GiB).
export const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_BYTES || 1024 * 1024 * 1024);
export const UPLOAD_URL_TTL_SEC = 900;

export function publicUrl(key) {
  return key ? `${MEDIA_BASE_URL}/${key}` : null;
}

// Das Frontend (sdk-stub.js) schickt storageKey als volle Public-URL -> auf Object-Key normalisieren
export function normalizeStorageKey(key) {
  const raw = String(key || '').trim();
  if (!raw) return null;
  const prefix = `${MEDIA_BASE_URL}/`;
  const k = (raw.startsWith(prefix) ? raw.slice(prefix.length) : raw).replace(/^\/+/, '');
  return k || null;
}

export function newObjectKey(userId, mimeType) {
  const ext = EXT_BY_MIME[mimeType] || 'bin';
  const day = new Date().toISOString().slice(0, 10);
  return `u/${userId}/${day}/${crypto.randomUUID()}.${ext}`;
}

export function presignUpload(key, mimeType) {
  return getSignedUrl(
    s3,
    new PutObjectCommand({ Bucket: S3_BUCKET, Key: key, ContentType: mimeType }),
    { expiresIn: UPLOAD_URL_TTL_SEC },
  );
}

// R2-Objekte loeschen (in 1000er-Batches)
export async function deleteObjects(keys) {
  const list = [...new Set(keys.filter(Boolean))];
  for (let i = 0; i < list.length; i += 1000) {
    await s3.send(
      new DeleteObjectsCommand({
        Bucket: S3_BUCKET,
        Delete: { Objects: list.slice(i, i + 1000).map((Key) => ({ Key })) },
      }),
    );
  }
}