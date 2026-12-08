-- Alliance: Asynchronous Social-Deduction Wargame
-- Step 1: Initial Schema, RLS Fog-of-War, Atomic RPCs, Realtime, and pg_cron

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

GRANT USAGE ON SCHEMA cron TO postgres;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA cron TO postgres;

-- 1. ROOMS (Match settings & lifecycle)
CREATE TABLE public.rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_code TEXT UNIQUE NOT NULL,
  host_user_id UUID NOT NULL REFERENCES auth.users(id),
  status TEXT NOT NULL DEFAULT 'LOBBY' CHECK (status IN ('LOBBY', 'ACTIVE', 'COMPLETED')),
  grid_size INT NOT NULL DEFAULT 12 CHECK (grid_size BETWEEN 6 AND 25),
  max_players INT NOT NULL DEFAULT 10 CHECK (max_players BETWEEN 4 AND 20),
  min_spawn_dist INT NOT NULL DEFAULT 2 CHECK (min_spawn_dist BETWEEN 1 AND 5),
  tick_interval_hours INT NOT NULL DEFAULT 24 CHECK (tick_interval_hours IN (12, 17, 24)),
  tick_anchor_time TEXT NOT NULL DEFAULT '22:00',
  tick_timezone TEXT NOT NULL DEFAULT 'UTC',
  next_tick_at TIMESTAMPTZ,
  max_range_upgrades INT NOT NULL DEFAULT 2 CHECK (max_range_upgrades BETWEEN 0 AND 5),
  jury_immediate BOOLEAN NOT NULL DEFAULT FALSE,
  jury_tally_visible BOOLEAN NOT NULL DEFAULT TRUE,
  spectator_hp_visible BOOLEAN NOT NULL DEFAULT FALSE,
  discord_webhook_url TEXT,
  winner_player_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. PUBLIC PLAYER STATE (Visible to everyone in the room / spectators)
CREATE TABLE public.room_players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id),
  display_name TEXT NOT NULL,
  flag_code TEXT NOT NULL DEFAULT 'UN',
  x INT,
  y INT,
  status TEXT NOT NULL DEFAULT 'ALIVE' CHECK (status IN ('ALIVE', 'DEAD')),
  is_ready BOOLEAN NOT NULL DEFAULT FALSE,
  is_kicked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (room_id, user_id),
  UNIQUE (room_id, display_name)
);

-- Only ALIVE players block tile occupancy; DEAD tombstones remain at their death coordinates
CREATE UNIQUE INDEX idx_room_players_alive_coords
  ON public.room_players (room_id, x, y)
  WHERE status = 'ALIVE' AND x IS NOT NULL AND y IS NOT NULL;

CREATE INDEX idx_room_players_user_id ON public.room_players (user_id);

-- 3. PRIVATE FOG-OF-WAR SECRETS (Locked via RLS to own user_id until COMPLETED)
CREATE TABLE public.room_player_secrets (
  player_id UUID PRIMARY KEY REFERENCES public.room_players(id) ON DELETE CASCADE,
  room_id UUID NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id),
  hp INT NOT NULL DEFAULT 3,
  ap INT NOT NULL DEFAULT 0,
  range_radius INT NOT NULL DEFAULT 1,
  range_upgrades_used INT NOT NULL DEFAULT 0,
  jury_ap_awarded INT NOT NULL DEFAULT 0
);

CREATE INDEX idx_room_player_secrets_room_user ON public.room_player_secrets (room_id, user_id);

-- 4. GUEST SEAT RECOVERY PINS (Never directly readable from client)
CREATE TABLE public.player_pins (
  player_id UUID PRIMARY KEY REFERENCES public.room_players(id) ON DELETE CASCADE,
  room_id UUID NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  pin_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. JURY VOTES (1 active vote per DEAD player)
CREATE TABLE public.jury_votes (
  room_id UUID NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  juror_player_id UUID NOT NULL REFERENCES public.room_players(id) ON DELETE CASCADE,
  target_player_id UUID NOT NULL REFERENCES public.room_players(id) ON DELETE CASCADE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, juror_player_id)
);

-- 6. MUTUAL WORLD PEACE VOTES (Unanimous draw condition)
CREATE TABLE public.peace_votes (
  room_id UUID NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES public.room_players(id) ON DELETE CASCADE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, player_id)
);

-- 7. AUDIT & EVENT LOG (Powers live public feed, private receipts, and post-game full reveal)
CREATE TABLE public.events_log (
  id BIGSERIAL PRIMARY KEY,
  room_id UUID NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (
    event_type IN ('START', 'MOVE', 'ATTACK', 'KILL', 'TRANSFER', 'UPGRADE', 'TICK', 'JURY', 'VICTORY', 'DRAW')
  ),
  actor_player_id UUID REFERENCES public.room_players(id) ON DELETE SET NULL,
  target_player_id UUID REFERENCES public.room_players(id) ON DELETE SET NULL,
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_events_log_room_id ON public.events_log (room_id, id DESC);

-- ============================================================================
-- ROW LEVEL SECURITY & ACCESS CONTROL
-- ============================================================================

ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_players ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_player_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.player_pins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jury_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.peace_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events_log ENABLE ROW LEVEL SECURITY;

-- Disable all direct writes from client roles; all mutations go through SECURITY DEFINER RPCs
REVOKE INSERT, UPDATE, DELETE ON
  public.rooms,
  public.room_players,
  public.room_player_secrets,
  public.player_pins,
  public.jury_votes,
  public.peace_votes,
  public.events_log
FROM authenticated, anon;

-- Rooms: public metadata readable for join links, dashboards, and spectating
CREATE POLICY "Rooms are readable"
  ON public.rooms FOR SELECT
  USING (true);

-- Room players: public coordinates, names, flags, ready, and ALIVE/DEAD status
CREATE POLICY "Room players are readable"
  ON public.room_players FOR SELECT
  USING (true);

-- Secrets: strict Fog of War until COMPLETED
CREATE POLICY "Read own secrets or post-game reveal"
  ON public.room_player_secrets FOR SELECT
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.rooms r
      WHERE r.id = room_player_secrets.room_id AND r.status = 'COMPLETED'
    )
  );

