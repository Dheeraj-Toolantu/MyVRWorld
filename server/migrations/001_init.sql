-- VirtualVerse core schema (PRD section 14.1)
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  recovery_hash text NOT NULL,
  display_name text NOT NULL,
  age_band text NOT NULL CHECK (age_band IN ('teen','adult')),
  role text NOT NULL DEFAULT 'player' CHECK (role IN ('player','moderator','admin')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','banned','deleted')),
  suspended_until timestamptz,
  chat_restricted_until timestamptz,
  privacy_settings jsonb NOT NULL DEFAULT '{}',
  settings jsonb NOT NULL DEFAULT '{}',
  terms_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz
);
CREATE UNIQUE INDEX users_display_name ON users (lower(display_name));

CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  previous_hash text,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX sessions_previous ON sessions (previous_hash);

CREATE TABLE player_profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  level int NOT NULL DEFAULT 1,
  xp int NOT NULL DEFAULT 0 CHECK (xp >= 0),
  reputation int NOT NULL DEFAULT 0,
  last_safe_spawn jsonb,
  waypoint jsonb
);
CREATE TABLE avatars (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  appearance_json jsonb NOT NULL,
  equipped_item_ids jsonb NOT NULL DEFAULT '{}',
  created boolean NOT NULL DEFAULT false
);

-- Wallet balances can only move through ledger_entries.
CREATE TABLE wallets (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  earned_balance bigint NOT NULL DEFAULT 0 CONSTRAINT wallet_non_negative CHECK (earned_balance >= 0),
  premium_balance bigint NOT NULL DEFAULT 0 CONSTRAINT premium_disabled CHECK (premium_balance = 0),
  version int NOT NULL DEFAULT 0
);
CREATE TABLE ledger_entries (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  currency text NOT NULL DEFAULT 'VC' CHECK (currency = 'VC'),
  amount_delta bigint NOT NULL CHECK (amount_delta <> 0),
  balance_after bigint NOT NULL DEFAULT 0,
  reason text NOT NULL,
  reference_id text,
  idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX ledger_user ON ledger_entries (user_id, id DESC);
CREATE INDEX ledger_time ON ledger_entries (created_at);

CREATE FUNCTION ledger_apply() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE wallets SET earned_balance = earned_balance + NEW.amount_delta, version = version + 1
    WHERE user_id = NEW.user_id RETURNING earned_balance INTO NEW.balance_after;
  IF NOT FOUND THEN RAISE EXCEPTION 'wallet missing for %', NEW.user_id; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ledger_apply BEFORE INSERT ON ledger_entries FOR EACH ROW EXECUTE FUNCTION ledger_apply();
CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER ledger_immutable BEFORE UPDATE OR DELETE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE FUNCTION wallet_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.earned_balance <> OLD.earned_balance OR NEW.premium_balance <> OLD.premium_balance) AND pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'wallet balances change only through ledger_entries';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wallet_guard BEFORE UPDATE ON wallets FOR EACH ROW EXECUTE FUNCTION wallet_guard();

CREATE TABLE idempotency_keys (
  user_id uuid NOT NULL,
  key text NOT NULL,
  fingerprint text NOT NULL,
  response jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);

CREATE TABLE catalogue_items (
  id text PRIMARY KEY,
  category text NOT NULL,
  name text NOT NULL,
  price int NOT NULL CHECK (price >= 0),
  currency text NOT NULL DEFAULT 'VC' CHECK (currency = 'VC'),
  asset_id text NOT NULL,
  availability text NOT NULL DEFAULT 'available' CHECK (availability IN ('available','unavailable','reward')),
  min_level int NOT NULL DEFAULT 1,
  collection text NOT NULL DEFAULT '',
  metadata jsonb NOT NULL DEFAULT '{}',
  sort int NOT NULL DEFAULT 0
);
CREATE TABLE inventory_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  catalogue_item_id text NOT NULL REFERENCES catalogue_items(id),
  acquired_at timestamptz NOT NULL DEFAULT now(),
  equipped_slot text,
  favourite boolean NOT NULL DEFAULT false,
  placed_property_id text
);
CREATE INDEX inventory_user ON inventory_items (user_id);
CREATE UNIQUE INDEX inventory_one_per_slot ON inventory_items (user_id, equipped_slot) WHERE equipped_slot IS NOT NULL;

CREATE TABLE properties (
  id text PRIMARY KEY,
  plot_id text NOT NULL,
  property_type text NOT NULL,
  name text NOT NULL,
  location jsonb NOT NULL,
  status text NOT NULL DEFAULT 'available' CHECK (status IN ('available','owned','leased','held')),
  catalogue_price int NOT NULL CHECK (catalogue_price >= 0),
  rent_per_day int NOT NULL DEFAULT 0,
  min_level int NOT NULL DEFAULT 1,
  permitted_use text NOT NULL,
  shell text,
  building jsonb,
  visitor_policy text NOT NULL DEFAULT 'private' CHECK (visitor_policy IN ('private','friends','public')),
  starter boolean NOT NULL DEFAULT false
);
CREATE TABLE property_ownerships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id text NOT NULL REFERENCES properties(id),
  owner_id uuid NOT NULL REFERENCES users(id),
  acquired_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended'))
);
CREATE UNIQUE INDEX one_active_owner ON property_ownerships (property_id) WHERE status = 'active';
CREATE INDEX ownership_owner ON property_ownerships (owner_id) WHERE status = 'active';
CREATE TABLE property_layouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id text NOT NULL REFERENCES properties(id),
  version int NOT NULL,
  layout_json jsonb NOT NULL,
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (property_id, version)
);

