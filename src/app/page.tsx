"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Crosshair, LayoutGrid, Plus, ArrowRight, ShieldAlert } from "lucide-react";
import { AuthGate } from "@/components/AuthGate";
import { FLAG_OPTIONS } from "@/lib/flags";
import { ensureAuthenticatedSession, getSupabaseClient } from "@/lib/supabase";

export default function HomePage() {
  const router = useRouter();
  const [displayName, setDisplayName] = useState("");
  const [flagCode, setFlagCode] = useState("UN");
  const [pin, setPin] = useState("");
  const [gridSize, setGridSize] = useState(12);
  const [maxPlayers, setMaxPlayers] = useState(10);
  const [tickHours, setTickHours] = useState(24);
  const [joinCode, setJoinCode] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmed = displayName.trim();
    if (!trimmed) {
      setError("Enter a commander display name.");
      return;
    }
    if (pin && !/^\d{4}$/.test(pin)) {
      setError("Guest recovery PIN must be exactly 4 digits (or leave blank).");
      return;
    }

    setCreating(true);
    try {
      await ensureAuthenticatedSession();
      const supabase = getSupabaseClient();
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

      const { data, error: rpcErr } = await supabase.rpc("create_room", {
        p_display_name: trimmed,
        p_flag_code: flagCode,
        p_grid_size: gridSize,
        p_max_players: maxPlayers,
        p_tick_interval_hours: tickHours,
        p_tick_anchor_time: "22:00",
        p_tick_timezone: tz,
        p_max_range_upgrades: 2,
        p_jury_immediate: false,
        p_pin: pin || null,
      });

      if (rpcErr) throw rpcErr;
      const result = data as { room_code: string };
      router.push(`/room/${result.room_code}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create room.");
    } finally {
      setCreating(false);
    }
  };

  const handleJoinRedirect = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = joinCode.trim().toUpperCase();
    if (!cleaned) return;
    router.push(`/join/${cleaned}`);
  };

  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col gap-8 px-4 py-8 sm:px-6 lg:py-12">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-6">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-widest text-amber-300">
            <Crosshair className="h-3.5 w-3.5" />
            Asynchronous Social-Deduction Wargame
          </div>
          <h1 className="text-3xl font-black tracking-tight text-white sm:text-4xl">
            ALLIANCE
          </h1>
          <p className="max-w-xl text-sm text-slate-400">
            Strict Fog of War, atomic real-time combat, daily AP ticks, and off-channel diplomacy.
          </p>
        </div>

        <Link
          href="/dashboard"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-semibold text-slate-200 transition hover:border-amber-500/50 hover:text-white"
        >
          <LayoutGrid className="h-4 w-4 text-amber-400" />
          My Active Games
        </Link>
      </header>

      <AuthGate redirectPath="/" />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        {/* Create Room */}
        <section className="rounded-2xl border border-slate-800 bg-[#0f1623] p-6 shadow-xl lg:col-span-3">
          <h2 className="mb-1 flex items-center gap-2 text-lg font-bold text-white">
            <Plus className="h-5 w-5 text-amber-400" />
            Launch New Campaign
          </h2>
          <p className="mb-5 text-xs text-slate-400">
            Creates an isolated match room with a 6-character invite code and host controls.
          </p>

          <form onSubmit={handleCreateRoom} className="space-y-4">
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
                  placeholder="e.g. AdmiralVance"
                  className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder:text-slate-600 focus:border-amber-500 focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  4-Digit PIN (Optional Recovery)
                </span>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder="e.g. 4829"
                  className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder:text-slate-600 focus:border-amber-500 focus:outline-none"
                />
              </label>
            </div>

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

            <div className="grid grid-cols-3 gap-3">
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold uppercase text-slate-400">Grid</span>
                <select
                  value={gridSize}
                  onChange={(e) => setGridSize(Number(e.target.value))}
                  className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white"
                >
                  {[10, 12, 13, 15, 18, 20].map((n) => (
                    <option key={n} value={n}>
                      {n} × {n}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] font-semibold uppercase text-slate-400">Max Seats</span>
                <select
                  value={maxPlayers}
                  onChange={(e) => setMaxPlayers(Number(e.target.value))}
                  className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white"
                >
                  {[4, 6, 8, 10, 12, 16, 20].map((n) => (
                    <option key={n} value={n}>
                      {n} Players
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] font-semibold uppercase text-slate-400">AP Tick</span>
                <select
                  value={tickHours}
                  onChange={(e) => setTickHours(Number(e.target.value))}
                  className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white"
                >
                  <option value={12}>Every 12h</option>
                  <option value={17}>Every 17h</option>
                  <option value={24}>Every 24h</option>
                </select>
              </label>
            </div>

            {error && (
              <div className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={creating}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 py-3 text-sm font-bold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
            >
              {creating ? "Deploying Room..." : "Create Room & Open Lobby"}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        </section>

        {/* Join Existing Room */}
        <section className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-[#0f1623] p-6 shadow-xl lg:col-span-2">
          <div>
            <h2 className="mb-1 text-lg font-bold text-white">Join Existing Match</h2>
            <p className="mb-5 text-xs text-slate-400">
              Enter a 6-character room code to claim an open seat, reclaim a PIN-locked seat, or spectate.
            </p>

            <form onSubmit={handleJoinRedirect} className="space-y-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Room Code
                </span>
                <input
                  type="text"
                  maxLength={8}
                  required
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="WAR84K"
                  className="min-h-[48px] w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-2 text-center font-mono text-lg font-bold tracking-[0.25em] text-amber-300 placeholder:text-slate-700 focus:border-amber-500 focus:outline-none"
                />
              </label>

              <button
                type="submit"
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-3 text-sm font-bold text-white transition hover:border-amber-500/60 hover:bg-slate-700"
              >
                Enter Invite Portal
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          </div>

          <div className="mt-6 rounded-xl border border-slate-800/80 bg-slate-950/70 p-4 text-xs text-slate-400">
            <p className="mb-1.5 font-semibold text-slate-200">Core Rules Snapshot</p>
            <ul className="space-y-1">
              <li>• Start with 3 HP, 0 AP, and 3×3 Chebyshev Range (Tier 1).</li>
              <li>• +1 AP per scheduled tick; Move, Attack, or Gift AP cost 1 AP.</li>
              <li>• Upgrade Range costs 2 AP. Unspent AP burns on death.</li>
              <li>• Dead commanders join the Jury (3 votes = +1 Bonus AP).</li>
            </ul>
          </div>
        </section>
      </div>
    </main>
  );
}
