# **Technical Architecture & Implementation Plan: Alliance**

This plan uses the \$0 / No-Credit-Card Stack (Next.js \+ Tailwind CSS on Vercel and PostgreSQL \+ Auth \+ Realtime \+ pg\_cron on Supabase) so there is no standalone backend server to sleep or maintain.

# **1\. System Architecture & Folder Structure**

The project is structured as a monolithic frontend on Next.js App Router interfacing directly with Supabase managed services. Game logic is encapsulated within database procedures, while presentation and real-time state consumption are handled by specialized React components and hooks.

```
alliance-game/
├── src/
│   ├── app/
│   │   ├── page.tsx                  # Landing page (Create Room / Join by Code)
│   │   ├── dashboard/page.tsx        # "My Active Games" multi-room switcher
│   │   ├── join/[code]/page.tsx      # Invite link handler (OAuth or Guest PIN)
│   │   ├── room/[code]/page.tsx      # Main Game Viewport (Lobby, Board, or Post-Game Replay)
│   │   └── api/
│   │       └── webhooks/discord/route.ts # Relays public events to Discord Webhook
│   ├── components/
│   │   ├── LobbyView.tsx             # Seat selection, flag picker, host rules drawer
│   │   ├── GameBoard.tsx             # Interactive N x N grid + range preview overlays
│   │   ├── ActionDrawer.tsx          # Context menu (Move, Attack, Give AP, Upgrade Range)
│   │   ├── HudBar.tsx                # Private HP/AP/Range stats + atomic server countdown
│   │   ├── JuryModal.tsx             # Ballot UI for eliminated players
│   │   └── ActivityFeed.tsx          # Public event stream & post-game replay scrubber
│   ├── hooks/
│   │   ├── useRoomRealtime.ts        # Subscribes to public & private Supabase channels
│   │   └── useServerClock.ts         # Syncs client clock offset against Postgres now()
│   └── lib/
│       └── supabase.ts               # Supabase client initialization
└── supabase/
    └── migrations/
        └── 001_initial_schema.sql    # Tables, RLS policies, atomic RPCs, and pg_cron job
```

# **2\. Database Schema & Row-Level Security (Fog of War)**

To prevent players from inspecting WebSocket packets in browser DevTools to read rival AP or HP, player state is strictly split into public and private tables enforced by PostgreSQL Row-Level Security (RLS). Public positioning and identity reside in `room_players`, while operational attributes (HP, AP, and Range) reside in `room_player_secrets`.

