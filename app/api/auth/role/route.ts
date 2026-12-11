import { NextResponse } from "next/server";
import { getState, userById } from "@/lib/store";
import { COOKIE, encodeSession, readSession, sessionCookieOptions } from "@/lib/session";
import type { Role } from "@/lib/types";
import { cookies } from "next/headers";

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
  cookies().set(COOKIE, encodeSession({ userId: user.id, activeRole: role }), sessionCookieOptions());
  const state = getState(user.id, role);
  return NextResponse.json(state);
}
