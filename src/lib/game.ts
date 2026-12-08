import type { GameEvent, RoomPlayer } from "./types";

export function chebyshevDistance(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  return Math.max(Math.abs(x1 - x2), Math.abs(y1 - y2));
}

export function manhattanDistance(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  return Math.abs(x1 - x2) + Math.abs(y1 - y2);
}

/**
 * Computes the next upcoming UTC Date for an anchor HH:MM in the host's local offset
 * (at least 1 minute in the future, stepping by intervalHours if passed).
 */
export function computeNextAnchorTickIso(
  anchorHHMM: string,
  intervalHours: number
): string {
  const [hhRaw, mmRaw] = anchorHHMM.split(":");
  const hh = Number.isFinite(Number(hhRaw)) ? Number(hhRaw) : 22;
  const mm = Number.isFinite(Number(mmRaw)) ? Number(mmRaw) : 0;

  const now = new Date();
  const target = new Date(now);
  target.setHours(hh, mm, 0, 0);

  while (target.getTime() <= now.getTime() + 60_000) {
    target.setTime(target.getTime() + intervalHours * 3600 * 1000);
  }
  return target.toISOString();
}

export function formatCoord(x: number | null, y: number | null): string {
  if (x === null || y === null) return "(-, -)";
  const col = String.fromCharCode(65 + x);
  return `${col}${y + 1}`;
}

export function describeEvent(
  ev: GameEvent,
  playersById: Map<string, RoomPlayer>,
  revealAll: boolean
): { title: string; detail: string; tone: "neutral" | "danger" | "ally" | "gold" | "secret" } {
  const actor = ev.actor_player_id ? playersById.get(ev.actor_player_id) : undefined;
  const target = ev.target_player_id ? playersById.get(ev.target_player_id) : undefined;
  const meta = ev.metadata || {};

  switch (ev.event_type) {
    case "START":
      return {
        title: "Campaign Initiated",
        detail: `${meta.player_count ?? "?"} commanders deployed across a ${meta.grid_size ?? "?"}×${meta.grid_size ?? "?"} theater.`,
        tone: "gold",
      };
    case "MOVE":
      return {
        title: `${actor?.display_name ?? meta.actor_name ?? "Unit"} repositioned`,
        detail: `${formatCoord(Number(meta.from_x), Number(meta.from_y))} → ${formatCoord(Number(meta.to_x), Number(meta.to_y))}`,
        tone: "neutral",
      };
    case "ATTACK":
      return {
        title: revealAll
          ? `${actor?.display_name ?? "Attacker"} struck ${target?.display_name ?? "Target"}`
          : ev.is_public
            ? "Combat Hit"
            : actor && !target
              ? "Strike Logged"
              : "Direct Hit Received (-1 HP)",
        detail: revealAll
          ? `Dealt ${meta.damage ?? 1} non-lethal damage (unmasked in post-game archive).`
          : "Non-lethal artillery fire — attacker identity concealed by Fog of War.",
        tone: "danger",
      };
    case "KILL":
      return {
        title: `${actor?.display_name ?? meta.actor_name ?? "Unknown"} eliminated ${target?.display_name ?? meta.target_name ?? "Unit"}`,
        detail: `Fatal strike at ${formatCoord(Number(meta.x), Number(meta.y))}. Unspent AP destroyed; victim joins the Jury.`,
        tone: "danger",
      };
    case "TRANSFER":
      return {
        title: `Covert AP Transfer`,
        detail: `${actor?.display_name ?? meta.sender_name ?? "Ally"} → ${target?.display_name ?? meta.target_name ?? "Ally"} (+${meta.amount ?? 1} AP)`,
        tone: "ally",
      };
    case "UPGRADE":
      return {
        title: `${actor?.display_name ?? "Commander"} upgraded Optics`,
        detail: `Range radius expanded to Tier ${meta.new_range ?? "?"} (cost: 2 AP).`,
        tone: "secret",
      };
    case "TICK":
      return {
        title: "Daily Supply Drop",
        detail: String(meta.message ?? "+1 AP distributed to all living commanders."),
        tone: "gold",
      };
    case "JURY":
      return {
        title: "Jury Aid Package",
        detail: `${target?.display_name ?? meta.target_name ?? "Survivor"} received +${meta.bonus_ap ?? 1} Jury Bonus AP.`,
        tone: "ally",
      };
    case "VICTORY":
      return {
        title: `${actor?.display_name ?? meta.winner_name ?? "Victor"} Claims Total Victory`,
        detail: "All rivals eliminated. Full Fog of War lifted.",
        tone: "gold",
      };
    case "DRAW":
      return {
        title: "Mutual World Peace Draw",
        detail: String(meta.message ?? "Unanimous peace treaty ratified. Full Fog of War lifted."),
        tone: "ally",
      };
    default:
      return {
        title: ev.event_type,
        detail: "",
        tone: "neutral",
      };
  }
}
