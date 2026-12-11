import { randomBytes, scryptSync, timingSafeEqual } from "crypto";

const PREFIX = "scrypt$";
const KEYLEN = 32;

/** 存库格式：scrypt$<salthex>$<hashhex>；旧数据可能仍是明文 */
export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, KEYLEN).toString("hex");
  return `${PREFIX}${salt}$${hash}`;
}

export function isHashedPassword(stored: string) {
  return stored.startsWith(PREFIX);
}

export function verifyPassword(password: string, stored: string) {
  if (!stored) return false;
  if (!isHashedPassword(stored)) {
    return stored === password;
  }
  const parts = stored.split("$");
  if (parts.length !== 3) return false;
  const salt = parts[1];
  const hash = parts[2];
  if (!salt || !hash) return false;
  try {
    const next = scryptSync(password, salt, KEYLEN);
    const prev = Buffer.from(hash, "hex");
    if (prev.length !== next.length) return false;
    return timingSafeEqual(prev, next);
  } catch {
    return false;
  }
}
