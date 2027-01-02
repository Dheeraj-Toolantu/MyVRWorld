-- Photos and short videos shared by players. The files are in DATA_DIR/media, named after the id.
CREATE TABLE moments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('photo','video')),
  -- uploading: waiting for the video. hidden: reported, waiting for staff. removed: by staff. deleted: by the author while a report was open.
  state text NOT NULL CHECK (state IN ('uploading','live','hidden','removed','deleted')),
  audience text NOT NULL CHECK (audience IN ('me','friends','everyone')),
  caption text NOT NULL DEFAULT '',
  theme date,
  width int NOT NULL, height int NOT NULL, seconds real, video_type text, bytes int NOT NULL,
  place text, x real, z real, lat double precision, lon double precision,
  reviewed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  state_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX moments_feed ON moments(created_at DESC, id) WHERE state='live';
CREATE INDEX moments_author ON moments(user_id, created_at DESC);
CREATE INDEX moments_place ON moments(lat, lon) WHERE lat IS NOT NULL;
CREATE TABLE moment_reactions (
  moment_id uuid NOT NULL REFERENCES moments(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL, PRIMARY KEY (moment_id, user_id)
);
CREATE TABLE moment_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  moment_id uuid NOT NULL REFERENCES moments(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX moment_comments_by ON moment_comments(moment_id, created_at);
ALTER TABLE moderation_reports ADD COLUMN moment_id uuid REFERENCES moments(id) ON DELETE SET NULL;
ALTER TABLE moderation_actions ADD COLUMN moment_id uuid REFERENCES moments(id) ON DELETE SET NULL;
ALTER TABLE moderation_actions DROP CONSTRAINT moderation_actions_action_check;
ALTER TABLE moderation_actions ADD CONSTRAINT moderation_actions_action_check CHECK (action IN ('warning','chat_restriction','suspension','ban','lift','remove_face','remove_moment'));