```
-- 1. ROOMS (Match settings & lifecycle)
CREATE TABLE rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_code TEXT UNIQUE NOT NULL,          -- e.g. 'WAR84K'
  host_user_id UUID NOT NULL REFERENCES auth.users(id),

  status TEXT NOT NULL DEFAULT 'LOBBY',   -- 'LOBBY' | 'ACTIVE' | 'COMPLETED'
|---|  grid_size INT NOT NULL DEFAULT 12,      -- 12x12 ideal for 10 players
  max_players INT NOT NULL DEFAULT 10,
  min_spawn_dist INT NOT NULL DEFAULT 2,
  tick_interval_hours INT NOT NULL DEFAULT 24,
  next_tick_at TIMESTAMPTZ,
  max_range_upgrades INT NOT NULL DEFAULT 2,
  jury_immediate BOOLEAN NOT NULL DEFAULT FALSE,
  discord_webhook_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. PUBLIC PLAYER STATE (Visible to everyone in the room)
CREATE TABLE room_players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id),
  display_name TEXT NOT NULL,
  flag_code TEXT NOT NULL,
  x INT,
  y INT,
  status TEXT NOT NULL DEFAULT 'ALIVE',   -- 'ALIVE' | 'DEAD'
  is_ready BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE(room_id, user_id),
  UNIQUE(room_id, x, y)                   -- Prevents two living players occupying same tile
);

-- 3. PRIVATE FOG-OF-WAR SECRETS (Locked via RLS to own user_id until COMPLETED)
CREATE TABLE room_player_secrets (
  player_id UUID PRIMARY KEY REFERENCES room_players(id) ON DELETE CASCADE,
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id),
  hp INT NOT NULL DEFAULT 3,
  ap INT NOT NULL DEFAULT 0,
  range_radius INT NOT NULL DEFAULT 1,
  range_upgrades_used INT NOT NULL DEFAULT 0
);

-- 4. JURY VOTES (1 active vote per DEAD player)
CREATE TABLE jury_votes (
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  juror_player_id UUID NOT NULL REFERENCES room_players(id) ON DELETE CASCADE,
  target_player_id UUID NOT NULL REFERENCES room_players(id) ON DELETE CASCADE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, juror_player_id)
);

-- 5. AUDIT & EVENT LOG (Powers live public feed + post-game full reveal)
CREATE TABLE events_log (
  id BIGSERIAL PRIMARY KEY,
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,               -- 'MOVE' | 'ATTACK' | 'KILL' | 'TRANSFER' | 'UPGRADE' | 'TICK' | 'JURY'
  actor_player_id UUID REFERENCES room_players(id),
  target_player_id UUID REFERENCES room_players(id),
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

## **RLS Security Rules**

* Direct Writes Disabled: Direct `INSERT`, `UPDATE`, and `DELETE` permissions are revoked from the `authenticated` role on `room_players` and `room_player_secrets`. All state modifications must pass through validated PostgreSQL RPC functions executing with `SECURITY DEFINER`.  
* room\_players Select Policy: Readable by any authenticated user who has an active seat in that `room_id`, or by any user if `status = 'ACTIVE'` to permit public spectating.  
* room\_player\_secrets Select Policy:

```
CREATE POLICY "Read own secrets or post-game reveal"
ON room_player_secrets FOR SELECT
USING (
  auth.uid() = user_id
  OR EXISTS (
    SELECT 1 FROM rooms r
    WHERE r.id = room_player_secrets.room_id AND r.status = 'COMPLETED'
  )
);
```

* events\_log Select Policy: Readable if `is_public = TRUE`, or if the querying user's `player_id` matches either `actor_player_id` or `target_player_id`, or if `rooms.status = 'COMPLETED'`.

# **3\. Atomic Action Engine (PostgreSQL RPCs)**

All player actions execute inside serialized Postgres transactions using explicit `SELECT ... FOR UPDATE` row locks. This ensures simultaneous submissions (such as coordinated end-of-tick actions) resolve deterministically in exact arrival order without race conditions or dirty state overwrites.

```
CREATE OR REPLACE FUNCTION attack_player(p_room_id UUID, p_target_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_attacker room_players%ROWTYPE;
  v_attacker_sec room_player_secrets%ROWTYPE;
  v_target room_players%ROWTYPE;
  v_target_sec room_player_secrets%ROWTYPE;
  v_dist INT;
  v_alive_count INT;
BEGIN
  -- 1. Lock attacker & target rows in deterministic UUID order to prevent deadlocks
  SELECT * INTO v_attacker FROM room_players
  WHERE room_id = p_room_id AND user_id = auth.uid() FOR UPDATE;

  SELECT * INTO v_target FROM room_players
  WHERE id = p_target_id AND room_id = p_room_id FOR UPDATE;

  IF v_attacker.status <> 'ALIVE' OR v_target.status <> 'ALIVE' THEN
    RAISE EXCEPTION 'Both players must be ALIVE';
  END IF;

  SELECT * INTO v_attacker_sec FROM room_player_secrets WHERE player_id = v_attacker.id FOR UPDATE;
  SELECT * INTO v_target_sec FROM room_player_secrets WHERE player_id = v_target.id FOR UPDATE;

  -- 2. Validate AP & Chebyshev Range
  IF v_attacker_sec.ap < 1 THEN
    RAISE EXCEPTION 'Insufficient AP';
  END IF;

  v_dist := GREATEST(ABS(v_attacker.x - v_target.x), ABS(v_attacker.y - v_target.y));
  IF v_dist > v_attacker_sec.range_radius THEN
    RAISE EXCEPTION 'Target out of range';
  END IF;

  -- 3. Deduct AP & Apply Damage
  UPDATE room_player_secrets SET ap = ap - 1 WHERE player_id = v_attacker.id;
  UPDATE room_player_secrets SET hp = hp - 1 WHERE player_id = v_target.id;

  -- 4. Check for Elimination
  IF (v_target_sec.hp - 1) <= 0 THEN
    UPDATE room_players SET status = 'DEAD' WHERE id = v_target.id;
    UPDATE room_player_secrets SET ap = 0 WHERE player_id = v_target.id; -- Destroy unspent AP

    INSERT INTO events_log (room_id, event_type, actor_player_id, target_player_id, is_public)
    VALUES (p_room_id, 'KILL', v_attacker.id, v_target.id, TRUE);

    -- Check if only 1 survivor remains
    SELECT COUNT(*) INTO v_alive_count FROM room_players WHERE room_id = p_room_id AND status = 'ALIVE';
    IF v_alive_count <= 1 THEN
      UPDATE rooms SET status = 'COMPLETED' WHERE id = p_room_id;
    END IF;
  ELSE
    -- Non-lethal hit stays private (target sees hit, attacker identity stays hidden)
    INSERT INTO events_log (room_id, event_type, actor_player_id, target_player_id, is_public)
    VALUES (p_room_id, 'ATTACK', v_attacker.id, v_target.id, FALSE);
  END IF;

  RETURN jsonb_build_object('success', true, 'eliminated', (v_target_sec.hp - 1) <= 0);
END;
$$;
```

## **Remaining Operational RPCs**

* move\_player(p\_room\_id, p\_x, p\_y): Validates Manhattan distance condition `ABS(x - p_x) + ABS(y - p_y) = 1`, checks boundary limits `0 <= p_x, p_y < grid_size`, ensures no `ALIVE` entity currently occupies the coordinate target `(p_x, p_y)`, decrements 1 AP, and writes new grid coordinates.  
* transfer\_ap(p\_room\_id, p\_target\_id): Verifies target falls within Chebyshev bounds (`<= range_radius`), decrements 1 AP from the origin player, increments 1 AP to the target secrets entry, and records a non-public `TRANSFER` event.  
* upgrade\_range(p\_room\_id): Verifies `ap >= 2` and `range_upgrades_used < rooms.max_range_upgrades`, decrements 2 AP from secrets, and atomically increments both `range_radius` and `range_upgrades_used` by 1\.  
* start\_game(p\_room\_id): Host-only restricted procedure that randomizes player board placement respecting configured `min_spawn_dist` minimum separation, shifts room state to `ACTIVE`, and sets the initial `next_tick_at` boundary.

# **4\. Scheduled Daily AP Drop (pg\_cron)**

Scheduling runs via the native Supabase `pg_cron` extension (enabled in Database \-\> Extensions). A recurring cron job sweeps active game records and delivers scheduled daily AP allocations without relying on an external server worker.

```
CREATE OR REPLACE FUNCTION process_scheduled_ticks()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  r rooms%ROWTYPE;
BEGIN
  FOR r IN
    SELECT * FROM rooms
    WHERE status = 'ACTIVE' AND next_tick_at <= now()
    FOR UPDATE
  LOOP
    -- 1. Grant +1 AP to all living players
    UPDATE room_player_secrets s
    SET ap = ap + 1
    FROM room_players p
    WHERE s.player_id = p.id AND p.room_id = r.id AND p.status = 'ALIVE';

    -- 2. Award Jury Bonus AP (1 AP per 3 votes) if not set to immediate mode
    IF NOT r.jury_immediate THEN
      WITH vote_counts AS (
        SELECT target_player_id, FLOOR(COUNT(*) / 3)::INT AS bonus_ap
        FROM jury_votes
        WHERE room_id = r.id
        GROUP BY target_player_id
        HAVING COUNT(*) >= 3
      )
      UPDATE room_player_secrets s
      SET ap = s.ap + vc.bonus_ap
      FROM vote_counts vc
      WHERE s.player_id = vc.target_player_id;
    END IF;

    -- 3. Advance next tick timestamp and log public event
    UPDATE rooms
    SET next_tick_at = next_tick_at + (r.tick_interval_hours || ' hours')::INTERVAL
    WHERE id = r.id;

    INSERT INTO events_log (room_id, event_type, is_public, metadata)
    VALUES (r.id, 'TICK', TRUE, jsonb_build_object('message', 'Daily AP drop distributed'));
  END LOOP;
END;
$$;

-- Run every minute to catch any room whose tick timestamp has arrived
SELECT cron.schedule('alliance-tick-runner', '* * * * *', 'SELECT process_scheduled_ticks();');
```

# **5\. Authentication & Multi-Room Join Flow**

* Primary Login (Discord / Google OAuth): Configured directly within Supabase Auth without intermediary server endpoints. Upon redirection, the client inspects contextual routing parameters (`/join/[code]`) and inserts matching records into `room_players` and `room_player_secrets` assuming match status is currently `LOBBY`.  
* Guest / No-Account Login (Room Code \+ 4-Digit PIN): Issues a guest session via `supabase.auth.signInAnonymously()`, which assigns an authenticated `auth.uid()` compatible with all downstream RLS rules. A salted hash of the user-provided 4-digit PIN is stored in a `player_pins` table. When transitioning between devices or returning via desktop, supplying Display Name and the original PIN executes the `reclaim_guest_seat` procedure, which rebinds ownership to the new session.

# **6\. Build Sequence (Step-by-Step Execution Order)**

| Step | Milestone | Key Deliverable |
| :---- | :---- | :---- |
| Step 1 | Supabase Setup | Create free Supabase project, run 001\_initial\_schema.sql, enable Realtime on room\_players, room\_player\_secrets, and events\_log, and enable pg\_cron. |
| Step 2 | Next.js Scaffold & Auth | Initialize Next.js \+ Tailwind app, wire Discord/Google OAuth \+ Anonymous Guest PIN join flow, and build the Lobby screen. |
| Step 3 | Interactive Grid & HUD | Render the N x N board, tap-to-move highlights, range preview overlays (rings 1–3), private stats HUD, and useServerClock countdown synced to Postgres time. |
| Step 4 | Action Execution & Fast-Fire | Connect Move, Attack, Transfer AP, and Upgrade Range buttons to Supabase RPCs with optimistic UI feedback and a "Fast-Fire" toggle (no confirmation modal). |
| Step 5 | Jury, Replay & Deploy | Build the Jury Ballot modal for dead players, add the post-game Fog-of-War timeline scrubber, connect optional Discord Webhooks via a Vercel API route, and push to Vercel. |

