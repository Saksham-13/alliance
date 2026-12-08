"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getSupabaseClient } from "@/lib/supabase";

export function useServerClock() {
  const [offsetMs, setOffsetMs] = useState<number>(0);
  const offsetRef = useRef<number>(0);
  const [synced, setSynced] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const syncClock = useCallback(async () => {
    try {
      const supabase = getSupabaseClient();
      const t0 = Date.now();
      const { data, error } = await supabase.rpc("get_server_time");
      const t1 = Date.now();
      if (!error && data) {
        const serverTime = new Date(data as string).getTime();
        const clientMid = (t0 + t1) / 2;
        const nextOffset = serverTime - clientMid;
        offsetRef.current = nextOffset;
        setOffsetMs(nextOffset);
        setNowMs(Date.now() + nextOffset);
        setSynced(true);
      }
    } catch {
      // Fall back to local clock if offline
    }
  }, []);

  useEffect(() => {
    void syncClock();
    const resyncInterval = setInterval(() => {
      void syncClock();
    }, 60_000);

    const tickInterval = setInterval(() => {
      setNowMs(Date.now() + offsetRef.current);
    }, 1000);

    return () => {
      clearInterval(resyncInterval);
      clearInterval(tickInterval);
    };
  }, [syncClock]);

  const formatCountdown = useCallback(
    (targetIso: string | null) => {
      if (!targetIso) return "--:--:--";
      const diff = Math.max(0, new Date(targetIso).getTime() - nowMs);
      const totalSeconds = Math.floor(diff / 1000);
      const hours = Math.floor(totalSeconds / 3600);
      const minutes = Math.floor((totalSeconds % 3600) / 60);
      const seconds = totalSeconds % 60;
      return [hours, minutes, seconds]
        .map((n) => String(n).padStart(2, "0"))
        .join(":");
    },
    [nowMs]
  );

  return { offsetMs, synced, nowMs, formatCountdown, resync: syncClock };
}
