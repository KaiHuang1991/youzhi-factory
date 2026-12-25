import { NextResponse } from "next/server";
import { readThemeChoice } from "@/lib/store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json({ choice: readThemeChoice() });
}
