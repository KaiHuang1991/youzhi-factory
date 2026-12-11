import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { authenticate } from "@/lib/store";
import { COOKIE, encodeSession, sessionCookieOptions } from "@/lib/session";
import type { Role } from "@/lib/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const user = authenticate(String(body.username || ""), String(body.password || ""));
  if (!user) return NextResponse.json({ error: "账号或密码不正确" }, { status: 401 });
  const wanted = body.role as Role;
  const activeRole = user.roles.includes(wanted) ? wanted : user.roles[0];
  cookies().set(COOKIE, encodeSession({ userId: user.id, activeRole }), sessionCookieOptions());
  return NextResponse.json({ ok: true, activeRole, name: user.name });
}
