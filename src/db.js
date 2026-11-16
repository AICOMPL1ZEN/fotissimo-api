import pg from 'pg';

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
export const q = (text, params) => pool.query(text, params);

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  display_name text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','blocked')),
  plan text NOT NULL DEFAULT 'free',
  role text NOT NULL DEFAULT 'user' CHECK (role IN ('superadmin','admin','user')),
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  last_login_at timestamptz
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name text;

UPDATE users
SET display_name = 'Boris'
WHERE lower(email) = 'boris@ssl-cloud.eu'
  AND (display_name IS NULL OR btrim(display_name) = '');

CREATE TABLE IF NOT EXISTS email_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('confirm','login')),
  token_hash text NOT NULL UNIQUE,
  code_hash text,
  attempts int NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_tokens_user_idx ON email_tokens (user_id, purpose, created_at DESC);

CREATE TABLE IF NOT EXISTS sessions (
  id_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS kb_items (
  id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  space_id text NOT NULL DEFAULT 'default',
  title text,
  content text,
  mime_type text,
  size_bytes bigint,
  storage_key text,
  thumb_data_url text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS kb_items_user_created_idx ON kb_items (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS kb_items_user_space_idx ON kb_items (user_id, space_id, created_at DESC);
`;

export async function migrate() {
  await pool.query(SCHEMA);
}
