import { createHmac, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import fs from "fs";
import path from "path";
import type { Role } from "./types";

export const COOKIE = "yz_session";
/** 登录态有效期（秒） */
export const SESSION_MAX_AGE = 60 * 60;

export interface SessionToken {
  userId: string;
  activeRole: Role;
  /** 过期时间戳 ms */
  exp?: number;
}

function sessionSecret() {
  const fromEnv = String(process.env.SESSION_SECRET || "").trim();
  if (fromEnv.length >= 16) return fromEnv;
  const file = path.join(process.cwd(), "data", ".session-secret");
  try {
    if (fs.existsSync(file)) {
      const raw = fs.readFileSync(file, "utf8").trim();
      if (raw.length >= 16) return raw;
    }
  } catch {
    /* ignore */
  }
  const generated = createHmac("sha256", "youzhi-factory").update(`${Date.now()}-${Math.random()}`).digest("hex");
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, generated, "utf8");
  } catch {
    /* ignore */
  }
  return generated;
}

function sign(payload: string) {
  return createHmac("sha256", sessionSecret()).update(payload).digest("base64url");
}

export function encodeSession(token: SessionToken) {
  const body = {
    userId: token.userId,
    activeRole: token.activeRole,
    exp: Date.now() + SESSION_MAX_AGE * 1000,
  };
  const payload = Buffer.from(JSON.stringify(body), "utf8").toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function decodeSession(raw?: string): SessionToken | null {
  if (!raw) return null;
  try {
    // 新格式 payload.sig
    if (raw.includes(".")) {
      const [payload, sig] = raw.split(".");
      if (!payload || !sig) return null;
      const expected = sign(payload);
      const a = Buffer.from(sig);
      const b = Buffer.from(expected);
      if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
      const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as SessionToken;
      if (!data || typeof data.userId !== "string" || typeof data.activeRole !== "string") return null;
      if (typeof data.exp === "number" && Date.now() > data.exp) return null;
      return { userId: data.userId, activeRole: data.activeRole, exp: data.exp };
    }
    // 拒绝旧的无签名 base64（防止伪造）
    return null;
  } catch {
    return null;
  }
}

export function readSession() {
  return decodeSession(cookies().get(COOKIE)?.value);
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: SESSION_MAX_AGE,
    secure: process.env.NODE_ENV === "production",
  };
}

/** 刷新登录 Cookie（滑动续期） */
export function refreshSessionCookie(token: SessionToken) {
  cookies().set(COOKIE, encodeSession({ userId: token.userId, activeRole: token.activeRole }), sessionCookieOptions());
}
