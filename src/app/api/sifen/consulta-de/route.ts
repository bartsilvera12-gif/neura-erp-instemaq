import { NextRequest, NextResponse } from "next/server";
import { getTenantSupabaseFromAuthWithRol } from "@/lib/supabase/tenant-api";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";
import { consultarDeServerSide } from "@/lib/sifen/server/consultar-de-server-side";

/**
 * POST /api/sifen/consulta-de  Body: { cdc: string }
 * Consulta a la SET (WS siConsDE) el estado de un documento electrónico por su CDC:
 * si existe, su número de autorización y los eventos registrados (p. ej. cancelación).
 * Solo lectura.
 */
export async function POST(request: NextRequest) {
  try {
    const ctx = await getTenantSupabaseFromAuthWithRol(request);
    if (!ctx) {
      return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(errorResponse("Cuerpo JSON inválido"), { status: 400 });
    }
    const raw = body != null && typeof body === "object" ? (body as Record<string, unknown>).cdc : null;
    const cdc = String(raw ?? "").replace(/\D/g, "");
    if (cdc.length !== 44) {
      return NextResponse.json(errorResponse(`El CDC debe tener 44 dígitos (tiene ${cdc.length}).`), { status: 400 });
    }
    const res = await consultarDeServerSide({ supabase: ctx.supabase, empresaId: ctx.auth.empresa_id, cdc });
    if (!res.ok) {
      return NextResponse.json(errorResponse(res.error), { status: 502 });
    }
    return NextResponse.json(successResponse(res.data));
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Error";
    return NextResponse.json(errorResponse(msg), { status: 500 });
  }
}
