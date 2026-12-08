export type RoomStatus = "LOBBY" | "ACTIVE" | "COMPLETED";
export type PlayerStatus = "ALIVE" | "DEAD";
export type EventType =
  | "START"
  | "MOVE"
  | "ATTACK"
  | "KILL"
  | "TRANSFER"
  | "UPGRADE"
  | "TICK"
  | "JURY"
  | "VICTORY"
  | "DRAW";

export interface Room {
  id: string;
  room_code: string;
  host_user_id: string;
  status: RoomStatus;
  grid_size: number;
  max_players: number;
  min_spawn_dist: number;
  tick_interval_hours: number;
  tick_anchor_time: string;
  tick_timezone: string;
  next_tick_at: string | null;
  max_range_upgrades: number;
  jury_immediate: boolean;
  jury_tally_visible: boolean;
  spectator_hp_visible: boolean;
  discord_webhook_url: string | null;
  winner_player_id: string | null;
  created_at: string;
}

export interface RoomPlayer {
  id: string;
  room_id: string;
  user_id: string;
  display_name: string;
  flag_code: string;
  x: number | null;
  y: number | null;
  status: PlayerStatus;
  is_ready: boolean;
  is_kicked: boolean;
  created_at: string;
}

export interface RoomPlayerSecret {
  player_id: string;
  room_id: string;
  user_id: string;
  hp: number;
  ap: number;
  range_radius: number;
  range_upgrades_used: number;
  jury_ap_awarded: number;
}

export interface JuryVote {
  room_id: string;
  juror_player_id: string;
  target_player_id: string;
  updated_at: string;
}

export interface JuryTally {
  target_player_id: string;
  vote_count: number;
}

export interface PeaceVote {
  room_id: string;
  player_id: string;
  is_active: boolean;
  created_at: string;
}

export interface GameEvent {
  id: number;
  room_id: string;
  event_type: EventType;
  actor_player_id: string | null;
  target_player_id: string | null;
  is_public: boolean;
  metadata: Record<string, unknown>;
  created_at: string;
}
