"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Eye, KeyRound, ShieldAlert, UserPlus } from "lucide-react";
import { AuthGate } from "@/components/AuthGate";
import { FLAG_OPTIONS } from "@/lib/flags";
import { ensureAuthenticatedSession, getSupabaseClient } from "@/lib/supabase";
import type { Room } from "@/lib/types";

export default function JoinRoomPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = use(params);
  const roomCode = code.trim().toUpperCase();
  const router = useRouter();

  const [room, setRoom] = useState<Room | null>(null);
  const [playerCount, setPlayerCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<"join" | "reclaim">("join");
  const [displayName, setDisplayName] = useState("");
  const [flagCode, setFlagCode] = useState("UN");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const loadRoom = async () => {
      setLoading(true);
      const supabase = getSupabaseClient();
      const { data: roomData } = await supabase
        .from("rooms")
        .select("*")
        .eq("room_code", roomCode)
        .single();

      if (roomData) {
        const r = roomData as Room;
        setRoom(r);
        if (r.status !== "LOBBY") {
          setMode("reclaim");
        }
        const { count } = await supabase
          .from("room_players")
          .select("*", { count: "exact", head: true })
          .eq("room_id", r.id)
          .eq("is_kicked", false);
        setPlayerCount(count ?? 0);

        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (session?.user) {
          const { data: existingSeat } = await supabase
            .from("room_players")
            .select("id, is_kicked")
            .eq("room_id", r.id)
            .eq("user_id", session.user.id)
            .maybeSingle();

          if (existingSeat && !existingSeat.is_kicked) {
            router.replace(`/room/${roomCode}`);
            return;
          }
        }
      }
      setLoading(false);
    };

    void loadRoom();
  }, [roomCode, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = displayName.trim();
    if (!trimmed) {
      setError("Enter your commander display name.");
      return;
    }

    if (mode === "reclaim" && !/^\d{4}$/.test(pin)) {
      setError("Enter your 4-digit recovery PIN.");
      return;
    }
    if (mode === "join" && pin && !/^\d{4}$/.test(pin)) {
      setError("Optional PIN must be 4 digits.");
      return;
    }

    setBusy(true);
    try {
      await ensureAuthenticatedSession();
      const supabase = getSupabaseClient();

      if (mode === "join") {
        const { error: rpcErr } = await supabase.rpc("join_room", {
          p_room_code: roomCode,
          p_display_name: trimmed,
          p_flag_code: flagCode,
          p_pin: pin || null,
        });
        if (rpcErr) throw rpcErr;
      } else {
        const { error: rpcErr } = await supabase.rpc("reclaim_guest_seat", {
          p_room_code: roomCode,
          p_display_name: trimmed,
          p_pin: pin,
        });
        if (rpcErr) throw rpcErr;
      }

      router.push(`/room/${roomCode}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not enter room.");
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl items-center justify-center px-4">
        <p className="text-sm text-slate-400">Connecting to Room {roomCode}...</p>
      </main>
    );
  }

  if (!room) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-4 px-4 text-center">
        <h1 className="text-2xl font-black text-white">Room {roomCode} Not Found</h1>
        <p className="text-sm text-slate-400">
          Verify the 6-character invite code with your match host.
        </p>
        <Link
          href="/"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-bold text-slate-950"
        >
          <ArrowLeft className="h-4 w-4" /> Return Home
        </Link>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col gap-6 px-4 py-8 sm:px-6">
      <div className="flex items-center justify-between">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-amber-300"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Home
        </Link>
        <span className="rounded-full border border-slate-700 bg-slate-900 px-3 py-1 font-mono text-xs font-bold tracking-widest text-amber-300">
          ROOM {room.room_code} • {room.status}
        </span>
      </div>

      <AuthGate redirectPath={`/join/${roomCode}`} />

      <div className="rounded-2xl border border-slate-800 bg-[#0f1623] p-6 shadow-xl">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-black text-white">
              {room.status === "LOBBY" ? "Claim Your Seat" : "Match In Progress"}
            </h1>
            <p className="text-xs text-slate-400">
              {playerCount}/{room.max_players} seats • {room.grid_size}×{room.grid_size} grid •{" "}
              {room.tick_interval_hours}h AP ticks
            </p>
          </div>

          <div className="flex rounded-xl border border-slate-800 bg-slate-950 p-1 text-xs">
            <button
              type="button"
              disabled={room.status !== "LOBBY"}
              onClick={() => setMode("join")}
              className={`rounded-lg px-3 py-1.5 font-semibold transition ${
                mode === "join"
                  ? "bg-amber-500 text-slate-950"
                  : "text-slate-400 disabled:opacity-40"
              }`}
            >
              Join Lobby
            </button>
            <button
              type="button"
              onClick={() => setMode("reclaim")}
              className={`rounded-lg px-3 py-1.5 font-semibold transition ${
                mode === "reclaim" ? "bg-amber-500 text-slate-950" : "text-slate-400"
              }`}
            >
              Reclaim Seat (PIN)
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Commander Name
              </span>
              <input
                type="text"
                maxLength={24}
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your handle"
                className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                {mode === "reclaim" ? "4-Digit Recovery PIN" : "4-Digit PIN (Optional)"}
              </span>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                required={mode === "reclaim"}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                placeholder="e.g. 4829"
                className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
              />
            </label>
          </div>

          {mode === "join" && (
            <div>
              <span className="mb-2 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                National Marker
              </span>
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
                {FLAG_OPTIONS.map((flag) => (
                  <button
                    key={flag.code}
                    type="button"
                    onClick={() => setFlagCode(flag.code)}
                    title={flag.label}
                    className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl border text-lg transition ${
                      flagCode === flag.code
                        ? "border-amber-400 bg-amber-500/15 ring-1 ring-amber-400"
                        : "border-slate-800 bg-slate-950/70 hover:border-slate-600"
                    }`}
                  >
                    <span>{flag.emoji}</span>
                    <span className="text-[9px] font-bold text-slate-400">{flag.code}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              {error}
            </div>
          )}

          <div className="flex flex-col gap-3 sm:flex-row">
            <button
              type="submit"
              disabled={busy}
              className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-bold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
            >
              {mode === "join" ? (
                <>
                  <UserPlus className="h-4 w-4" />
                  {busy ? "Joining..." : "Join Campaign"}
                </>
              ) : (
                <>
                  <KeyRound className="h-4 w-4" />
                  {busy ? "Verifying PIN..." : "Reclaim Seat"}
                </>
              )}
            </button>

            {room.status !== "LOBBY" && (
              <Link
                href={`/room/${roomCode}`}
                className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-5 py-3 text-sm font-semibold text-slate-200 transition hover:border-slate-500 hover:text-white"
              >
                <Eye className="h-4 w-4 text-sky-400" />
                Public Spectator View
              </Link>
            )}
          </div>
        </form>
      </div>
    </main>
  );
}
