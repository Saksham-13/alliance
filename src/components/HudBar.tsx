"use client";

import { Clock, Eye, Flame, Heart, Handshake, Radar, ShieldCheck, Zap } from "lucide-react";
import type { Room, RoomPlayer, RoomPlayerSecret } from "@/lib/types";

interface HudBarProps {
  room: Room;
  myPlayer: RoomPlayer | null;
  mySecret: RoomPlayerSecret | null;
  countdown: string;
  clockSynced: boolean;
  fastFire: boolean;
  onToggleFastFire: () => void;
  rangePreviewTier: number | null;
  onChangeRangePreview: (tier: number | null) => void;
  peaceCount: number;
  aliveCount: number;
  iVotedPeace: boolean;
  onTogglePeace: () => void;
  peaceBusy: boolean;
}

export function HudBar({
  room,
  myPlayer,
  mySecret,
  countdown,
  clockSynced,
  fastFire,
  onToggleFastFire,
  rangePreviewTier,
  onChangeRangePreview,
  peaceCount,
  aliveCount,
  iVotedPeace,
  onTogglePeace,
  peaceBusy,
}: HudBarProps) {
  const isAlive = myPlayer?.status === "ALIVE";
  const isSpectator = !myPlayer;

  return (
    <div className="rounded-2xl border border-slate-800 bg-[#0f1623] p-3.5 shadow-lg sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Left: Private Stats or Spectator/Juror Status */}
        <div className="flex flex-wrap items-center gap-2.5">
          {isSpectator ? (
            <div className="inline-flex items-center gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs font-semibold text-sky-300">
              <Eye className="h-4 w-4" />
              Public Spectator View (Fog of War Active)
            </div>
          ) : myPlayer.status === "DEAD" ? (
            <div className="inline-flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-300">
              Eliminated — Jury Seat Active
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5">
                <Heart className="h-4 w-4 text-rose-400" />
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">HP</div>
                  <div className="font-mono text-sm font-black text-white">
                    {mySecret?.hp ?? 3}/3
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5">
                <Zap className="h-4 w-4 text-amber-400" />
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">AP</div>
                  <div className="font-mono text-sm font-black text-amber-300">
                    {mySecret?.ap ?? 0}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-1.5">
                <Radar className="h-4 w-4 text-sky-400" />
                <div>
                  <div className="text-[10px] font-bold uppercase text-slate-400">Range</div>
                  <div className="font-mono text-sm font-black text-sky-300">
                    Tier {mySecret?.range_radius ?? 1}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Center/Right: Atomic Clock + Toggles */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            title={clockSynced ? "Synced with PostgreSQL server time" : "Using local clock"}
            className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5"
          >
            <Clock
              className={`h-4 w-4 ${clockSynced ? "text-emerald-400" : "text-slate-500"}`}
            />
            <div>
              <div className="text-[10px] font-bold uppercase text-slate-500">
                {room.status === "COMPLETED" ? "Archive" : "Next AP Tick"}
              </div>
              <div className="font-mono text-sm font-bold text-white">
                {room.status === "COMPLETED" ? "FINISHED" : countdown}
              </div>
            </div>
          </div>

          {/* Range Preview Overlay Selector */}
          <div className="flex items-center rounded-xl border border-slate-800 bg-slate-950 p-1 text-[11px]">
            <span className="px-2 font-semibold text-slate-500">Overlay:</span>
            {[
              { label: "Own", val: null },
              { label: "R1", val: 1 },
              { label: "R2", val: 2 },
              { label: "R3", val: 3 },
            ].map((opt) => (
              <button
                key={opt.label}
                type="button"
                onClick={() => onChangeRangePreview(opt.val)}
                className={`min-h-[32px] rounded-lg px-2.5 font-bold transition ${
                  rangePreviewTier === opt.val
                    ? "bg-sky-500/25 text-sky-300"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {isAlive && room.status === "ACTIVE" && (
            <>
              <button
                type="button"
                onClick={onToggleFastFire}
                title="Fast-Fire skips confirmation modals for instant multi-AP salvos"
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                  fastFire
                    ? "border-rose-500/60 bg-rose-500/15 text-rose-300"
                    : "border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500"
                }`}
              >
                {fastFire ? (
                  <>
                    <Flame className="h-3.5 w-3.5" /> Fast-Fire ON
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" /> Safe Mode
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={peaceBusy}
                onClick={onTogglePeace}
                title="Unanimous Mutual World Peace Draw ends the match if all living players agree"
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                  iVotedPeace
                    ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-300"
                    : "border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500"
                }`}
              >
                <Handshake className="h-3.5 w-3.5" />
                Peace {peaceCount}/{aliveCount}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