-- Player pins: zero direct client access (no SELECT policy)

-- Jury votes: juror sees own vote; everyone sees all ballots once COMPLETED
CREATE POLICY "Read own jury vote or post-game reveal"
  ON public.jury_votes FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.room_players p
      WHERE p.id = jury_votes.juror_player_id AND p.user_id = auth.uid()
    )
    OR EXISTS (
      SELECT 1 FROM public.rooms r
      WHERE r.id = jury_votes.room_id AND r.status = 'COMPLETED'
    )
  );

-- Peace votes: readable in room
CREATE POLICY "Peace votes are readable"
  ON public.peace_votes FOR SELECT
  USING (true);

-- Events log: public events, own actor/target receipts, or full post-game reveal
CREATE POLICY "Read public, own, or post-game events"
  ON public.events_log FOR SELECT
  USING (
    is_public = TRUE
    OR EXISTS (
      SELECT 1 FROM public.room_players p
      WHERE p.user_id = auth.uid()
        AND p.id IN (events_log.actor_player_id, events_log.target_player_id)
    )
    OR EXISTS (
      SELECT 1 FROM public.rooms r
      WHERE r.id = events_log.room_id AND r.status = 'COMPLETED'
    )
  );

-- ============================================================================
-- REALTIME PUBLICATION
-- ============================================================================

ALTER TABLE public.rooms REPLICA IDENTITY FULL;
ALTER TABLE public.room_players REPLICA IDENTITY FULL;
ALTER TABLE public.room_player_secrets REPLICA IDENTITY FULL;
ALTER TABLE public.peace_votes REPLICA IDENTITY FULL;
ALTER TABLE public.events_log REPLICA IDENTITY FULL;

ALTER PUBLICATION supabase_realtime ADD TABLE
  public.rooms,
  public.room_players,
  public.room_player_secrets,
  public.peace_votes,
  public.events_log;

-- ============================================================================
-- HELPER & ATOMIC GAMEPLAY RPCs
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_server_time()
RETURNS TIMESTAMPTZ
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT now();
$$;

CREATE OR REPLACE FUNCTION public.generate_room_code()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_chars TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code TEXT;
  v_i INT;
