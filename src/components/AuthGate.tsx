"use client";

import { useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { Shield, LogOut, UserCheck } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";

interface AuthGateProps {
  redirectPath?: string;
  onUserChange?: (user: User | null) => void;
  compact?: boolean;
}

export function AuthGate({ redirectPath = "/", onUserChange, compact = false }: AuthGateProps) {
  const [user, setUser] = useState<User | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const onUserChangeRef = useRef(onUserChange);

  useEffect(() => {
    onUserChangeRef.current = onUserChange;
  }, [onUserChange]);

  useEffect(() => {
    const supabase = getSupabaseClient();
    let lastUserId: string | null | undefined = undefined;

    void supabase.auth.getSession().then(({ data }) => {
      const current = data.session?.user ?? null;
      setUser(current);
      if (lastUserId !== (current?.id ?? null)) {
        lastUserId = current?.id ?? null;
        onUserChangeRef.current?.(current);
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_ev, session) => {
      const next = session?.user ?? null;
      setUser(next);
      if (lastUserId !== (next?.id ?? null)) {
        lastUserId = next?.id ?? null;
        onUserChangeRef.current?.(next);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  const signInWithOAuth = async (provider: "discord" | "google") => {
    setBusy(true);
    setMsg(null);
    try {
      const supabase = getSupabaseClient();
      const redirectTo =
        typeof window !== "undefined"
          ? `${window.location.origin}${redirectPath}`
          : undefined;
      const { error } = await supabase.auth.signInWithOAuth({
        provider,
        options: { redirectTo },
      });
      if (error) setMsg(error.message);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "OAuth sign-in failed.");
    } finally {
      setBusy(false);
    }
  };

  const signInGuest = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.auth.signInAnonymously();
      if (error) setMsg(error.message);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Guest sign-in failed.");
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    setBusy(true);
    try {
      const supabase = getSupabaseClient();
      await supabase.auth.signOut();
    } finally {
      setBusy(false);
    }
  };

  if (user) {
    const label = user.is_anonymous
      ? `Guest Session (${user.id.slice(0, 6)})`
      : user.email || user.user_metadata?.full_name || "Authenticated Commander";

    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/70 px-3.5 py-2.5 text-xs">
        <div className="flex items-center gap-2 text-emerald-300">
          <UserCheck className="h-4 w-4 shrink-0" />
          <span className="font-medium">{label}</span>
          {user.is_anonymous && (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
              Use a 4-digit PIN to reclaim seats across devices
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={signOut}
          disabled={busy}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1 text-slate-300 transition hover:border-slate-500 hover:text-white"
        >
          <LogOut className="h-3.5 w-3.5" />
          Switch
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      {!compact && (
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
          <Shield className="h-4 w-4 text-amber-400" />
          Commander Identity (Zero Passwords)
        </div>
      )}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => signInWithOAuth("discord")}
          className="min-h-[44px] rounded-lg bg-[#5865F2] px-3 py-2 text-sm font-semibold text-white transition hover:bg-[#4752C4] disabled:opacity-50"
        >
          Continue with Discord
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => signInWithOAuth("google")}
          className="min-h-[44px] rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm font-semibold text-slate-100 transition hover:bg-slate-700 disabled:opacity-50"
        >
          Continue with Google
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={signInGuest}
          className="min-h-[44px] rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm font-semibold text-amber-300 transition hover:bg-amber-500/20 disabled:opacity-50"
        >
          Play as Guest
        </button>
      </div>
      {msg && <p className="text-xs text-rose-400">{msg}</p>}
    </div>
  );
}
