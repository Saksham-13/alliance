"use client";

import { useState } from "react";
import {
  CheckCircle2,
  Copy,
  Crown,
  Play,
  Settings,
  Sliders,
  Trash2,
  Users,
} from "lucide-react";
import { FLAG_OPTIONS, getFlag } from "@/lib/flags";
import { computeNextAnchorTickIso } from "@/lib/game";
import { getSupabaseClient } from "@/lib/supabase";
import type { Room, RoomPlayer } from "@/lib/types";

interface LobbyViewProps {
  room: Room;
  players: RoomPlayer[];
  myPlayer: RoomPlayer | null;
  isHost: boolean;
  onRefresh: () => Promise<void>;
}

export function LobbyView({
  room,
  players,
  myPlayer,
  isHost,
  onRefresh,
}: LobbyViewProps) {
  const [copied, setCopied] = useState(false);
  const [editName, setEditName] = useState(myPlayer?.display_name ?? "");
  const [editFlag, setEditFlag] = useState(myPlayer?.flag_code ?? "UN");
  const [gridSize, setGridSize] = useState(room.grid_size);
  const [maxPlayers, setMaxPlayers] = useState(room.max_players);
  const [minSpawnDist, setMinSpawnDist] = useState(room.min_spawn_dist);
  const [tickInterval, setTickInterval] = useState(room.tick_interval_hours);
  const [tickAnchor, setTickAnchor] = useState(room.tick_anchor_time);
  const [maxUpgrades, setMaxUpgrades] = useState(room.max_range_upgrades);
  const [juryImmediate, setJuryImmediate] = useState(room.jury_immediate);
  const [juryTallyVisible, setJuryTallyVisible] = useState(room.jury_tally_visible);
  const [webhookUrl, setWebhookUrl] = useState(room.discord_webhook_url ?? "");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const inviteUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/join/${room.room_code}`
      : `/join/${room.room_code}`;

  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setStatusMsg(`Share link: ${inviteUrl}`);
    }
  };

  const handleProfileSave = async () => {
    if (!myPlayer) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.rpc("update_lobby_profile", {
        p_room_id: room.id,
        p_display_name: editName.trim() || myPlayer.display_name,
        p_flag_code: editFlag,
        p_is_ready: myPlayer.is_ready,
      });
      if (error) throw error;
      setStatusMsg("Profile updated.");
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update profile.");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleReady = async () => {
    if (!myPlayer) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.rpc("update_lobby_profile", {
        p_room_id: room.id,
        p_is_ready: !myPlayer.is_ready,
      });
      if (error) throw error;
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to toggle ready.");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async () => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.rpc("update_room_settings", {
        p_room_id: room.id,
        p_grid_size: gridSize,
        p_max_players: maxPlayers,
        p_min_spawn_dist: minSpawnDist,
        p_tick_interval_hours: tickInterval,
        p_tick_anchor_time: tickAnchor,
        p_tick_timezone: room.tick_timezone,
        p_max_range_upgrades: maxUpgrades,
        p_jury_immediate: juryImmediate,
        p_jury_tally_visible: juryTallyVisible,
        p_discord_webhook_url: webhookUrl.trim(),
      });
      if (error) throw error;
      setStatusMsg("Match settings saved.");
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save settings.");
    } finally {
      setBusy(false);
    }
  };

  const handleKick = async (playerId: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.rpc("kick_player", {
        p_room_id: room.id,
        p_player_id: playerId,
      });
      if (error) throw error;
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to kick player.");
    } finally {
      setBusy(false);
    }
  };

  const handleStartGame = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const supabase = getSupabaseClient();
      const firstTickAt = computeNextAnchorTickIso(tickAnchor, tickInterval);
      const { error } = await supabase.rpc("start_game", {
        p_room_id: room.id,
        p_first_tick_at: firstTickAt,
      });
      if (error) throw error;
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not start match.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Invite Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-[#0f1623] p-5">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Campaign Staging Lobby
          </p>
          <div className="mt-1 flex items-center gap-3">
            <span className="font-mono text-2xl font-black tracking-[0.2em] text-amber-300">
              {room.room_code}
            </span>
            <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-xs font-semibold text-sky-300">
              {players.length}/{room.max_players} Commanders
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Invite URL: <span className="font-mono text-slate-300">{inviteUrl}</span>
          </p>
        </div>

        <button
          type="button"
          onClick={copyInvite}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-sm font-semibold text-amber-300 transition hover:bg-amber-500/20"
        >
          <Copy className="h-4 w-4" />
          {copied ? "Copied Link!" : "Copy Invite Link"}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        {/* Player Roster & Self Profile */}
        <section className="space-y-4 rounded-2xl border border-slate-800 bg-[#0f1623] p-5 lg:col-span-3">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-base font-bold text-white">
              <Users className="h-4 w-4 text-amber-400" />
              Command Roster
            </h2>
            {myPlayer && (
              <button
                type="button"
                disabled={busy}
                onClick={handleToggleReady}
                className={`min-h-[40px] rounded-xl px-4 py-1.5 text-xs font-bold transition ${
                  myPlayer.is_ready
                    ? "bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                    : "border border-slate-700 bg-slate-800 text-slate-200 hover:border-emerald-500/60"
                }`}
              >
                {myPlayer.is_ready ? "Ready ✓" : "Mark Ready"}
              </button>
            )}
          </div>

          <div className="space-y-2">
            {players.map((p) => {
              const flag = getFlag(p.flag_code);
              const playerIsHost = p.user_id === room.host_user_id;
              return (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-xl border border-slate-800/90 bg-slate-950/60 px-3.5 py-2.5"
                >
                  <div className="flex items-center gap-3">
                    <span className="text-xl">{flag.emoji}</span>
                    <div>
                      <div className="flex items-center gap-2 text-sm font-semibold text-white">
                        <span>{p.display_name}</span>
                        {playerIsHost && (
                          <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                            <Crown className="h-3 w-3" /> HOST
                          </span>
                        )}
                        {myPlayer?.id === p.id && (
                          <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300">
                            YOU
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-500">{flag.label}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        p.is_ready
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      {p.is_ready ? "Ready" : "Waiting"}
                    </span>

                    {isHost && !playerIsHost && (
                      <button
                        type="button"
                        onClick={() => handleKick(p.id)}
                        disabled={busy}
                        title="Kick player"
                        className="rounded-lg border border-rose-500/30 p-1.5 text-rose-400 transition hover:bg-rose-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {myPlayer && (
            <div className="mt-4 space-y-3 border-t border-slate-800 pt-4">
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
                <Sliders className="h-3.5 w-3.5 text-amber-400" />
                Customize Your Seat
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  maxLength={24}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="min-h-[44px] flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white"
                />
                <select
                  value={editFlag}
                  onChange={(e) => setEditFlag(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white"
                >
                  {FLAG_OPTIONS.map((f) => (
                    <option key={f.code} value={f.code}>
                      {f.emoji} {f.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleProfileSave}
                  className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-800 px-4 text-xs font-bold text-white hover:bg-slate-700"
                >
                  Save Profile
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Host Rules Drawer */}
        <section className="space-y-4 rounded-2xl border border-slate-800 bg-[#0f1623] p-5 lg:col-span-2">
          <h2 className="flex items-center gap-2 text-base font-bold text-white">
            <Settings className="h-4 w-4 text-amber-400" />
            Match Parameters
          </h2>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-slate-400">Grid Size</span>
              <input
                type="number"
                min={6}
                max={25}
                disabled={!isHost}
                value={gridSize}
                onChange={(e) => setGridSize(Number(e.target.value))}
                className="min-h-[40px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-white disabled:opacity-60"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Max Players (4-20)</span>
              <input
                type="number"
                min={4}
                max={20}
                disabled={!isHost}
                value={maxPlayers}
                onChange={(e) => setMaxPlayers(Number(e.target.value))}
                className="min-h-[40px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-white disabled:opacity-60"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Min Spawn Distance</span>
              <input
                type="number"
                min={1}
                max={5}
                disabled={!isHost}
                value={minSpawnDist}
                onChange={(e) => setMinSpawnDist(Number(e.target.value))}
                className="min-h-[40px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-white disabled:opacity-60"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Max Range Upgrades</span>
              <input
                type="number"
                min={0}
                max={5}
                disabled={!isHost}
                value={maxUpgrades}
                onChange={(e) => setMaxUpgrades(Number(e.target.value))}
                className="min-h-[40px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-white disabled:opacity-60"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Tick Interval</span>
              <select
                disabled={!isHost}
                value={tickInterval}
                onChange={(e) => setTickInterval(Number(e.target.value))}
                className="min-h-[40px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-white disabled:opacity-60"
              >
                <option value={12}>12 hours</option>
                <option value={17}>17 hours</option>
                <option value={24}>24 hours</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Anchor Time</span>
              <input
                type="time"
                disabled={!isHost}
                value={tickAnchor}
                onChange={(e) => setTickAnchor(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-white disabled:opacity-60"
              />
            </label>
          </div>

          <div className="space-y-2 text-xs">
            <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5">
              <span className="text-slate-300">Immediate Jury AP Payout</span>
              <input
                type="checkbox"
                disabled={!isHost}
                checked={juryImmediate}
                onChange={(e) => setJuryImmediate(e.target.checked)}
                className="h-4 w-4 accent-amber-500"
              />
            </label>
            <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2.5">
              <span className="text-slate-300">Public Jury Vote Tallies</span>
              <input
                type="checkbox"
                disabled={!isHost}
                checked={juryTallyVisible}
                onChange={(e) => setJuryTallyVisible(e.target.checked)}
                className="h-4 w-4 accent-amber-500"
              />
            </label>
          </div>

          {isHost && (
            <>
              <label className="block space-y-1 text-xs">
                <span className="text-slate-400">Discord Webhook URL (Optional)</span>
                <input
                  type="url"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://discord.com/api/webhooks/..."
                  className="min-h-[40px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-white"
                />
              </label>

              <div className="flex flex-col gap-2 pt-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSaveSettings}
                  className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-bold text-white hover:bg-slate-700"
                >
                  Save Match Settings
                </button>
                <button
                  type="button"
                  disabled={busy || players.length < 2}
                  onClick={handleStartGame}
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-3 text-sm font-black text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
                >
                  <Play className="h-4 w-4" />
                  Start Match ({players.length} Players)
                </button>
                {players.length < 2 && (
                  <p className="text-center text-[11px] text-slate-500">
                    Waiting for at least 2 players to join (4–16 recommended).
                  </p>
                )}
              </div>
            </>
          )}

          {statusMsg && <p className="text-xs text-emerald-400">{statusMsg}</p>}
          {errorMsg && <p className="text-xs text-rose-400">{errorMsg}</p>}
        </section>
      </div>
    </div>
  );
}
