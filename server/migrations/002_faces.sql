-- A face made from a player's own photo. Only present when the player chose to store or share it; otherwise it stays on their device.
CREATE TABLE player_faces (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  pack jsonb NOT NULL,
  audience text NOT NULL CHECK (audience IN ('me','friends','everyone')),
  version text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE moderation_actions DROP CONSTRAINT moderation_actions_action_check;
ALTER TABLE moderation_actions ADD CONSTRAINT moderation_actions_action_check CHECK (action IN ('warning','chat_restriction','suspension','ban','lift','remove_face'));
