import { NextResponse } from "next/server";
import { getState } from "@/lib/store";
import { readSession, refreshSessionCookie } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const session = readSession();
  if (!session) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const state = getState(session.userId, session.activeRole);
  if (!state) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  refreshSessionCookie(session);
  return NextResponse.json(state);
}
