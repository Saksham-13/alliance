"use client";

import { useState } from "react";
import { Check, Scale, X } from "lucide-react";
import { getFlag } from "@/lib/flags";
import { getSupabaseClient } from "@/lib/supabase";
import type { JuryTally, Room, RoomPlayer } from "@/lib/types";

interface JuryModalProps {
  open: boolean;
  onClose: () => void;
  room: Room;
  players: RoomPlayer[];
  myPlayer: RoomPlayer | null;
  tallies: JuryTally[];
  myVoteTargetId: string | null;
  onVoted: () => Promise<void>;
}

export function JuryModal({
  open,
  onClose,
  room,
  players,
  myPlayer,
  tallies,
  myVoteTargetId,
  onVoted,
}: JuryModalProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const isJuror = myPlayer?.status === "DEAD" && room.status === "ACTIVE";
  const tallyMap = new Map(tallies.map((t) => [t.target_player_id, Number(t.vote_count)]));
  const survivors = players.filter((p) => p.status === "ALIVE");

  const castVote = async (targetId: string) => {
    setBusyId(targetId);
    setError(null);
    try {
      const supabase = getSupabaseClient();
      const { error: rpcErr } = await supabase.rpc("cast_jury_vote", {
        p_room_id: room.id,
        p_target_id: targetId,
      });
      if (rpcErr) throw rpcErr;
      await onVoted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to cast jury vote.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-2xl border border-slate-700 bg-[#0f1623] p-5 shadow-2xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-black text-white">
              <Scale className="h-5 w-5 text-amber-400" />
              Jury Ballot Chamber
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Every 3 votes grants a survivor +1 Bonus AP (
              {room.jury_immediate ? "awarded immediately" : "awarded on next AP tick"}).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 p-1.5 text-slate-400 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
          {survivors.map((s) => {
            const flag = getFlag(s.flag_code);
            const votes = tallyMap.get(s.id) ?? 0;
            const bonusEarned = Math.floor(votes / 3);
            const isSelected = myVoteTargetId === s.id;

            return (
              <div
                key={s.id}
                className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 ${
                  isSelected
                    ? "border-amber-400 bg-amber-500/10"
                    : "border-slate-800 bg-slate-950/70"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span className="text-xl">{flag.emoji}</span>
                  <div>
                    <div className="text-sm font-bold text-white">{s.display_name}</div>
                    <div className="text-[11px] text-slate-400">
                      {votes} {votes === 1 ? "vote" : "votes"} • +{bonusEarned} Bonus AP tier
                    </div>
                  </div>
                </div>

                {isJuror && (
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => void castVote(s.id)}
                    className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold transition ${
                      isSelected
                        ? "bg-amber-500 text-slate-950"
                        : "border border-slate-700 bg-slate-800 text-slate-200 hover:border-amber-400/60"
                    }`}
                  >
                    {isSelected ? (
                      <>
                        <Check className="h-3.5 w-3.5" /> Voted
                      </>
                    ) : busyId === s.id ? (
                      "Voting..."
                    ) : (
                      "Cast Vote"
                    )}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {error && <p className="mt-3 text-xs text-rose-400">{error}</p>}

        {!isJuror && (
          <p className="mt-3 text-center text-[11px] text-slate-500">
            Only eliminated (DEAD) commanders may cast or switch a Jury ballot.
          </p>
        )}
      </div>
    </div>
  );
}
