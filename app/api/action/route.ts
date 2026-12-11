import { NextResponse } from "next/server";
import { BizError, perform } from "@/lib/store";
import { readSession, refreshSessionCookie } from "@/lib/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request) {
  const session = readSession();
  if (!session) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const body = await req.json().catch(() => null);
  if (!body || typeof body.type !== "string") {
    return NextResponse.json({ error: "请求不正确" }, { status: 400 });
  }
  try {
    const out = perform(session.userId, session.activeRole, body.type, body.payload || {});
    refreshSessionCookie(session);
    return NextResponse.json(out);
  } catch (error) {
    if (error instanceof BizError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error(error);
    return NextResponse.json({ error: "系统繁忙，请稍后再试" }, { status: 500 });
  }
}
