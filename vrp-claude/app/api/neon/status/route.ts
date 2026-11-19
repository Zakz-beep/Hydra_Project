import { NextResponse } from "next/server";
import { getNeonDbHealth } from "@/app/lib/db/neon";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const health = await getNeonDbHealth();
    return NextResponse.json({
      ok: true,
      neon: health,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json(
      {
        ok: false,
        error: message,
      },
      { status: 500 }
    );
  }
}

