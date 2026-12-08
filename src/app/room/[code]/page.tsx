"use client";

import { use, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Bell,
  Copy,
  KeyRound,
  LayoutGrid,
  Scale,
  Trophy,
} from "lucide-react";
import { ActionDrawer, type SelectedTile } from "@/components/ActionDrawer";
import { ActivityFeed } from "@/components/ActivityFeed";
import { GameBoard } from "@/components/GameBoard";
import { HudBar } from "@/components/HudBar";
import { JuryModal } from "@/components/JuryModal";
import { LobbyView } from "@/components/LobbyView";
import { useRoomRealtime } from "@/hooks/useRoomRealtime";
import { useServerClock } from "@/hooks/useServerClock";
import { getFlag } from "@/lib/flags";
import { describeEvent } from "@/lib/game";
import { getSupabaseClient } from "@/lib/supabase";
import type { RoomPlayer } from "@/lib/types";

export default function RoomPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = use(params);
  const roomCode = code.trim().toUpperCase();

  const {
    loading,
    error,
    userId,
    room,
    players,
    secretsByPlayerId,
    myPlayer,
    mySecret,
    events,
    juryTallies,
    myJuryVoteTargetId,
    allJuryVotes,
    peaceVotes,
    refresh,
  } = useRoomRealtime(roomCode);

  const { synced: clockSynced, formatCountdown } = useServerClock();

  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [selectedTile, setSelectedTile] = useState<SelectedTile | null>(null);
  const [fastFire, setFastFire] = useState(false);
  const [rangePreviewTier, setRangePreviewTier] = useState<number | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [peaceBusy, setPeaceBusy] = useState(false);
  const [juryOpen, setJuryOpen] = useState(false);
  const [replayStep, setReplayStep] = useState<number | null>(null);
  const [toast, setToast] = useState<{ text: string; kind: "ok" | "err" } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const lastRelayedEventIdRef = useRef<number>(0);

  const showToast = (text: string, kind: "ok" | "err" = "ok") => {
    setToast({ text, kind });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4000);
  };

  // Relay newly arriving public events (START/KILL/TICK/VICTORY/DRAW) to Discord webhook if configured
  useEffect(() => {
    if (!room || !room.discord_webhook_url || events.length === 0) return;
    const latest = events[events.length - 1];
    if (latest.id <= lastRelayedEventIdRef.current) return;
    lastRelayedEventIdRef.current = latest.id;

    if (
      myPlayer?.user_id === room.host_user_id &&
      latest.is_public &&
      ["START", "KILL", "TICK", "JURY", "VICTORY", "DRAW"].includes(latest.event_type)
    ) {
      const playersById = new Map(players.map((p) => [p.id, p]));
      const desc = describeEvent(latest, playersById, true);
      void fetch("/api/webhooks/discord", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roomId: room.id,
          eventId: latest.id,
          title: desc.title,
          description: desc.detail,
        }),
      }).catch(() => {});
    }
  }, [events, myPlayer?.user_id, players, room]);

  // Reconstruct historical board coordinates during post-game replay scrubbing
  const replayPositionOverrides = useMemo(() => {
    if (!room || room.status !== "COMPLETED" || replayStep === null) {
      return undefined;
    }

    const overrides = new Map<string, { x: number; y: number; status: string }>();

    // Determine each player's initial spawn position
    for (const p of players) {
      const firstMove = events.find(
        (ev) => ev.event_type === "MOVE" && ev.actor_player_id === p.id
      );
      if (firstMove) {
        overrides.set(p.id, {
          x: Number(firstMove.metadata.from_x ?? p.x ?? 0),
          y: Number(firstMove.metadata.from_y ?? p.y ?? 0),
          status: "ALIVE",
        });
      } else if (p.x !== null && p.y !== null) {
        overrides.set(p.id, { x: p.x, y: p.y, status: "ALIVE" });
      }
    }

    // Apply events up to replayStep
    const slice = events.slice(0, replayStep);
    for (const ev of slice) {
      if (ev.event_type === "MOVE" && ev.actor_player_id) {
        const cur = overrides.get(ev.actor_player_id);
        if (cur) {
          overrides.set(ev.actor_player_id, {
            ...cur,
            x: Number(ev.metadata.to_x ?? cur.x),
            y: Number(ev.metadata.to_y ?? cur.y),
          });
        }
      } else if (ev.event_type === "KILL" && ev.target_player_id) {
        const cur = overrides.get(ev.target_player_id);
        if (cur) {
          overrides.set(ev.target_player_id, { ...cur, status: "DEAD" });
        }
      }
    }

    return overrides;
  }, [events, players, replayStep, room]);

  const selectedPlayer = useMemo(
    () =>
      selectedPlayerId
        ? players.find((p) => p.id === selectedPlayerId) ?? null
        : null,
    [players, selectedPlayerId]
  );

  const runRpcAction = async (
    fn: string,
    args: Record<string, unknown>,
    successMsg: string
  ) => {
    setActionBusy(true);
    try {
      const supabase = getSupabaseClient();
      const { error: rpcErr } = await supabase.rpc(fn, args);
      if (rpcErr) throw rpcErr;
      showToast(successMsg, "ok");
      await refresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Action rejected.", "err");
    } finally {
      setActionBusy(false);
    }
  };

  if (loading) {
    return (
      <main className="mx-auto flex min-h-screen max-w-6xl items-center justify-center px-4">
        <p className="text-sm text-slate-400">Syncing theater {roomCode}...</p>
      </main>
    );
  }

  if (error || !room) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-4 px-4 text-center">
        <h1 className="text-2xl font-black text-white">Room Unavailable</h1>
        <p className="text-sm text-slate-400">{error ?? "Room could not be loaded."}</p>
        <Link
          href="/"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-bold text-slate-950"
        >
          <ArrowLeft className="h-4 w-4" /> Back Home
        </Link>
      </main>
    );
  }

  const isHost = userId === room.host_user_id;
  const alivePlayers = players.filter((p) => p.status === "ALIVE");
  const deadPlayers = players.filter((p) => p.status === "DEAD");
  const activePeaceVotes = peaceVotes.filter((v) => v.is_active);
  const iVotedPeace = Boolean(
    myPlayer && activePeaceVotes.some((v) => v.player_id === myPlayer.id)
  );
  const winner = room.winner_player_id
    ? players.find((p) => p.id === room.winner_player_id) ?? null
    : null;

  return (
    <main className="mx-auto flex min-h-screen max-w-7xl flex-col gap-4 px-3 py-4 sm:px-6 sm:py-6">
      {/* Top Navigation */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link
            href="/dashboard"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 text-xs font-semibold text-slate-300 hover:text-white"
          >
            <LayoutGrid className="h-3.5 w-3.5 text-amber-400" />
            Games
          </Link>

          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(room.room_code);
              setCopiedCode(true);
              setTimeout(() => setCopiedCode(false), 1500);
            }}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 px-3 font-mono text-sm font-black tracking-widest text-amber-300"
          >
            {room.room_code}
            <Copy className="h-3.5 w-3.5 text-slate-500" />
            {copiedCode && <span className="font-sans text-[10px] text-emerald-400">Copied</span>}
          </button>

          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase ${
              room.status === "ACTIVE"
                ? "bg-emerald-500/15 text-emerald-300"
                : room.status === "LOBBY"
                  ? "bg-sky-500/15 text-sky-300"
                  : "bg-amber-500/20 text-amber-300"
            }`}
          >
            {room.status}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {room.status !== "LOBBY" && (
            <button
              type="button"
              onClick={() => setJuryOpen(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3.5 text-xs font-bold text-slate-200 hover:border-amber-400/60"
            >
              <Scale className="h-4 w-4 text-amber-400" />
              Jury ({deadPlayers.length})
            </button>
          )}

          {!myPlayer && (
            <Link
              href={`/join/${room.room_code}`}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 text-xs font-bold text-slate-950 hover:bg-amber-400"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {room.status === "LOBBY" ? "Join Match" : "Reclaim Seat"}
            </Link>
          )}
        </div>
      </header>

      {/* Toast Notification */}
      {toast && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold shadow-lg ${
            toast.kind === "err"
              ? "border-rose-500/50 bg-rose-950/90 text-rose-200"
              : "border-emerald-500/50 bg-emerald-950/90 text-emerald-200"
          }`}
        >
          <Bell className="h-4 w-4 shrink-0" />
          {toast.text}
        </div>
      )}

      {/* LOBBY VIEW */}
      {room.status === "LOBBY" ? (
        <LobbyView
          room={room}
          players={players}
          myPlayer={myPlayer}
          isHost={isHost}
          onRefresh={refresh}
        />
      ) : (
        <>
          {/* COMPLETED BANNER */}
          {room.status === "COMPLETED" && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-5 py-4">
              <div className="flex items-center gap-3">
                <Trophy className="h-7 w-7 text-amber-400" />
                <div>
                  <h2 className="text-base font-black text-white">
                    {winner
                      ? `Victory: ${getFlag(winner.flag_code).emoji} ${winner.display_name}`
                      : "Mutual World Peace Draw"}
                  </h2>
                  <p className="text-xs text-amber-200/80">
                    Full Fog of War revealed — inspect unit HP/AP/Range, secret transfers, non-lethal attacks, and Jury ballots ({allJuryVotes.length} cast).
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* HUD */}
          <HudBar
            room={room}
            myPlayer={myPlayer}
            mySecret={mySecret}
            countdown={formatCountdown(room.next_tick_at)}
            clockSynced={clockSynced}
            fastFire={fastFire}
            onToggleFastFire={() => setFastFire((v) => !v)}
            rangePreviewTier={rangePreviewTier}
            onChangeRangePreview={setRangePreviewTier}
            peaceCount={activePeaceVotes.length}
            aliveCount={alivePlayers.length}
            iVotedPeace={iVotedPeace}
            peaceBusy={peaceBusy}
            onTogglePeace={() => {
              setPeaceBusy(true);
              void runRpcAction(
                "toggle_peace_vote",
                { p_room_id: room.id },
                iVotedPeace ? "Withdrew peace treaty vote." : "Voted for Mutual World Peace."
              ).finally(() => setPeaceBusy(false));
            }}
          />

          {/* Main Theater Grid + Sidebar */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-8">
              <GameBoard
                gridSize={room.grid_size}
                players={players}
                myPlayer={myPlayer}
                mySecret={mySecret}
                secretsByPlayerId={secretsByPlayerId}
                revealAll={room.status === "COMPLETED"}
                selectedPlayerId={selectedPlayerId}
                rangePreviewTier={rangePreviewTier}
                positionOverrides={replayPositionOverrides}
                onSelectTile={(x, y) => {
                  setSelectedPlayerId(null);
                  setSelectedTile({ x, y });
                }}
                onSelectPlayer={(p: RoomPlayer) => {
                  setSelectedTile(null);
                  setSelectedPlayerId((prev) => (prev === p.id ? null : p.id));
                }}
              />
            </div>

            <div className="space-y-4 lg:col-span-4">
              <ActionDrawer
                room={room}
                myPlayer={myPlayer}
                mySecret={mySecret}
                selectedPlayer={selectedPlayer}
                selectedTile={selectedTile}
                fastFire={fastFire}
                busy={actionBusy}
                onClearSelection={() => {
                  setSelectedPlayerId(null);
                  setSelectedTile(null);
                }}
                onMove={async (x, y) => {
                  await runRpcAction(
                    "move_player",
                    { p_room_id: room.id, p_x: x, p_y: y },
                    "Unit repositioned (-1 AP)."
                  );
                  setSelectedTile(null);
                }}
                onAttack={async (target) => {
                  await runRpcAction(
                    "attack_player",
                    { p_room_id: room.id, p_target_id: target.id },
                    `Artillery strike fired at ${target.display_name} (-1 AP).`
                  );
                }}
                onTransferAp={async (target) => {
                  await runRpcAction(
                    "transfer_ap",
                    { p_room_id: room.id, p_target_id: target.id },
                    `Transferred 1 AP to ${target.display_name}.`
                  );
                }}
                onUpgradeRange={async () => {
                  await runRpcAction(
                    "upgrade_range",
                    { p_room_id: room.id },
                    "Optics upgraded (+1 Range, -2 AP)."
                  );
                }}
              />

              <ActivityFeed
                room={room}
                players={players}
                events={events}
                replayStep={replayStep}
                onChangeReplayStep={setReplayStep}
              />

              {/* Post-game Jury Ballots Breakdown */}
              {room.status === "COMPLETED" && allJuryVotes.length > 0 && (
                <div className="rounded-2xl border border-slate-800 bg-[#0f1623] p-4">
                  <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-amber-300">
                    Unmasked Jury Ballots
                  </h3>
                  <div className="space-y-1.5 text-xs">
                    {allJuryVotes.map((v) => {
                      const juror = players.find((p) => p.id === v.juror_player_id);
                      const target = players.find((p) => p.id === v.target_player_id);
                      return (
                        <div
                          key={v.juror_player_id}
                          className="flex items-center justify-between rounded-lg bg-slate-950/70 px-3 py-1.5"
                        >
                          <span className="text-slate-300">{juror?.display_name ?? "Juror"}</span>
                          <span className="text-slate-500">→</span>
                          <span className="font-semibold text-amber-300">
                            {target?.display_name ?? "Target"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          <JuryModal
            open={juryOpen}
            onClose={() => setJuryOpen(false)}
            room={room}
            players={players}
            myPlayer={myPlayer}
            tallies={juryTallies}
            myVoteTargetId={myJuryVoteTargetId}
            onVoted={async () => {
              showToast("Jury ballot recorded.", "ok");
              await refresh();
            }}
          />
        </>
      )}
    </main>
  );
}
