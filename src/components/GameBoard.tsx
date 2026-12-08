"use client";

import { Skull } from "lucide-react";
import { getFlag } from "@/lib/flags";
import { chebyshevDistance, manhattanDistance } from "@/lib/game";
import type { RoomPlayer, RoomPlayerSecret } from "@/lib/types";

interface GameBoardProps {
  gridSize: number;
  players: RoomPlayer[];
  myPlayer: RoomPlayer | null;
  mySecret: RoomPlayerSecret | null;
  secretsByPlayerId: Map<string, RoomPlayerSecret>;
  revealAll: boolean;
  selectedPlayerId: string | null;
  rangePreviewTier: number | null;
  positionOverrides?: Map<string, { x: number; y: number; status: string }>;
  onSelectTile: (x: number, y: number) => void;
  onSelectPlayer: (player: RoomPlayer) => void;
}

export function GameBoard({
  gridSize,
  players,
  myPlayer,
  mySecret,
  secretsByPlayerId,
  revealAll,
  selectedPlayerId,
  rangePreviewTier,
  positionOverrides,
  onSelectTile,
  onSelectPlayer,
}: GameBoardProps) {
  const canMove =
    !positionOverrides &&
    myPlayer?.status === "ALIVE" &&
    myPlayer.x !== null &&
    myPlayer.y !== null &&
    (mySecret?.ap ?? 0) >= 1;

  // Determine anchor player for range overlay (selected adversary if previewing, else self)
  const selectedPlayer = selectedPlayerId
    ? players.find((p) => p.id === selectedPlayerId) ?? null
    : null;

  const rangeOrigin =
    rangePreviewTier !== null && selectedPlayer
      ? selectedPlayer
      : myPlayer?.status === "ALIVE"
        ? myPlayer
        : selectedPlayer;

  const activeRangeRadius =
    rangePreviewTier !== null
      ? rangePreviewTier
      : rangeOrigin?.id === myPlayer?.id
        ? mySecret?.range_radius ?? 1
        : 1;

  // Build coordinate lookup; living players take visual priority over tombstones on the same tile
  const tileOccupants = new Map<string, { player: RoomPlayer; status: string; x: number; y: number }[]>();
  for (const p of players) {
    const override = positionOverrides?.get(p.id);
    const px = override ? override.x : p.x;
    const py = override ? override.y : p.y;
    const pStatus = override ? override.status : p.status;
    if (px === null || py === null) continue;
    const key = `${px},${py}`;
    const list = tileOccupants.get(key) ?? [];
    list.push({ player: p, status: pStatus, x: px, y: py });
    tileOccupants.set(key, list);
  }

  const cols = Array.from({ length: gridSize }, (_, i) => i);
  const rows = Array.from({ length: gridSize }, (_, i) => i);

  return (
    <div className="rounded-2xl border border-slate-800 bg-[#0b111d] p-2.5 shadow-2xl sm:p-4">
      <div className="overflow-x-auto">
        <div
          className="mx-auto grid gap-1"
          style={{
            gridTemplateColumns: `22px repeat(${gridSize}, minmax(36px, 1fr))`,
            minWidth: `${Math.max(320, gridSize * 38 + 26)}px`,
            maxWidth: "740px",
          }}
        >
          {/* Top-left corner */}
          <div />
          {cols.map((x) => (
            <div
              key={`col-${x}`}
              className="pb-1 text-center font-mono text-[10px] font-bold text-slate-500"
            >
              {String.fromCharCode(65 + x)}
            </div>
          ))}

          {rows.map((y) => (
            <div key={`row-${y}`} className="contents">
              <div className="flex items-center justify-center font-mono text-[10px] font-bold text-slate-500">
                {y + 1}
              </div>

              {cols.map((x) => {
                const key = `${x},${y}`;
                const occupants = tileOccupants.get(key) ?? [];
                const aliveOcc = occupants.find((o) => o.status === "ALIVE");
                const deadOcc = occupants.find((o) => o.status === "DEAD");
                const primary = aliveOcc ?? deadOcc ?? null;

                const isSelf = primary?.player.id === myPlayer?.id;
                const isSelected = primary?.player.id === selectedPlayerId;

                const isAdjacentMovable =
                  canMove &&
                  !aliveOcc &&
                  myPlayer?.x !== null &&
                  myPlayer?.y !== null &&
                  manhattanDistance(myPlayer!.x!, myPlayer!.y!, x, y) === 1;

                const inRangeOverlay =
                  rangeOrigin &&
                  rangeOrigin.x !== null &&
                  rangeOrigin.y !== null &&
                  (rangeOrigin.id === myPlayer?.id || rangePreviewTier !== null) &&
                  chebyshevDistance(rangeOrigin.x, rangeOrigin.y, x, y) <= activeRangeRadius &&
                  !(rangeOrigin.x === x && rangeOrigin.y === y);

                const flag = primary ? getFlag(primary.player.flag_code) : null;
                const revealedSecret =
                  primary && revealAll ? secretsByPlayerId.get(primary.player.id) : null;

                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      if (primary) {
                        onSelectPlayer(primary.player);
                      } else {
                        onSelectTile(x, y);
                      }
                    }}
                    title={`${String.fromCharCode(65 + x)}${y + 1}${
                      primary ? ` — ${primary.player.display_name} (${primary.status})` : ""
                    }`}
                    className={`relative flex aspect-square min-h-[36px] min-w-[36px] flex-col items-center justify-center rounded-lg border text-xs transition ${
                      isSelf
                        ? "border-amber-400 bg-amber-500/20 ring-2 ring-amber-400/60"
                        : isSelected
                          ? "border-sky-400 bg-sky-500/20 ring-2 ring-sky-400/60"
                          : isAdjacentMovable
                            ? "border-emerald-500/70 bg-emerald-500/15 hover:bg-emerald-500/25"
                            : inRangeOverlay
                              ? "border-sky-500/35 bg-sky-500/10 hover:border-sky-400/60"
                              : "border-slate-800/80 bg-slate-950/60 hover:border-slate-700"
                    }`}
                  >
                    {isAdjacentMovable && !primary && (
                      <span className="h-2 w-2 rounded-full bg-emerald-400/80" />
                    )}

                    {primary && primary.status === "ALIVE" && flag && (
                      <>
                        <span
                          className="flex h-7 w-7 items-center justify-center rounded-full border text-base leading-none shadow-sm"
                          style={{
                            borderColor: flag.color,
                            backgroundColor: `${flag.color}22`,
                          }}
                        >
                          {flag.emoji}
                        </span>
                        <span className="max-w-full truncate px-0.5 text-[9px] font-bold leading-tight text-slate-200">
                          {primary.player.display_name}
                        </span>
                        {revealedSecret && (
                          <span className="absolute -top-1.5 right-0 rounded bg-slate-900/95 px-1 font-mono text-[8px] font-bold text-amber-300 ring-1 ring-slate-700">
                            {revealedSecret.hp}♥ {revealedSecret.ap}⚡
                          </span>
                        )}
                      </>
                    )}

                    {primary && primary.status === "DEAD" && (
                      <div className="flex flex-col items-center text-slate-500">
                        <Skull className="h-4 w-4 text-rose-500/70" />
                        <span className="max-w-full truncate px-0.5 text-[8px] line-through">
                          {primary.player.display_name}
                        </span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {/* Legend */}
      <div className="mt-3 flex flex-wrap items-center justify-center gap-4 text-[11px] text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm border border-amber-400 bg-amber-500/30" />
          Your Unit
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm border border-emerald-400 bg-emerald-500/30" />
          Move Tile (1 AP)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm border border-sky-400/60 bg-sky-500/20" />
          Chebyshev Range ({activeRangeRadius})
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Skull className="h-3.5 w-3.5 text-rose-500/80" />
          Eliminated (Juror)
        </span>
      </div>
    </div>
  );
}