CREATE TABLE vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  catalogue_vehicle_id text NOT NULL REFERENCES catalogue_items(id),
  owner_id uuid REFERENCES users(id),
  condition int NOT NULL DEFAULT 100,
  garage_id text NOT NULL DEFAULT 'auto-mile',
  status text NOT NULL DEFAULT 'stored' CHECK (status IN ('stored','out')),
  customisation jsonb NOT NULL DEFAULT '{}',
  fleet_no int
);
CREATE INDEX vehicles_owner ON vehicles (owner_id);
CREATE TABLE rentals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_type text NOT NULL CHECK (asset_type IN ('vehicle','property')),
  asset_id text NOT NULL,
  renter_id uuid NOT NULL REFERENCES users(id),
  start_at timestamptz NOT NULL DEFAULT now(),
  end_at timestamptz NOT NULL,
  fee int NOT NULL,
  deposit int NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','returned','expired','cancelled'))
);
CREATE UNIQUE INDEX one_active_rental ON rentals (asset_type, asset_id) WHERE status = 'active';
CREATE TABLE cab_trips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  destination text NOT NULL,
  cab_class text NOT NULL,
  fare int NOT NULL,
  charged int,
  status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE TABLE mission_progress (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mission_id text NOT NULL,
  period text NOT NULL DEFAULT 'once',
  progress_json jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed','claimed')),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  PRIMARY KEY (user_id, mission_id, period)
);
CREATE TABLE player_stats (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stat text NOT NULL,
  value bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, stat)
);
CREATE TABLE discoveries (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  ref text NOT NULL,
  PRIMARY KEY (user_id, kind, ref)
);
CREATE TABLE achievements (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  achievement_id text NOT NULL,
  unlocked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, achievement_id)
);

CREATE TABLE friendships (
  requester_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('pending','accepted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (requester_id, recipient_id),
  CHECK (requester_id <> recipient_id)
);
CREATE UNIQUE INDEX friendship_pair ON friendships (LEAST(requester_id, recipient_id), GREATEST(requester_id, recipient_id));
CREATE TABLE friend_favourites (user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, friend_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (user_id, friend_id));
CREATE TABLE blocks (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('block','mute')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, target_id, kind)
);
CREATE TABLE invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('home','party','event')),
  target text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE direct_messages (
  id bigserial PRIMARY KEY,
  from_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX dm_pair ON direct_messages (LEAST(from_id, to_id), GREATEST(from_id, to_id), id DESC);

CREATE TABLE moderation_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NOT NULL REFERENCES users(id),
  target_id uuid NOT NULL REFERENCES users(id),
  category text NOT NULL,
  description text NOT NULL DEFAULT '',
  context jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','actioned','dismissed')),
  handled_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE moderation_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  moderator_id uuid NOT NULL,
  target_id uuid NOT NULL REFERENCES users(id),
  action text NOT NULL CHECK (action IN ('warning','chat_restriction','suspension','ban','lift')),
  reason text NOT NULL,
  report_id uuid,
  expires_at timestamptz,
  acknowledged boolean NOT NULL DEFAULT false,
  appeal text,
  appeal_status text CHECK (appeal_status IN ('open','upheld','overturned')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  actor_id uuid,
  kind text NOT NULL,
  entity text,
  details jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_kind ON audit_log (kind, id DESC);
CREATE TRIGGER audit_immutable BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TABLE businesses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id),
  property_id text NOT NULL REFERENCES properties(id),
  template text NOT NULL,
  name text NOT NULL,
  color text NOT NULL DEFAULT '#3f6f8f',
  is_open boolean NOT NULL DEFAULT true,
  open_hour int NOT NULL DEFAULT 0 CHECK (open_hour BETWEEN 0 AND 23),
  close_hour int NOT NULL DEFAULT 24 CHECK (close_hour BETWEEN 1 AND 24),
  price_pct int NOT NULL DEFAULT 100 CHECK (price_pct BETWEEN 80 AND 130),
  staff int NOT NULL DEFAULT 0 CHECK (staff BETWEEN 0 AND 3),
  stock int NOT NULL DEFAULT 0 CHECK (stock BETWEEN 0 AND 200),
  reputation int NOT NULL DEFAULT 50 CHECK (reputation BETWEEN 0 AND 100),
  till int NOT NULL DEFAULT 0,
  revenue bigint NOT NULL DEFAULT 0,
  expenses bigint NOT NULL DEFAULT 0,
  sold bigint NOT NULL DEFAULT 0,
  visitors bigint NOT NULL DEFAULT 0,
  settled_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id), UNIQUE (property_id)
);
CREATE TABLE community_projects (id text PRIMARY KEY, raised bigint NOT NULL DEFAULT 0, completed_at timestamptz);
CREATE TABLE client_events (id bigserial PRIMARY KEY, kind text NOT NULL, details jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