BEGIN
  LOOP
    v_code := '';
    FOR v_i IN 1..6 LOOP
      v_code := v_code || substr(v_chars, 1 + floor(random() * length(v_chars))::INT, 1);
    END LOOP;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.rooms WHERE room_code = v_code);
  END LOOP;
  RETURN v_code;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_room(
  p_display_name TEXT,
  p_flag_code TEXT DEFAULT 'UN',
  p_grid_size INT DEFAULT 12,
  p_max_players INT DEFAULT 10,
  p_tick_interval_hours INT DEFAULT 24,
  p_tick_anchor_time TEXT DEFAULT '22:00',
  p_tick_timezone TEXT DEFAULT 'UTC',
  p_max_range_upgrades INT DEFAULT 2,
  p_jury_immediate BOOLEAN DEFAULT FALSE,
  p_pin TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_name TEXT := trim(p_display_name);
  v_code TEXT;
  v_room_id UUID;
  v_player_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF length(v_name) < 1 OR length(v_name) > 24 THEN
    RAISE EXCEPTION 'Display name must be between 1 and 24 characters';
  END IF;
  IF p_pin IS NOT NULL AND p_pin !~ '^\d{4}$' THEN
    RAISE EXCEPTION 'PIN must be exactly 4 digits';
  END IF;

  v_code := public.generate_room_code();

  INSERT INTO public.rooms (
    room_code,
    host_user_id,
    grid_size,
    max_players,
    tick_interval_hours,
    tick_anchor_time,
    tick_timezone,
    max_range_upgrades,
    jury_immediate
  )
  VALUES (
    v_code,
    v_uid,
    p_grid_size,
    p_max_players,
    p_tick_interval_hours,
    COALESCE(NULLIF(trim(p_tick_anchor_time), ''), '22:00'),
    COALESCE(NULLIF(trim(p_tick_timezone), ''), 'UTC'),
    p_max_range_upgrades,
    p_jury_immediate
  )
  RETURNING id INTO v_room_id;

  INSERT INTO public.room_players (room_id, user_id, display_name, flag_code, is_ready)
  VALUES (v_room_id, v_uid, v_name, COALESCE(NULLIF(trim(p_flag_code), ''), 'UN'), TRUE)
  RETURNING id INTO v_player_id;

  INSERT INTO public.room_player_secrets (player_id, room_id, user_id)
  VALUES (v_player_id, v_room_id, v_uid);

  IF p_pin IS NOT NULL THEN
    INSERT INTO public.player_pins (player_id, room_id, pin_hash)
    VALUES (v_player_id, v_room_id, extensions.crypt(p_pin, extensions.gen_salt('bf')));
  END IF;

  RETURN jsonb_build_object(
    'room_id', v_room_id,
    'room_code', v_code,
    'player_id', v_player_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.join_room(
  p_room_code TEXT,
  p_display_name TEXT,
  p_flag_code TEXT DEFAULT 'UN',
  p_pin TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_code TEXT := upper(trim(p_room_code));
  v_name TEXT := trim(p_display_name);
  v_room public.rooms%ROWTYPE;
  v_existing public.room_players%ROWTYPE;
  v_player_id UUID;
  v_count INT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF length(v_name) < 1 OR length(v_name) > 24 THEN
    RAISE EXCEPTION 'Display name must be between 1 and 24 characters';
  END IF;
  IF p_pin IS NOT NULL AND p_pin !~ '^\d{4}$' THEN
    RAISE EXCEPTION 'PIN must be exactly 4 digits';
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE room_code = v_code FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Room not found';
  END IF;

  SELECT * INTO v_existing FROM public.room_players
  WHERE room_id = v_room.id AND user_id = v_uid;

  IF FOUND THEN
    IF v_existing.is_kicked THEN
      RAISE EXCEPTION 'You were removed from this lobby by the host';
    END IF;
    RETURN jsonb_build_object(
      'room_id', v_room.id,
      'room_code', v_room.room_code,
      'player_id', v_existing.id,
      'already_joined', true
    );
  END IF;

  IF v_room.status <> 'LOBBY' THEN
    RAISE EXCEPTION 'Game already started. Reclaim an existing seat or spectate.';
  END IF;

  SELECT COUNT(*) INTO v_count FROM public.room_players
  WHERE room_id = v_room.id AND is_kicked = FALSE;
  IF v_count >= v_room.max_players THEN
    RAISE EXCEPTION 'Room is full';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.room_players
    WHERE room_id = v_room.id AND is_kicked = FALSE AND lower(display_name) = lower(v_name)
  ) THEN
    RAISE EXCEPTION 'Display name is already taken in this room';
  END IF;

  INSERT INTO public.room_players (room_id, user_id, display_name, flag_code)
  VALUES (v_room.id, v_uid, v_name, COALESCE(NULLIF(trim(p_flag_code), ''), 'UN'))
  RETURNING id INTO v_player_id;

  INSERT INTO public.room_player_secrets (player_id, room_id, user_id)
  VALUES (v_player_id, v_room.id, v_uid);

  IF p_pin IS NOT NULL THEN
    INSERT INTO public.player_pins (player_id, room_id, pin_hash)
    VALUES (v_player_id, v_room.id, extensions.crypt(p_pin, extensions.gen_salt('bf')));
  END IF;

  RETURN jsonb_build_object(
    'room_id', v_room.id,
    'room_code', v_room.room_code,
    'player_id', v_player_id,
    'already_joined', false
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.reclaim_guest_seat(
  p_room_code TEXT,
  p_display_name TEXT,
  p_pin TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_code TEXT := upper(trim(p_room_code));
  v_name TEXT := trim(p_display_name);
  v_room public.rooms%ROWTYPE;
  v_player public.room_players%ROWTYPE;
  v_pin_row public.player_pins%ROWTYPE;
  v_old_uid UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE room_code = v_code FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Room not found';
  END IF;

  SELECT * INTO v_player FROM public.room_players
  WHERE room_id = v_room.id AND lower(display_name) = lower(v_name)
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No matching seat found for that display name';
  END IF;

  SELECT * INTO v_pin_row FROM public.player_pins WHERE player_id = v_player.id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This seat does not have a guest PIN configured';
  END IF;

  IF extensions.crypt(p_pin, v_pin_row.pin_hash) <> v_pin_row.pin_hash THEN
    RAISE EXCEPTION 'Invalid PIN';
  END IF;

  v_old_uid := v_player.user_id;

  IF v_old_uid <> v_uid THEN
    -- Ensure new session doesn't already occupy another seat in this room
    IF EXISTS (
      SELECT 1 FROM public.room_players
      WHERE room_id = v_room.id AND user_id = v_uid AND id <> v_player.id
    ) THEN
      RAISE EXCEPTION 'Current session already holds another seat in this room';
    END IF;

    UPDATE public.room_players SET user_id = v_uid WHERE id = v_player.id;
    UPDATE public.room_player_secrets SET user_id = v_uid WHERE player_id = v_player.id;

    IF v_room.host_user_id = v_old_uid THEN
      UPDATE public.rooms SET host_user_id = v_uid WHERE id = v_room.id;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'room_id', v_room.id,
    'room_code', v_room.room_code,
    'player_id', v_player.id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.update_lobby_profile(
  p_room_id UUID,
  p_display_name TEXT DEFAULT NULL,
  p_flag_code TEXT DEFAULT NULL,
  p_is_ready BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_room public.rooms%ROWTYPE;
  v_player public.room_players%ROWTYPE;
  v_name TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id;
  IF NOT FOUND OR v_room.status <> 'LOBBY' THEN
    RAISE EXCEPTION 'Lobby updates are only allowed before game start';
  END IF;

  SELECT * INTO v_player FROM public.room_players
  WHERE room_id = p_room_id AND user_id = v_uid
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Player seat not found';
  END IF;

  v_name := COALESCE(NULLIF(trim(p_display_name), ''), v_player.display_name);
  IF length(v_name) < 1 OR length(v_name) > 24 THEN
    RAISE EXCEPTION 'Display name must be between 1 and 24 characters';
  END IF;

  IF v_name <> v_player.display_name AND EXISTS (
    SELECT 1 FROM public.room_players
    WHERE room_id = p_room_id AND lower(display_name) = lower(v_name) AND id <> v_player.id
  ) THEN
    RAISE EXCEPTION 'Display name is already taken';
  END IF;

  UPDATE public.room_players
  SET
    display_name = v_name,
    flag_code = COALESCE(NULLIF(trim(p_flag_code), ''), flag_code),
    is_ready = COALESCE(p_is_ready, is_ready)
  WHERE id = v_player.id;

  RETURN jsonb_build_object('success', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.update_room_settings(
  p_room_id UUID,
  p_grid_size INT DEFAULT NULL,
  p_max_players INT DEFAULT NULL,
  p_min_spawn_dist INT DEFAULT NULL,
  p_tick_interval_hours INT DEFAULT NULL,
  p_tick_anchor_time TEXT DEFAULT NULL,
  p_tick_timezone TEXT DEFAULT NULL,
  p_max_range_upgrades INT DEFAULT NULL,
  p_jury_immediate BOOLEAN DEFAULT NULL,
  p_jury_tally_visible BOOLEAN DEFAULT NULL,
  p_spectator_hp_visible BOOLEAN DEFAULT NULL,
  p_discord_webhook_url TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_room public.rooms%ROWTYPE;
  v_player_count INT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Room not found';
  END IF;
  IF v_room.host_user_id <> v_uid THEN
    RAISE EXCEPTION 'Only the host can update room settings';
  END IF;

  -- Webhook & spectator toggles can be updated in LOBBY or ACTIVE; structural rules only in LOBBY
  IF v_room.status <> 'LOBBY' AND (
    p_grid_size IS NOT NULL OR p_max_players IS NOT NULL OR p_min_spawn_dist IS NOT NULL
    OR p_tick_interval_hours IS NOT NULL OR p_max_range_upgrades IS NOT NULL OR p_jury_immediate IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Core match rules cannot be modified once the game has started';
  END IF;

  IF p_max_players IS NOT NULL THEN
    SELECT COUNT(*) INTO v_player_count FROM public.room_players WHERE room_id = p_room_id;
    IF p_max_players < v_player_count THEN
      RAISE EXCEPTION 'Max players cannot be lower than current player count (%)', v_player_count;
    END IF;
  END IF;

  UPDATE public.rooms
  SET
    grid_size = COALESCE(p_grid_size, grid_size),
    max_players = COALESCE(p_max_players, max_players),
    min_spawn_dist = COALESCE(p_min_spawn_dist, min_spawn_dist),
    tick_interval_hours = COALESCE(p_tick_interval_hours, tick_interval_hours),
    tick_anchor_time = COALESCE(NULLIF(trim(p_tick_anchor_time), ''), tick_anchor_time),
    tick_timezone = COALESCE(NULLIF(trim(p_tick_timezone), ''), tick_timezone),
    max_range_upgrades = COALESCE(p_max_range_upgrades, max_range_upgrades),
    jury_immediate = COALESCE(p_jury_immediate, jury_immediate),
    jury_tally_visible = COALESCE(p_jury_tally_visible, jury_tally_visible),
    spectator_hp_visible = COALESCE(p_spectator_hp_visible, spectator_hp_visible),
    discord_webhook_url = CASE
      WHEN p_discord_webhook_url IS NULL THEN discord_webhook_url
      ELSE NULLIF(trim(p_discord_webhook_url), '')
    END
  WHERE id = p_room_id;

  RETURN jsonb_build_object('success', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.kick_player(p_room_id UUID, p_player_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_room public.rooms%ROWTYPE;
  v_target public.room_players%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND OR v_room.host_user_id <> v_uid THEN
    RAISE EXCEPTION 'Only the host can kick players';
  END IF;
  IF v_room.status <> 'LOBBY' THEN
    RAISE EXCEPTION 'Players can only be kicked in the lobby';
  END IF;

  SELECT * INTO v_target FROM public.room_players
  WHERE id = p_player_id AND room_id = p_room_id AND is_kicked = FALSE
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Player not found';
  END IF;
  IF v_target.user_id = v_uid THEN
    RAISE EXCEPTION 'Host cannot kick themselves';
  END IF;

  UPDATE public.room_players
  SET is_kicked = TRUE, is_ready = FALSE
  WHERE id = p_player_id;

  RETURN jsonb_build_object('success', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.start_game(
  p_room_id UUID,
  p_first_tick_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_room public.rooms%ROWTYPE;
  v_player RECORD;
  v_placed_x INT[] := ARRAY[]::INT[];
  v_placed_y INT[] := ARRAY[]::INT[];
  v_cand_x INT;
  v_cand_y INT;
  v_ok BOOLEAN;
  v_attempt INT;
  v_i INT;
  v_dist INT;
  v_player_count INT;
  v_next_tick TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Room not found';
  END IF;
  IF v_room.host_user_id <> v_uid THEN
    RAISE EXCEPTION 'Only the host can start the game';
  END IF;
  IF v_room.status <> 'LOBBY' THEN
    RAISE EXCEPTION 'Game has already started';
  END IF;

  SELECT COUNT(*) INTO v_player_count FROM public.room_players
  WHERE room_id = p_room_id AND is_kicked = FALSE;
  IF v_player_count < 2 THEN
    RAISE EXCEPTION 'At least 2 players are required to start';
  END IF;

  -- Assign procedural spawn coordinates enforcing Chebyshev >= min_spawn_dist when possible
  FOR v_player IN
    SELECT id FROM public.room_players
    WHERE room_id = p_room_id AND is_kicked = FALSE
    ORDER BY random()
    FOR UPDATE
  LOOP
    v_ok := FALSE;
    -- First pass: enforce min_spawn_dist
    FOR v_attempt IN 1..400 LOOP
      v_cand_x := floor(random() * v_room.grid_size)::INT;
      v_cand_y := floor(random() * v_room.grid_size)::INT;
      v_ok := TRUE;
      IF array_length(v_placed_x, 1) IS NOT NULL THEN
        FOR v_i IN 1..array_length(v_placed_x, 1) LOOP
          v_dist := GREATEST(ABS(v_cand_x - v_placed_x[v_i]), ABS(v_cand_y - v_placed_y[v_i]));
          IF v_dist < v_room.min_spawn_dist THEN
            v_ok := FALSE;
            EXIT;
          END IF;
        END LOOP;
      END IF;
      EXIT WHEN v_ok;
    END LOOP;

    -- Fallback pass: find any unoccupied tile if board density is too tight
    IF NOT v_ok THEN
      FOR v_cand_x IN 0..(v_room.grid_size - 1) LOOP
        FOR v_cand_y IN 0..(v_room.grid_size - 1) LOOP
          v_ok := TRUE;
          IF array_length(v_placed_x, 1) IS NOT NULL THEN
            FOR v_i IN 1..array_length(v_placed_x, 1) LOOP
              IF v_cand_x = v_placed_x[v_i] AND v_cand_y = v_placed_y[v_i] THEN
                v_ok := FALSE;
                EXIT;
              END IF;
            END LOOP;
          END IF;
          EXIT WHEN v_ok;
        END LOOP;
        EXIT WHEN v_ok;
      END LOOP;
    END IF;

    IF NOT v_ok THEN
      RAISE EXCEPTION 'Not enough tiles on grid to place all players';
    END IF;

    v_placed_x := array_append(v_placed_x, v_cand_x);
    v_placed_y := array_append(v_placed_y, v_cand_y);

    UPDATE public.room_players
    SET x = v_cand_x, y = v_cand_y, status = 'ALIVE'
    WHERE id = v_player.id;
  END LOOP;

  -- Reset secrets to guaranteed starting state (3 HP, 0 AP, Range 1)
  UPDATE public.room_player_secrets s
  SET hp = 3, ap = 0, range_radius = 1, range_upgrades_used = 0, jury_ap_awarded = 0
  FROM public.room_players p
  WHERE s.player_id = p.id AND p.room_id = p_room_id AND p.is_kicked = FALSE;

  IF p_first_tick_at IS NOT NULL AND p_first_tick_at > now() THEN
    v_next_tick := p_first_tick_at;
  ELSE
    v_next_tick := now() + (v_room.tick_interval_hours || ' hours')::INTERVAL;
  END IF;

  UPDATE public.rooms
  SET status = 'ACTIVE', next_tick_at = v_next_tick
  WHERE id = p_room_id;

  INSERT INTO public.events_log (room_id, event_type, is_public, metadata)
  VALUES (
    p_room_id,
    'START',
    TRUE,
    jsonb_build_object(
      'player_count', v_player_count,
      'grid_size', v_room.grid_size,
      'next_tick_at', v_next_tick
    )
  );

  RETURN jsonb_build_object('success', true, 'next_tick_at', v_next_tick);
END;
$$;

CREATE OR REPLACE FUNCTION public.move_player(
  p_room_id UUID,
  p_x INT,
  p_y INT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_room public.rooms%ROWTYPE;
  v_actor public.room_players%ROWTYPE;
  v_sec public.room_player_secrets%ROWTYPE;
  v_from_x INT;
  v_from_y INT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id;
  IF NOT FOUND OR v_room.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Match is not active';
  END IF;

  IF p_x < 0 OR p_x >= v_room.grid_size OR p_y < 0 OR p_y >= v_room.grid_size THEN
    RAISE EXCEPTION 'Target coordinates are outside the board';
  END IF;

  SELECT * INTO v_actor FROM public.room_players
  WHERE room_id = p_room_id AND user_id = v_uid
  FOR UPDATE;
  IF NOT FOUND OR v_actor.status <> 'ALIVE' THEN
    RAISE EXCEPTION 'Only ALIVE players can move';
  END IF;

  SELECT * INTO v_sec FROM public.room_player_secrets
  WHERE player_id = v_actor.id
  FOR UPDATE;

  IF v_sec.ap < 1 THEN
    RAISE EXCEPTION 'Insufficient AP (requires 1 AP)';
  END IF;

  IF (ABS(v_actor.x - p_x) + ABS(v_actor.y - p_y)) <> 1 THEN
    RAISE EXCEPTION 'Move must be orthogonally adjacent (1 tile)';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.room_players
    WHERE room_id = p_room_id AND status = 'ALIVE' AND x = p_x AND y = p_y
  ) THEN
    RAISE EXCEPTION 'Target tile is already occupied';
  END IF;

  v_from_x := v_actor.x;
  v_from_y := v_actor.y;

  UPDATE public.room_player_secrets SET ap = ap - 1 WHERE player_id = v_actor.id;
  UPDATE public.room_players SET x = p_x, y = p_y WHERE id = v_actor.id;

  INSERT INTO public.events_log (room_id, event_type, actor_player_id, is_public, metadata)
  VALUES (
    p_room_id,
    'MOVE',
    v_actor.id,
    TRUE,
    jsonb_build_object(
      'actor_name', v_actor.display_name,
      'from_x', v_from_x,
      'from_y', v_from_y,
      'to_x', p_x,
      'to_y', p_y
    )
  );

  RETURN jsonb_build_object('success', true, 'x', p_x, 'y', p_y);
END;
$$;

CREATE OR REPLACE FUNCTION public.attack_player(
  p_room_id UUID,
  p_target_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_room public.rooms%ROWTYPE;
  v_actor_id UUID;
  v_attacker public.room_players%ROWTYPE;
  v_target public.room_players%ROWTYPE;
  v_attacker_sec public.room_player_secrets%ROWTYPE;
  v_target_sec public.room_player_secrets%ROWTYPE;
  v_dist INT;
  v_alive_count INT;
  v_eliminated BOOLEAN;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND OR v_room.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Match is not active';
  END IF;

  SELECT id INTO v_actor_id FROM public.room_players
  WHERE room_id = p_room_id AND user_id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Player seat not found';
  END IF;
  IF v_actor_id = p_target_id THEN
    RAISE EXCEPTION 'You cannot attack yourself';
  END IF;

  -- Lock players in deterministic UUID order to prevent deadlocks
  PERFORM 1 FROM public.room_players
  WHERE room_id = p_room_id AND id IN (v_actor_id, p_target_id)
  ORDER BY id
  FOR UPDATE;

  PERFORM 1 FROM public.room_player_secrets
  WHERE room_id = p_room_id AND player_id IN (v_actor_id, p_target_id)
  ORDER BY player_id
  FOR UPDATE;

  SELECT * INTO v_attacker FROM public.room_players WHERE id = v_actor_id;
  SELECT * INTO v_target FROM public.room_players WHERE id = p_target_id AND room_id = p_room_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target player not found in room';
  END IF;
  IF v_attacker.status <> 'ALIVE' OR v_target.status <> 'ALIVE' THEN
    RAISE EXCEPTION 'Both attacker and target must be ALIVE';
  END IF;

  SELECT * INTO v_attacker_sec FROM public.room_player_secrets WHERE player_id = v_attacker.id;
  SELECT * INTO v_target_sec FROM public.room_player_secrets WHERE player_id = v_target.id;

  IF v_attacker_sec.ap < 1 THEN
    RAISE EXCEPTION 'Insufficient AP (requires 1 AP)';
  END IF;

  v_dist := GREATEST(ABS(v_attacker.x - v_target.x), ABS(v_attacker.y - v_target.y));
  IF v_dist > v_attacker_sec.range_radius THEN
    RAISE EXCEPTION 'Target is out of range (distance %, range %)', v_dist, v_attacker_sec.range_radius;
  END IF;

  UPDATE public.room_player_secrets SET ap = ap - 1 WHERE player_id = v_attacker.id;
  UPDATE public.room_player_secrets SET hp = hp - 1 WHERE player_id = v_target.id;

  v_eliminated := (v_target_sec.hp - 1) <= 0;

  IF v_eliminated THEN
    UPDATE public.room_players SET status = 'DEAD' WHERE id = v_target.id;
    UPDATE public.room_player_secrets SET ap = 0 WHERE player_id = v_target.id;

    INSERT INTO public.events_log (room_id, event_type, actor_player_id, target_player_id, is_public, metadata)
    VALUES (
      p_room_id,
      'KILL',
      v_attacker.id,
      v_target.id,
      TRUE,
      jsonb_build_object(
        'actor_name', v_attacker.display_name,
        'target_name', v_target.display_name,
        'x', v_target.x,
        'y', v_target.y
      )
    );

    SELECT COUNT(*) INTO v_alive_count FROM public.room_players
    WHERE room_id = p_room_id AND status = 'ALIVE';

    IF v_alive_count <= 1 THEN
      UPDATE public.rooms
      SET status = 'COMPLETED', winner_player_id = v_attacker.id
      WHERE id = p_room_id;

      INSERT INTO public.events_log (room_id, event_type, actor_player_id, is_public, metadata)
      VALUES (
        p_room_id,
        'VICTORY',
        v_attacker.id,
        TRUE,
        jsonb_build_object('winner_name', v_attacker.display_name)
      );
    END IF;
  ELSE
    -- Non-lethal hit stays strictly private; target gets hit alert without revealing attacker identity
    INSERT INTO public.events_log (room_id, event_type, actor_player_id, target_player_id, is_public, metadata)
    VALUES (
      p_room_id,
      'ATTACK',
      v_attacker.id,
      v_target.id,
      FALSE,
      jsonb_build_object('damage', 1)
    );
  END IF;

  RETURN jsonb_build_object('success', true, 'eliminated', v_eliminated);
END;
$$;

CREATE OR REPLACE FUNCTION public.transfer_ap(
  p_room_id UUID,
  p_target_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_room public.rooms%ROWTYPE;
  v_actor_id UUID;
  v_sender public.room_players%ROWTYPE;
  v_target public.room_players%ROWTYPE;
  v_sender_sec public.room_player_secrets%ROWTYPE;
  v_dist INT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id;
  IF NOT FOUND OR v_room.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Match is not active';
  END IF;

  SELECT id INTO v_actor_id FROM public.room_players
  WHERE room_id = p_room_id AND user_id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Player seat not found';
  END IF;
  IF v_actor_id = p_target_id THEN
    RAISE EXCEPTION 'Cannot transfer AP to yourself';
  END IF;

  PERFORM 1 FROM public.room_players
  WHERE room_id = p_room_id AND id IN (v_actor_id, p_target_id)
  ORDER BY id
  FOR UPDATE;

  PERFORM 1 FROM public.room_player_secrets
  WHERE room_id = p_room_id AND player_id IN (v_actor_id, p_target_id)
  ORDER BY player_id
  FOR UPDATE;

  SELECT * INTO v_sender FROM public.room_players WHERE id = v_actor_id;
  SELECT * INTO v_target FROM public.room_players WHERE id = p_target_id AND room_id = p_room_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target player not found';
  END IF;
  IF v_sender.status <> 'ALIVE' OR v_target.status <> 'ALIVE' THEN
    RAISE EXCEPTION 'Both sender and recipient must be ALIVE';
  END IF;

  SELECT * INTO v_sender_sec FROM public.room_player_secrets WHERE player_id = v_sender.id;

  IF v_sender_sec.ap < 1 THEN
    RAISE EXCEPTION 'Insufficient AP (requires 1 AP)';
  END IF;

  v_dist := GREATEST(ABS(v_sender.x - v_target.x), ABS(v_sender.y - v_target.y));
  IF v_dist > v_sender_sec.range_radius THEN
    RAISE EXCEPTION 'Target is out of range';
  END IF;

  UPDATE public.room_player_secrets SET ap = ap - 1 WHERE player_id = v_sender.id;
  UPDATE public.room_player_secrets SET ap = ap + 1 WHERE player_id = v_target.id;

  INSERT INTO public.events_log (room_id, event_type, actor_player_id, target_player_id, is_public, metadata)
  VALUES (
    p_room_id,
    'TRANSFER',
    v_sender.id,
    v_target.id,
    FALSE,
    jsonb_build_object(
      'amount', 1,
      'sender_name', v_sender.display_name,
      'target_name', v_target.display_name
    )
  );

  RETURN jsonb_build_object('success', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.upgrade_range(p_room_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_room public.rooms%ROWTYPE;
  v_actor public.room_players%ROWTYPE;
  v_sec public.room_player_secrets%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id;
  IF NOT FOUND OR v_room.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Match is not active';
  END IF;

  SELECT * INTO v_actor FROM public.room_players
  WHERE room_id = p_room_id AND user_id = v_uid
  FOR UPDATE;
  IF NOT FOUND OR v_actor.status <> 'ALIVE' THEN
    RAISE EXCEPTION 'Only ALIVE players can upgrade range';
  END IF;

  SELECT * INTO v_sec FROM public.room_player_secrets
  WHERE player_id = v_actor.id
  FOR UPDATE;

  IF v_sec.ap < 2 THEN
    RAISE EXCEPTION 'Insufficient AP (requires 2 AP)';
  END IF;
  IF v_sec.range_upgrades_used >= v_room.max_range_upgrades THEN
    RAISE EXCEPTION 'Maximum range upgrades (%) already reached', v_room.max_range_upgrades;
  END IF;

  UPDATE public.room_player_secrets
  SET
    ap = ap - 2,
    range_radius = range_radius + 1,
    range_upgrades_used = range_upgrades_used + 1
  WHERE player_id = v_actor.id;

  INSERT INTO public.events_log (room_id, event_type, actor_player_id, is_public, metadata)
  VALUES (
    p_room_id,
    'UPGRADE',
    v_actor.id,
    FALSE,
    jsonb_build_object('new_range', v_sec.range_radius + 1)
  );

  RETURN jsonb_build_object('success', true, 'new_range', v_sec.range_radius + 1);
END;
$$;

CREATE OR REPLACE FUNCTION public.cast_jury_vote(
  p_room_id UUID,
  p_target_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_room public.rooms%ROWTYPE;
  v_juror public.room_players%ROWTYPE;
  v_target public.room_players%ROWTYPE;
  v_target_sec public.room_player_secrets%ROWTYPE;
  v_vote_count INT;
  v_new_total_awarded INT;
  v_delta INT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND OR v_room.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Jury voting is only open during an ACTIVE match';
  END IF;

  SELECT * INTO v_juror FROM public.room_players
  WHERE room_id = p_room_id AND user_id = v_uid
  FOR UPDATE;
  IF NOT FOUND OR v_juror.status <> 'DEAD' THEN
    RAISE EXCEPTION 'Only DEAD (eliminated) players can vote on the Jury';
  END IF;

  SELECT * INTO v_target FROM public.room_players
  WHERE id = p_target_id AND room_id = p_room_id
  FOR UPDATE;
  IF NOT FOUND OR v_target.status <> 'ALIVE' THEN
    RAISE EXCEPTION 'Jury vote target must be an ALIVE player';
  END IF;

  INSERT INTO public.jury_votes (room_id, juror_player_id, target_player_id, updated_at)
  VALUES (p_room_id, v_juror.id, p_target_id, now())
  ON CONFLICT (room_id, juror_player_id)
  DO UPDATE SET target_player_id = EXCLUDED.target_player_id, updated_at = now();

  -- If immediate mode is enabled, award delta AP once per 3-vote threshold (prevents vote-flipping exploit)
  IF v_room.jury_immediate THEN
    SELECT * INTO v_target_sec FROM public.room_player_secrets
    WHERE player_id = p_target_id
    FOR UPDATE;

    SELECT COUNT(*) INTO v_vote_count FROM public.jury_votes
    WHERE room_id = p_room_id AND target_player_id = p_target_id;

    v_new_total_awarded := floor(v_vote_count / 3.0)::INT;
    v_delta := v_new_total_awarded - v_target_sec.jury_ap_awarded;

    IF v_delta > 0 THEN
      UPDATE public.room_player_secrets
      SET ap = ap + v_delta, jury_ap_awarded = v_new_total_awarded
      WHERE player_id = p_target_id;

      INSERT INTO public.events_log (room_id, event_type, target_player_id, is_public, metadata)
      VALUES (
        p_room_id,
        'JURY',
        p_target_id,
        TRUE,
        jsonb_build_object(
          'target_name', v_target.display_name,
          'bonus_ap', v_delta
        )
      );
    END IF;
  END IF;

  RETURN jsonb_build_object('success', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_jury_tallies(p_room_id UUID)
RETURNS TABLE (target_player_id UUID, vote_count BIGINT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_room public.rooms%ROWTYPE;
BEGIN
  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_room.status = 'COMPLETED' OR v_room.jury_tally_visible OR EXISTS (
    SELECT 1 FROM public.room_players p
    WHERE p.room_id = p_room_id AND p.user_id = auth.uid() AND p.status = 'DEAD'
  ) THEN
    RETURN QUERY
    SELECT jv.target_player_id, COUNT(*)::BIGINT AS vote_count
    FROM public.jury_votes jv
    WHERE jv.room_id = p_room_id
    GROUP BY jv.target_player_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.toggle_peace_vote(p_room_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_room public.rooms%ROWTYPE;
  v_player public.room_players%ROWTYPE;
  v_alive_count INT;
  v_peace_count INT;
  v_voted BOOLEAN;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT * INTO v_room FROM public.rooms WHERE id = p_room_id FOR UPDATE;
  IF NOT FOUND OR v_room.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Match is not active';
  END IF;

  SELECT * INTO v_player FROM public.room_players
  WHERE room_id = p_room_id AND user_id = v_uid
  FOR UPDATE;
  IF NOT FOUND OR v_player.status <> 'ALIVE' THEN
    RAISE EXCEPTION 'Only ALIVE players can vote for Mutual World Peace';
  END IF;

  INSERT INTO public.peace_votes (room_id, player_id, is_active)
  VALUES (p_room_id, v_player.id, TRUE)
  ON CONFLICT (room_id, player_id)
  DO UPDATE SET is_active = NOT public.peace_votes.is_active, created_at = now()
  RETURNING is_active INTO v_voted;

  SELECT COUNT(*) INTO v_alive_count FROM public.room_players
  WHERE room_id = p_room_id AND status = 'ALIVE';

  SELECT COUNT(*) INTO v_peace_count FROM public.peace_votes pv
  JOIN public.room_players rp ON rp.id = pv.player_id
  WHERE pv.room_id = p_room_id AND pv.is_active = TRUE AND rp.status = 'ALIVE';

  IF v_alive_count > 0 AND v_peace_count >= v_alive_count THEN
    UPDATE public.rooms SET status = 'COMPLETED' WHERE id = p_room_id;

    INSERT INTO public.events_log (room_id, event_type, is_public, metadata)
    VALUES (
      p_room_id,
      'DRAW',
      TRUE,
      jsonb_build_object('message', 'Unanimous Mutual World Peace Draw declared!')
    );
  END IF;

  RETURN jsonb_build_object('success', true, 'voted', v_voted, 'draw', v_peace_count >= v_alive_count);
END;
$$;

-- ============================================================================
-- SCHEDULED DAILY AP DROP (pg_cron)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.process_scheduled_ticks()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r public.rooms%ROWTYPE;
  v_next TIMESTAMPTZ;
  v_jury_row RECORD;
  v_jury_awards INT := 0;
BEGIN
  FOR r IN
    SELECT * FROM public.rooms
    WHERE status = 'ACTIVE' AND next_tick_at IS NOT NULL AND next_tick_at <= now()
    FOR UPDATE SKIP LOCKED
  LOOP
    -- 1. Grant +1 AP to all living players
    UPDATE public.room_player_secrets s
    SET ap = ap + 1
    FROM public.room_players p
    WHERE s.player_id = p.id AND p.room_id = r.id AND p.status = 'ALIVE';

    -- 2. Award Jury Bonus AP (1 AP per 3 votes) when not in immediate mode
    v_jury_awards := 0;
    IF NOT r.jury_immediate THEN
      FOR v_jury_row IN
        SELECT jv.target_player_id, floor(COUNT(*) / 3.0)::INT AS bonus_ap, p.display_name
        FROM public.jury_votes jv
        JOIN public.room_players p ON p.id = jv.target_player_id
        WHERE jv.room_id = r.id AND p.status = 'ALIVE'
        GROUP BY jv.target_player_id, p.display_name
        HAVING COUNT(*) >= 3
      LOOP
        UPDATE public.room_player_secrets
        SET ap = ap + v_jury_row.bonus_ap
        WHERE player_id = v_jury_row.target_player_id;

        v_jury_awards := v_jury_awards + 1;

        INSERT INTO public.events_log (room_id, event_type, target_player_id, is_public, metadata)
        VALUES (
          r.id,
          'JURY',
          v_jury_row.target_player_id,
          TRUE,
          jsonb_build_object(
            'target_name', v_jury_row.display_name,
            'bonus_ap', v_jury_row.bonus_ap
          )
        );
      END LOOP;
    END IF;

    -- 3. Advance next_tick_at into the future
    v_next := r.next_tick_at + (r.tick_interval_hours || ' hours')::INTERVAL;
    WHILE v_next <= now() LOOP
      v_next := v_next + (r.tick_interval_hours || ' hours')::INTERVAL;
    END LOOP;

    UPDATE public.rooms
    SET next_tick_at = v_next
    WHERE id = r.id;

    INSERT INTO public.events_log (room_id, event_type, is_public, metadata)
    VALUES (
      r.id,
      'TICK',
      TRUE,
      jsonb_build_object(
        'message', 'Daily AP drop distributed (+1 AP to all survivors)',
        'next_tick_at', v_next,
        'jury_awards', v_jury_awards
      )
    );
  END LOOP;
END;
$$;

-- Revoke default PUBLIC/anon execute on privileged & authenticated-only functions
REVOKE ALL ON FUNCTION public.process_scheduled_ticks() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.generate_room_code() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.create_room(TEXT, TEXT, INT, INT, INT, TEXT, TEXT, INT, BOOLEAN, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.join_room(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reclaim_guest_seat(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_lobby_profile(UUID, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_room_settings(UUID, INT, INT, INT, INT, TEXT, TEXT, INT, BOOLEAN, BOOLEAN, BOOLEAN, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.kick_player(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.start_game(UUID, TIMESTAMPTZ) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.move_player(UUID, INT, INT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.attack_player(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.transfer_ap(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.upgrade_range(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cast_jury_vote(UUID, UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.toggle_peace_vote(UUID) FROM PUBLIC, anon;

-- Grant execute permissions cleanly
GRANT EXECUTE ON FUNCTION public.get_server_time() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_jury_tallies(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_room(TEXT, TEXT, INT, INT, INT, TEXT, TEXT, INT, BOOLEAN, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_room(TEXT, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reclaim_guest_seat(TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_lobby_profile(UUID, TEXT, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_room_settings(UUID, INT, INT, INT, INT, TEXT, TEXT, INT, BOOLEAN, BOOLEAN, BOOLEAN, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kick_player(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.start_game(UUID, TIMESTAMPTZ) TO authenticated;
GRANT EXECUTE ON FUNCTION public.move_player(UUID, INT, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.attack_player(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.transfer_ap(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.upgrade_range(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cast_jury_vote(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.toggle_peace_vote(UUID) TO authenticated;

-- Schedule pg_cron tick runner every minute
SELECT cron.schedule(
  'alliance-tick-runner',
  '* * * * *',
  'SELECT public.process_scheduled_ticks();'
);
