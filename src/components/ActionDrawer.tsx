"use client";

import { useState } from "react";
import { ArrowRightLeft, Footprints, Radar, ShieldAlert, Swords, X } from "lucide-react";
import { getFlag } from "@/lib/flags";
import { chebyshevDistance, formatCoord, manhattanDistance } from "@/lib/game";
import type { Room, RoomPlayer, RoomPlayerSecret } from "@/lib/types";

export interface SelectedTile {
  x: number;
  y: number;
}

interface ActionDrawerProps {
  room: Room;
  myPlayer: RoomPlayer | null;
  mySecret: RoomPlayerSecret | null;
  selectedPlayer: RoomPlayer | null;
  selectedTile: SelectedTile | null;
  fastFire: boolean;
  busy: boolean;
  onClearSelection: () => void;
  onMove: (x: number, y: number) => Promise<void>;
  onAttack: (target: RoomPlayer) => Promise<void>;
  onTransferAp: (target: RoomPlayer) => Promise<void>;
  onUpgradeRange: () => Promise<void>;
}

type PendingConfirm =
  | { type: "move"; x: number; y: number }
  | { type: "attack"; target: RoomPlayer }
  | { type: "transfer"; target: RoomPlayer }
  | { type: "upgrade" }
  | null;

export function ActionDrawer({
  room,
  myPlayer,
  mySecret,
  selectedPlayer,
  selectedTile,
  fastFire,
  busy,
  onClearSelection,
  onMove,
  onAttack,
  onTransferAp,
  onUpgradeRange,
}: ActionDrawerProps) {
  const [confirming, setConfirming] = useState<PendingConfirm>(null);

  if (room.status !== "ACTIVE" || !myPlayer || myPlayer.status !== "ALIVE") {
    return null;
  }

  const ap = mySecret?.ap ?? 0;
  const range = mySecret?.range_radius ?? 1;
  const upgradesUsed = mySecret?.range_upgrades_used ?? 0;
  const canUpgrade = ap >= 2 && upgradesUsed < room.max_range_upgrades;

  const isTargetOtherAlive =
    selectedPlayer &&
    selectedPlayer.id !== myPlayer.id &&
    selectedPlayer.status === "ALIVE" &&
    myPlayer.x !== null &&
    myPlayer.y !== null &&
    selectedPlayer.x !== null &&
    selectedPlayer.y !== null;

  const targetDistance = isTargetOtherAlive
    ? chebyshevDistance(myPlayer.x!, myPlayer.y!, selectedPlayer!.x!, selectedPlayer!.y!)
    : null;

  const inRange = targetDistance !== null && targetDistance <= range;

  const isMovableTile =
    selectedTile &&
    myPlayer.x !== null &&
    myPlayer.y !== null &&
    manhattanDistance(myPlayer.x, myPlayer.y, selectedTile.x, selectedTile.y) === 1;

  const triggerAction = async (action: NonNullable<PendingConfirm>) => {
    if (!fastFire) {
      setConfirming(action);
      return;
    }
    await executeConfirmed(action);
  };

  const executeConfirmed = async (action: NonNullable<PendingConfirm>) => {
    setConfirming(null);
    if (action.type === "move") {
      await onMove(action.x, action.y);
    } else if (action.type === "attack") {
      await onAttack(action.target);
    } else if (action.type === "transfer") {
      await onTransferAp(action.target);
    } else if (action.type === "upgrade") {
      await onUpgradeRange();
    }
  };

  return (
    <div className="rounded-2xl border border-slate-800 bg-[#0f1623] p-4 shadow-lg">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
            Tactical Action Drawer
          </h3>
          <p className="text-xs text-slate-500">
            {fastFire
              ? "Fast-Fire active: taps execute immediately."
              : "Safe Mode: confirmation required before spending AP."}
          </p>
        </div>

        {(selectedPlayer || selectedTile) && (
          <button
            type="button"
            onClick={() => {
              setConfirming(null);
              onClearSelection();
            }}
            className="rounded-lg border border-slate-700 p-1.5 text-slate-400 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Confirmation Banner (Safe Mode) */}
      {confirming && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/50 bg-amber-500/10 p-3 text-xs">
          <div className="flex items-center gap-2 font-semibold text-amber-200">
            <ShieldAlert className="h-4 w-4 text-amber-400" />
            {confirming.type === "move" &&
              `Confirm Move to ${formatCoord(confirming.x, confirming.y)} (-1 AP)?`}
            {confirming.type === "attack" &&
              `Confirm Artillery Strike on ${confirming.target.display_name} (-1 AP)?`}
            {confirming.type === "transfer" &&
              `Confirm Secret AP Transfer to ${confirming.target.display_name} (-1 AP)?`}
            {confirming.type === "upgrade" &&
              `Confirm Optics Upgrade to Range ${range + 1} (-2 AP)?`}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setConfirming(null)}
              className="min-h-[36px] rounded-lg border border-slate-700 bg-slate-900 px-3 font-semibold text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void executeConfirmed(confirming)}
              className="min-h-[36px] rounded-lg bg-amber-500 px-3 font-bold text-slate-950 hover:bg-amber-400"
            >
              Confirm
            </button>
          </div>
        </div>
      )}

      {/* Selected Player Context */}
      {selectedPlayer && (
        <div className="mb-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="text-xl">{getFlag(selectedPlayer.flag_code).emoji}</span>
              <div>
                <div className="text-sm font-bold text-white">
                  {selectedPlayer.display_name}
                </div>
                <div className="text-[11px] text-slate-400">
                  Coord {formatCoord(selectedPlayer.x, selectedPlayer.y)} •{" "}
                  {selectedPlayer.status}
                  {targetDistance !== null && ` • Distance ${targetDistance}`}
                </div>
              </div>
            </div>

            {isTargetOtherAlive && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy || ap < 1 || !inRange}
                  onClick={() =>
                    void triggerAction({ type: "attack", target: selectedPlayer })
                  }
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Swords className="h-4 w-4" />
                  Attack (1 AP)
                </button>
                <button
                  type="button"
                  disabled={busy || ap < 1 || !inRange}
                  onClick={() =>
                    void triggerAction({ type: "transfer", target: selectedPlayer })
                  }
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ArrowRightLeft className="h-4 w-4" />
                  Gift AP (1 AP)
                </button>
              </div>
            )}
          </div>

          {isTargetOtherAlive && !inRange && (
            <p className="mt-2 text-[11px] text-amber-300/90">
              Out of range (Chebyshev distance {targetDistance} &gt; your Range {range}). Move closer or upgrade optics.
            </p>
          )}
        </div>
      )}

      {/* Selected Empty Tile Context */}
      {selectedTile && !selectedPlayer && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
          <div>
            <div className="text-sm font-bold text-white">
              Tile {formatCoord(selectedTile.x, selectedTile.y)}
            </div>
            <div className="text-[11px] text-slate-400">
              {isMovableTile
                ? "Orthogonally adjacent — clear to advance."
                : "Select an orthogonally adjacent empty tile (highlighted green) to move."}
            </div>
          </div>

          {isMovableTile && (
            <button
              type="button"
              disabled={busy || ap < 1}
              onClick={() =>
                void triggerAction({
                  type: "move",
                  x: selectedTile.x,
                  y: selectedTile.y,
                })
              }
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-40"
            >
              <Footprints className="h-4 w-4" />
              Move Here (1 AP)
            </button>
          )}
        </div>
      )}

      {/* Always-available Upgrade Range Button */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800/80 bg-slate-950/40 px-3.5 py-2.5">
        <div className="text-xs">
          <span className="font-semibold text-slate-200">Optics Upgrade</span>
          <span className="ml-2 text-slate-400">
            Tier {range} ({upgradesUsed}/{room.max_range_upgrades} used)
          </span>
        </div>

        <button
          type="button"
          disabled={busy || !canUpgrade}
          onClick={() => void triggerAction({ type: "upgrade" })}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 px-4 py-2 text-xs font-bold text-sky-300 transition hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Radar className="h-4 w-4" />
          Upgrade Range (2 AP)
        </button>
      </div>
    </div>
  );
}
