export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON users (LOWER(username));

CREATE TABLE IF NOT EXISTS user_oauth_identities (
  provider TEXT NOT NULL CHECK (provider IN ('github', 'google')),
  provider_user_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email TEXT,
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (provider, provider_user_id)
);
CREATE INDEX IF NOT EXISTS idx_user_oauth_identities_user ON user_oauth_identities(user_id);

CREATE TABLE IF NOT EXISTS web_sessions (
  sid TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_web_sessions_expiry ON web_sessions(expires_at);

CREATE TABLE IF NOT EXISTS _migrations (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL UNIQUE,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- External PostgreSQL Explorer connections
CREATE TABLE IF NOT EXISTS database_connections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  host TEXT NOT NULL,
  port INTEGER NOT NULL DEFAULT 5432,
  database_name TEXT NOT NULL,
  username TEXT NOT NULL,
  password_encrypted TEXT NOT NULL,
  ssl BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Memos / Notes & Publishing
CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT 'Untitled',
  icon TEXT DEFAULT 'FileText',
  icon_color TEXT,
  cover_url TEXT,
  parent_id TEXT REFERENCES notes(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  blocks_json TEXT NOT NULL DEFAULT '[]',
  is_favorite BOOLEAN NOT NULL DEFAULT FALSE,
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  slug TEXT,
  summary TEXT,
  published_at TIMESTAMPTZ,
  portfolio_kind TEXT NOT NULL DEFAULT 'article' CHECK (portfolio_kind IN ('project', 'article')),
  portfolio_project_key TEXT,
  portfolio_metadata JSONB NOT NULL DEFAULT '{}',
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE notes ADD COLUMN IF NOT EXISTS icon_color TEXT;
ALTER TABLE notes ADD COLUMN IF NOT EXISTS is_published BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE notes ADD COLUMN IF NOT EXISTS slug TEXT;
ALTER TABLE notes ADD COLUMN IF NOT EXISTS summary TEXT;
ALTER TABLE notes ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ;
ALTER TABLE notes ADD COLUMN IF NOT EXISTS portfolio_kind TEXT NOT NULL DEFAULT 'article';
ALTER TABLE notes ADD COLUMN IF NOT EXISTS portfolio_project_key TEXT;
ALTER TABLE notes ADD COLUMN IF NOT EXISTS portfolio_metadata JSONB NOT NULL DEFAULT '{}';
ALTER TABLE notes ADD COLUMN IF NOT EXISTS user_id TEXT REFERENCES users(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_notes_user ON notes(user_id);
CREATE INDEX IF NOT EXISTS idx_notes_parent ON notes(parent_id);
CREATE INDEX IF NOT EXISTS idx_notes_sort ON notes(sort_order);
CREATE INDEX IF NOT EXISTS idx_notes_published ON notes(is_published, published_at DESC);
DROP INDEX IF EXISTS idx_notes_slug_unique;
CREATE UNIQUE INDEX IF NOT EXISTS idx_notes_user_slug_unique ON notes(COALESCE(user_id, ''), LOWER(slug)) WHERE slug IS NOT NULL;
DROP INDEX IF EXISTS idx_notes_portfolio_project;
CREATE UNIQUE INDEX IF NOT EXISTS idx_notes_user_portfolio_project ON notes(COALESCE(user_id, ''), LOWER(portfolio_project_key)) WHERE portfolio_project_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS note_publications (
  note_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
  snapshot_json JSONB NOT NULL,
  source_fingerprint TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS portfolio_publication_paths (
  username TEXT NOT NULL DEFAULT '',
  slug TEXT NOT NULL,
  note_id TEXT NOT NULL REFERENCES note_publications(note_id) ON DELETE CASCADE,
  is_canonical BOOLEAN NOT NULL DEFAULT TRUE
);
ALTER TABLE portfolio_publication_paths ADD COLUMN IF NOT EXISTS username TEXT NOT NULL DEFAULT '';
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'portfolio_publication_paths'::regclass
      AND conname = 'portfolio_publication_paths_pkey'
  ) THEN
    ALTER TABLE portfolio_publication_paths DROP CONSTRAINT portfolio_publication_paths_pkey;
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS idx_publication_user_slug ON portfolio_publication_paths(LOWER(username), LOWER(slug));
CREATE INDEX IF NOT EXISTS idx_publication_slug_lower ON portfolio_publication_paths(LOWER(slug));
CREATE UNIQUE INDEX IF NOT EXISTS idx_publication_canonical_path ON portfolio_publication_paths(note_id) WHERE is_canonical = TRUE;

CREATE TABLE IF NOT EXISTS note_publication_inclusions (
  parent_id TEXT NOT NULL REFERENCES note_publications(note_id) ON DELETE CASCADE,
  child_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  source_updated_at TIMESTAMPTZ NOT NULL,
  assets_fingerprint TEXT NOT NULL,
  snapshot_json JSONB NOT NULL,
  PRIMARY KEY (parent_id, child_id)
);

CREATE TABLE IF NOT EXISTS note_publication_inclusion_images (
  parent_id TEXT NOT NULL,
  child_id TEXT NOT NULL,
  image_id TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  image_data BYTEA NOT NULL,
  PRIMARY KEY (parent_id, child_id, image_id),
  FOREIGN KEY (parent_id, child_id) REFERENCES note_publication_inclusions(parent_id, child_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS note_project_outlines (
  root_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
  draft_revision INTEGER NOT NULL DEFAULT 0,
  published_draft_revision INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS note_project_pages (
  stage TEXT NOT NULL CHECK (stage IN ('draft', 'published')),
  root_id TEXT NOT NULL REFERENCES note_project_outlines(root_id) ON DELETE CASCADE,
  child_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  parent_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  visibility TEXT NOT NULL CHECK (visibility IN ('show', 'link')),
  CHECK (child_id <> root_id AND child_id <> parent_id),
  PRIMARY KEY (stage, child_id),
  UNIQUE (stage, root_id, parent_id, position)
);
CREATE INDEX IF NOT EXISTS idx_note_project_pages_parent ON note_project_pages(parent_id);

CREATE TABLE IF NOT EXISTS note_image_assets (
  id TEXT PRIMARY KEY,
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png','image/jpeg','image/webp','image/gif')),
  filename TEXT NOT NULL,
  image_data BYTEA NOT NULL CHECK (octet_length(image_data) BETWEEN 1 AND 5242880),
  source_url TEXT,
  attribution TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_note_image_assets_note ON note_image_assets(note_id);

CREATE TABLE IF NOT EXISTS note_stars (
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  voter_key TEXT NOT NULL,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (note_id, voter_key)
);
CREATE INDEX IF NOT EXISTS idx_note_stars_note_created ON note_stars(note_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_note_stars_created ON note_stars(created_at DESC);
`;
