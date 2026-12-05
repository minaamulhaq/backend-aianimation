import { NextRequest, NextResponse } from "next/server";
import { studioDatabase } from "@/lib/supabase/admin";

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const response = (body: unknown, status = 200) => NextResponse.json(body, {
  status,
  headers: { "Cache-Control": "no-store" },
});

export async function POST(request: NextRequest) {
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > 4096) return response({ error: "Request is too large." }, 413);

  const payload = await request.json().catch(() => null);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return response({ error: "Enter a valid email address." }, 400);
  }

  const body = payload as Record<string, unknown>;
  // Quietly accept bot submissions without saving them or revealing the honeypot.
  if (typeof body.website === "string" && body.website.trim()) return response({ ok: true });

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (email.length > 254 || !emailPattern.test(email)) {
    return response({ error: "Enter a valid email address." }, 400);
  }

  try {
    const db = await studioDatabase();
    const { error } = await db.from("beta_registrations").insert({ email });
    if (error?.code === "23505") return response({ ok: true });
    if (error) {
      console.error("Beta registration insert failed:", error);
      return response({ error: "We couldn't save your email right now. Please try again." }, 503);
    }
    return response({ ok: true });
  } catch (error) {
    console.error("POST /api/beta-registrations failed:", error);
    return response({ error: "We couldn't save your email right now. Please try again." }, 503);
  }
}
