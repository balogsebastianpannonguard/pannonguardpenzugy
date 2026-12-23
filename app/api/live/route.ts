import { NextResponse } from "next/server";
import { fail, requireUser, unauthorized } from "@/lib/api";
import { loadLivePayload } from "@/lib/live-server";

export const dynamic = "force-dynamic";

/** A modulok élő adatai: foglalások, menetlevelek, partnercégek (CRM), árlisták. */
export async function GET() {
  try {
    if (!(await requireUser())) return unauthorized();
    return NextResponse.json(await loadLivePayload());
  } catch (e) {
    return fail(e);
  }
}
