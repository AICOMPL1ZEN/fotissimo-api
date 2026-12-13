// Einmalig ausfuehren: setzt die CORS-Regel fuer den R2-Bucket
import { PutBucketCorsCommand } from '@aws-sdk/client-s3';
import { s3, S3_BUCKET } from '../src/storage.js';

const origin = process.env.APP_URL.replace(/\/$/, '');
if (!origin) throw new Error('APP_URL ist nicht gesetzt');

await s3.send(
  new PutBucketCorsCommand({
    Bucket: S3_BUCKET,
    CORSConfiguration: {
      CORSRules: [
        {
          AllowedOrigins: [origin],
          AllowedMethods: ['PUT'],
          AllowedHeaders: ['content-type'],
          MaxAgeSeconds: 3600,
        },
      ],
    },
  }),
);
console.log(`CORS gesetzt: PUT von ${origin} erlaubt auf Bucket ${S3_BUCKET}`);