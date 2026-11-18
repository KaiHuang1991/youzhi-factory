import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getState, userById } from "@/lib/store";
import { COOKIE, encodeSession, readSession } from "@/lib/session";
import type { Role } from "@/lib/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const session = readSession();
  if (!session) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const role = body.role as Role;
  const user = userById(session.userId);
  if (!user || !user.roles.includes(role)) {
    return NextResponse.json({ error: "没有这个身份" }, { status: 403 });
  }
  cookies().set(COOKIE, encodeSession({ userId: user.id, activeRole: role }), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  const state = getState(user.id, role);
  return NextResponse.json(state);
}
