import { NextResponse } from "next/server";

export function GET() {
  return NextResponse.json({ ok: true, service: "aivid-backend" }, {
    headers: { "Cache-Control": "no-store" },
  });
}
