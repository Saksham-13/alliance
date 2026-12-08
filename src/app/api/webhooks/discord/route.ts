import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const DISCORD_WEBHOOK_PREFIXES = [
  "https://discord.com/api/webhooks/",
  "https://discordapp.com/api/webhooks/",
];

function isValidDiscordWebhook(url: string | null | undefined): url is string {
  if (!url) return false;
  return DISCORD_WEBHOOK_PREFIXES.some((prefix) => url.startsWith(prefix));
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      roomId?: string;
      eventId?: number;
      title?: string;
      description?: string;
    };

    if (!body.roomId || !body.title) {
      return NextResponse.json(
        { error: "roomId and title are required" },
        { status: 400 }
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !supabaseAnonKey) {
      return NextResponse.json(
        { error: "Supabase env vars missing" },
        { status: 500 }
      );
    }

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false },
    });

    const { data: room, error: roomErr } = await supabase
      .from("rooms")
      .select("id, room_code, discord_webhook_url")
      .eq("id", body.roomId)
      .single();

    if (roomErr || !room) {
      return NextResponse.json({ error: "Room not found" }, { status: 404 });
    }

    if (!isValidDiscordWebhook(room.discord_webhook_url)) {
      return NextResponse.json({ skipped: true, reason: "No valid Discord webhook configured" });
    }

    // Verify public event exists if eventId was supplied
    if (body.eventId !== undefined) {
      const { data: ev } = await supabase
        .from("events_log")
        .select("id, is_public")
        .eq("id", body.eventId)
        .eq("room_id", room.id)
        .eq("is_public", true)
        .maybeSingle();

      if (!ev) {
        return NextResponse.json(
          { error: "Public event not found" },
          { status: 403 }
        );
      }
    }

    const discordRes = await fetch(room.discord_webhook_url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "ALLIANCE Command",
        embeds: [
          {
            title: `[${room.room_code}] ${body.title}`,
            description: body.description ?? "",
            color: 0xf59e0b,
            timestamp: new Date().toISOString(),
          },
        ],
      }),
    });

    if (!discordRes.ok) {
      return NextResponse.json(
        { error: `Discord returned ${discordRes.status}` },
        { status: 502 }
      );
    }

    return NextResponse.json({ delivered: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Webhook relay failed" },
      { status: 500 }
    );
  }
}
