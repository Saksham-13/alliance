"use client";

import { History, Lock, Radio, RotateCcw } from "lucide-react";
import { describeEvent } from "@/lib/game";
import type { GameEvent, Room, RoomPlayer } from "@/lib/types";

interface ActivityFeedProps {
  room: Room;
  players: RoomPlayer[];
  events: GameEvent[];
  replayStep: number | null;
  onChangeReplayStep: (step: number | null) => void;
}

export function ActivityFeed({
  room,
  players,
  events,
  replayStep,
  onChangeReplayStep,
}: ActivityFeedProps) {
  const revealAll = room.status === "COMPLETED";
  const playersById = new Map(players.map((p) => [p.id, p]));

  const visibleEvents =
    revealAll && replayStep !== null ? events.slice(0, replayStep) : events;

  return (
    <section className="flex flex-col rounded-2xl border border-slate-800 bg-[#0f1623] p-4 shadow-lg">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
          {revealAll ? (
            <History className="h-4 w-4 text-amber-400" />
          ) : (
            <Radio className="h-4 w-4 text-emerald-400" />
          )}
          {revealAll ? "Post-Game Fog Reveal Archive" : "Theater Activity Feed"}
        </h2>
        <span className="text-[11px] text-slate-500">{visibleEvents.length} events</span>
      </div>

      {/* Post-game Replay Scrubber */}
      {revealAll && events.length > 0 && (
        <div className="mb-3 space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-amber-300">
              Timeline Replay:{" "}
              {replayStep === null ? "Final State" : `Step ${replayStep} / ${events.length}`}
            </span>
            {replayStep !== null && (
              <button
                type="button"
                onClick={() => onChangeReplayStep(null)}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2 py-1 text-[11px] font-semibold text-slate-200 hover:text-white"
              >
                <RotateCcw className="h-3 w-3" /> Live Final
              </button>
            )}
          </div>
          <input
            type="range"
            min={0}
            max={events.length}
            value={replayStep ?? events.length}
            onChange={(e) => {
              const val = Number(e.target.value);
              onChangeReplayStep(val >= events.length ? null : val);
            }}
            className="w-full accent-amber-400"
          />
        </div>
      )}

      <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
        {visibleEvents.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            No theater events recorded yet.
          </p>
        ) : (
          [...visibleEvents].reverse().map((ev) => {
            const desc = describeEvent(ev, playersById, revealAll);
            const toneStyles =
              desc.tone === "danger"
                ? "border-rose-500/35 bg-rose-500/10"
                : desc.tone === "ally"
                  ? "border-emerald-500/35 bg-emerald-500/10"
                  : desc.tone === "gold"
                    ? "border-amber-500/35 bg-amber-500/10"
                    : desc.tone === "secret"
                      ? "border-sky-500/35 bg-sky-500/10"
                      : "border-slate-800 bg-slate-950/60";

            return (
              <div
                key={ev.id}
                className={`rounded-xl border px-3 py-2 text-xs ${toneStyles}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-100">{desc.title}</span>
                  <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
                    {!ev.is_public && (
                      <span
                        title="Private Fog-of-War event"
                        className="inline-flex items-center gap-0.5 text-amber-300"
                      >
                        <Lock className="h-2.5 w-2.5" /> Private
                      </span>
                    )}
                    <span>
                      {new Date(ev.created_at).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                </div>
                {desc.detail && (
                  <p className="mt-0.5 text-[11px] text-slate-400">{desc.detail}</p>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
