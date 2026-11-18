import { cookies } from "next/headers";
import type { Role } from "./types";

export const COOKIE = "yz_session";

export interface SessionToken {
  userId: string;
  activeRole: Role;
}

export function encodeSession(token: SessionToken) {
  return Buffer.from(JSON.stringify(token), "utf8").toString("base64url");
}

export function decodeSession(raw?: string): SessionToken | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as SessionToken;
    if (!data || typeof data.userId !== "string" || typeof data.activeRole !== "string") return null;
    return data;
  } catch {
    return null;
  }
}

export function readSession() {
  return decodeSession(cookies().get(COOKIE)?.value);
}
