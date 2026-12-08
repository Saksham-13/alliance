"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Crosshair, Skull, Trophy, Users } from "lucide-react";
import { AuthGate } from "@/components/AuthGate";
import { getFlag } from "@/lib/flags";
import { formatCoord } from "@/lib/game";
import { getSupabaseClient } from "@/lib/supabase";
import type { Room, RoomPlayer } from "@/lib/types";

interface JoinedEntry {
  player: RoomPlayer;
  room: Room;
}

export default function DashboardPage() {
  const [entries, setEntries] = useState<JoinedEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const loadGames = useCallback(async () => {
    try {
      const supabase = getSupabaseClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.user) {
        setEntries([]);
        return;
      }

      const { data: mySeats } = await supabase
        .from("room_players")
        .select("*")
        .eq("user_id", session.user.id)
        .eq("is_kicked", false)
        .order("created_at", { ascending: false });

      if (!mySeats || mySeats.length === 0) {
        setEntries([]);
        return;
      }

      const roomIds = mySeats.map((s) => s.room_id);
      const { data: rooms } = await supabase
        .from("rooms")
        .select("*")
        .in("id", roomIds);

      const roomMap = new Map((rooms || []).map((r) => [r.id, r as Room]));
      const combined: JoinedEntry[] = [];
      for (const seat of mySeats as RoomPlayer[]) {
        const room = roomMap.get(seat.room_id);
        if (room) combined.push({ player: seat, room });
      }
      setEntries(combined);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadGames();
  }, [loadGames]);

  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col gap-6 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/"
            className="mb-2 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-amber-300"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Command Home
          </Link>
          <h1 className="text-2xl font-black text-white">My Active Games</h1>
          <p className="text-xs text-slate-400">
            Isolated campaigns linked to your current session identity.
          </p>
        </div>
      </div>

      <AuthGate redirectPath="/dashboard" onUserChange={() => void loadGames()} />

      {loading ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-8 text-center text-sm text-slate-400">
          Loading active campaigns...
        </div>
      ) : entries.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-8 text-center">
          <p className="mb-3 text-sm text-slate-300">
            No rooms joined on this identity yet.
          </p>
          <Link
            href="/"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400"
          >
            Create or Join a Match
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {entries.map(({ player, room }) => {
            const flag = getFlag(player.flag_code);
            return (
              <Link
                key={player.id}
                href={`/room/${room.room_code}`}
                className="group flex flex-col justify-between rounded-2xl border border-slate-800 bg-[#0f1623] p-5 transition hover:border-amber-500/50"
              >
                <div>
                  <div className="mb-3 flex items-center justify-between">
                    <span className="font-mono text-lg font-black tracking-widest text-amber-300">
                      {room.room_code}
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase ${
                        room.status === "ACTIVE"
                          ? "bg-emerald-500/15 text-emerald-300"
                          : room.status === "LOBBY"
                            ? "bg-sky-500/15 text-sky-300"
                            : "bg-slate-700/60 text-slate-300"
                      }`}
                    >
                      {room.status}
                    </span>
                  </div>

                  <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
                    <span className="text-lg">{flag.emoji}</span>
                    <span>{player.display_name}</span>
                    {player.status === "DEAD" ? (
                      <span className="inline-flex items-center gap-1 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-300">
                        <Skull className="h-3 w-3" /> Juror
                      </span>
                    ) : room.status === "COMPLETED" && room.winner_player_id === player.id ? (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                        <Trophy className="h-3 w-3" /> Victor
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                        <Crosshair className="h-3 w-3" /> Active
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-slate-800 pt-3 text-xs text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5" />
                    {room.grid_size}×{room.grid_size} • Coord {formatCoord(player.x, player.y)}
                  </span>
                  <span className="inline-flex items-center gap-1 font-semibold text-amber-400 group-hover:translate-x-0.5 transition">
                    Enter <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </main>
  );
}
