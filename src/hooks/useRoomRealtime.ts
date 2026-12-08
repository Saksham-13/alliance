"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSupabaseClient } from "@/lib/supabase";
import type {
  GameEvent,
  JuryTally,
  JuryVote,
  PeaceVote,
  Room,
  RoomPlayer,
  RoomPlayerSecret,
} from "@/lib/types";

export interface RoomRealtimeState {
  loading: boolean;
  error: string | null;
  userId: string | null;
  room: Room | null;
  players: RoomPlayer[];
  secretsByPlayerId: Map<string, RoomPlayerSecret>;
  myPlayer: RoomPlayer | null;
  mySecret: RoomPlayerSecret | null;
  events: GameEvent[];
  juryTallies: JuryTally[];
  myJuryVoteTargetId: string | null;
  allJuryVotes: JuryVote[];
  peaceVotes: PeaceVote[];
  refresh: () => Promise<void>;
}

export function useRoomRealtime(roomCode: string): RoomRealtimeState {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const [players, setPlayers] = useState<RoomPlayer[]>([]);
  const [secrets, setSecrets] = useState<RoomPlayerSecret[]>([]);
  const [events, setEvents] = useState<GameEvent[]>([]);
  const [juryTallies, setJuryTallies] = useState<JuryTally[]>([]);
  const [allJuryVotes, setAllJuryVotes] = useState<JuryVote[]>([]);
  const [peaceVotes, setPeaceVotes] = useState<PeaceVote[]>([]);

  const normalizedCode = roomCode.trim().toUpperCase();
  const prevStatusRef = useRef<string | null>(null);

  const fetchJuryState = useCallback(async (roomId: string) => {
    const supabase = getSupabaseClient();
    const [{ data: tallies }, { data: votes }] = await Promise.all([
      supabase.rpc("get_jury_tallies", { p_room_id: roomId }),
      supabase.from("jury_votes").select("*").eq("room_id", roomId),
    ]);
    if (tallies) setJuryTallies(tallies as JuryTally[]);
    if (votes) setAllJuryVotes(votes as JuryVote[]);
  }, []);

  const loadAll = useCallback(async () => {
    const supabase = getSupabaseClient();
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      setUserId(session?.user?.id ?? null);

      const { data: roomData, error: roomErr } = await supabase
        .from("rooms")
        .select("*")
        .eq("room_code", normalizedCode)
        .single();

      if (roomErr || !roomData) {
        setError("Room not found or access unavailable.");
        setRoom(null);
        setLoading(false);
        return;
      }

      const typedRoom = roomData as Room;
      setRoom(typedRoom);
      prevStatusRef.current = typedRoom.status;

      const [
        { data: playerData },
        { data: secretData },
        { data: eventData },
        { data: peaceData },
      ] = await Promise.all([
        supabase
          .from("room_players")
          .select("*")
          .eq("room_id", typedRoom.id)
          .eq("is_kicked", false)
          .order("created_at", { ascending: true }),
        supabase
          .from("room_player_secrets")
          .select("*")
          .eq("room_id", typedRoom.id),
        supabase
          .from("events_log")
          .select("*")
          .eq("room_id", typedRoom.id)
          .order("id", { ascending: true })
          .limit(500),
        supabase
          .from("peace_votes")
          .select("*")
          .eq("room_id", typedRoom.id),
      ]);

      if (playerData) setPlayers(playerData as RoomPlayer[]);
      if (secretData) setSecrets(secretData as RoomPlayerSecret[]);
      if (eventData) setEvents(eventData as GameEvent[]);
      if (peaceData) setPeaceVotes(peaceData as PeaceVote[]);

      await fetchJuryState(typedRoom.id);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load room.");
    } finally {
      setLoading(false);
    }
  }, [fetchJuryState, normalizedCode]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const supabase = getSupabaseClient();
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION") return;
      setUserId(session?.user?.id ?? null);
      void loadAll();
    });
    return () => subscription.unsubscribe();
  }, [loadAll]);

  useEffect(() => {
    if (!room?.id) return;
    const supabase = getSupabaseClient();
    const roomId = room.id;

    const channel = supabase
      .channel(`room:${roomId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "rooms", filter: `id=eq.${roomId}` },
        (payload) => {
          if (payload.new && typeof payload.new === "object" && "id" in payload.new) {
            const nextRoom = payload.new as Room;
            setRoom(nextRoom);
            // When transitioning to COMPLETED, re-fetch to unlock Fog-of-War secrets & events
            if (prevStatusRef.current !== "COMPLETED" && nextRoom.status === "COMPLETED") {
              void loadAll();
            }
            prevStatusRef.current = nextRoom.status;
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "room_players",
          filter: `room_id=eq.${roomId}`,
        },
        (payload) => {
          if (payload.eventType === "DELETE") {
            const oldRow = payload.old as { id: string };
            setPlayers((prev) => prev.filter((p) => p.id !== oldRow.id));
            return;
          }
          const row = payload.new as RoomPlayer;
          setPlayers((prev) => {
            if (row.is_kicked) {
              return prev.filter((p) => p.id !== row.id);
            }
            const exists = prev.some((p) => p.id === row.id);
            if (exists) {
              return prev.map((p) => (p.id === row.id ? row : p));
            }
            return [...prev, row];
          });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "room_player_secrets",
          filter: `room_id=eq.${roomId}`,
        },
        (payload) => {
          if (payload.eventType === "DELETE") return;
          const row = payload.new as RoomPlayerSecret;
          setSecrets((prev) => {
            const exists = prev.some((s) => s.player_id === row.player_id);
            return exists
              ? prev.map((s) => (s.player_id === row.player_id ? row : s))
              : [...prev, row];
          });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "peace_votes",
          filter: `room_id=eq.${roomId}`,
        },
        (payload) => {
          if (payload.eventType === "DELETE") return;
          const row = payload.new as PeaceVote;
          setPeaceVotes((prev) => {
            const exists = prev.some((v) => v.player_id === row.player_id);
            return exists
              ? prev.map((v) => (v.player_id === row.player_id ? row : v))
              : [...prev, row];
          });
        }
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "events_log",
          filter: `room_id=eq.${roomId}`,
        },
        (payload) => {
          const row = payload.new as GameEvent;
          setEvents((prev) => (prev.some((e) => e.id === row.id) ? prev : [...prev, row]));
          if (row.event_type === "JURY" || row.event_type === "TICK" || row.event_type === "KILL") {
            void fetchJuryState(roomId);
          }
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [fetchJuryState, loadAll, room?.id]);

  const secretsByPlayerId = useMemo(
    () => new Map(secrets.map((s) => [s.player_id, s])),
    [secrets]
  );

  const myPlayer = useMemo(
    () => (userId ? players.find((p) => p.user_id === userId) ?? null : null),
    [players, userId]
  );

  const mySecret = useMemo(
    () => (myPlayer ? secretsByPlayerId.get(myPlayer.id) ?? null : null),
    [myPlayer, secretsByPlayerId]
  );

  const myJuryVoteTargetId = useMemo(() => {
    if (!myPlayer) return null;
    return (
      allJuryVotes.find((v) => v.juror_player_id === myPlayer.id)
        ?.target_player_id ?? null
    );
  }, [allJuryVotes, myPlayer]);

  return {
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
    refresh: loadAll,
  };
}
