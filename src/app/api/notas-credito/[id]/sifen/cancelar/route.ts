import { NextRequest, NextResponse } from "next/server";
import { getTenantSupabaseFromAuthWithRol } from "@/lib/supabase/tenant-api";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";
import {
  buildSifenCancelacionPreview,
  normalizePlazoCancelacionHoras,
} from "@/lib/sifen/sifen-cancelacion-rules";
import { cancelarDeEnSetServerSide } from "@/lib/sifen/server/cancelar-de-server-side";
import { createNotaCreditoBorrador } from "@/lib/nota-credito/create-nota-credito";
import { emitirNcServerSide } from "@/lib/nota-credito/emitir-nc-server-side";

function trimMotivo(raw: unknown): string | null {
  if (raw == null) return null;
  const s = String(raw).trim();
  return s.length > 0 ? s : null;
}

/**
 * POST /api/notas-credito/[id]/sifen/cancelar
 * Body: { motivo: string, reemitir?: boolean }
 * Envía el evento de cancelación al SET (48 h desde la aprobación). Solo si el SET acepta:
 * la NC pasa a "cancelada", se devuelve su monto al saldo de la factura y, si `reemitir`,
 * se crea y emite una NC nueva con los mismos datos.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getTenantSupabaseFromAuthWithRol(request);
    if (!ctx) {
      return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    }
    const { auth, supabase } = ctx;
    const { id } = await params;
    const nid = id?.trim() ?? "";
    if (!nid) {
      return NextResponse.json(errorResponse("id obligatorio"), { status: 400 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(errorResponse("Cuerpo JSON inválido"), { status: 400 });
    }
    const b = body != null && typeof body === "object" ? (body as Record<string, unknown>) : {};
    const motivo = trimMotivo(b.motivo);
    const reemitir = b.reemitir === true;
    if (motivo == null || motivo.length < 5) {
      return NextResponse.json(
        errorResponse("El motivo es obligatorio (mínimo 5 caracteres) para registrar la cancelación."),
        { status: 400 }
      );
    }
    if (motivo.length > 2000) {
      return NextResponse.json(errorResponse("El motivo no puede superar 2000 caracteres."), { status: 400 });
    }

    const empresaId = auth.empresa_id;
    const { data: nc, error: errNc } = await supabase
      .from("nota_credito")
      .select("id, factura_id, monto, motivo, observacion_interna, estado_erp")
      .eq("id", nid)
      .eq("empresa_id", empresaId)
      .maybeSingle();
    if (errNc) return NextResponse.json(errorResponse(errNc.message), { status: 400 });
    if (!nc) return NextResponse.json(errorResponse("Nota de crédito no encontrada"), { status: 404 });
    if (String(nc.estado_erp) !== "aprobada") {
      return NextResponse.json(
        errorResponse("Solo se puede cancelar una nota de crédito aprobada por el SET."),
        { status: 409 }
      );
    }

    const [{ data: ne }, { data: cfg }] = await Promise.all([
      supabase
        .from("nota_credito_electronica")
        .select("id, estado_sifen, cdc, sifen_aprobado_at, sifen_cancelado_at")
        .eq("nota_credito_id", nid)
        .eq("empresa_id", empresaId)
        .maybeSingle(),
      supabase
        .from("empresa_sifen_config")
        .select("sifen_plazo_cancelacion_horas")
        .eq("empresa_id", empresaId)
        .maybeSingle(),
    ]);
    if (!ne) {
      return NextResponse.json(errorResponse("No hay documento electrónico asociado a esta nota de crédito."), {
        status: 409,
      });
    }

    const plazo = normalizePlazoCancelacionHoras(
      cfg != null ? (cfg as { sifen_plazo_cancelacion_horas?: unknown }).sifen_plazo_cancelacion_horas : 48
    );
    const preview = buildSifenCancelacionPreview({
      estadoSifen: ne.estado_sifen == null ? null : String(ne.estado_sifen),
      sifenAprobadoAtIso: ne.sifen_aprobado_at == null ? null : String(ne.sifen_aprobado_at),
      sifenCanceladoAtIso: ne.sifen_cancelado_at == null ? null : String(ne.sifen_cancelado_at),
      plazoHoras: plazo,
      pagosCount: 0,
      nowMs: Date.now(),
    });
    if (!preview.puede_cancelar) {
      return NextResponse.json(
        errorResponse(preview.motivo_bloqueo ?? "No se puede cancelar la nota de crédito."),
        { status: 409 }
      );
    }

    const cdc = String(ne.cdc ?? "").trim();
    if (cdc.length !== 44) {
      return NextResponse.json(
        errorResponse("La nota de crédito no tiene CDC válido; no se puede cancelar ante el SET."),
        { status: 409 }
      );
    }

    const nowIso = new Date().toISOString();
    const insertEvento = (tipo: string, detalle: Record<string, unknown>) =>
      supabase.from("nota_credito_evento").insert({
        empresa_id: empresaId,
        nota_credito_id: nid,
        actor_user_id: auth.user.id,
        tipo_evento: tipo,
        detalle_json: detalle,
      });

    const setRes = await cancelarDeEnSetServerSide({ supabase, empresaId, cdc, motivo });
    if (!setRes.aceptado) {
      await insertEvento("cancelacion_rechazada", {
        motivo,
        rechazado_en: nowIso,
        set_cod_res: setRes.dCodRes,
        set_msg_res: setRes.dMsgRes,
        set_http_status: setRes.httpStatus,
        error: setRes.error,
      });
      const codTxt = setRes.dCodRes ? ` (código ${setRes.dCodRes})` : "";
      const msgTxt = setRes.dMsgRes ?? setRes.error ?? "sin detalle";
      return NextResponse.json(
        errorResponse(
          `El SET no aceptó la cancelación${codTxt}: ${msgTxt}. La nota de crédito sigue vigente; podés reintentar.`
        ),
        { status: 502 }
      );
    }

    // SET aceptó: marcar DE cancelado.
    const { error: errUpNe } = await supabase
      .from("nota_credito_electronica")
      .update({
        estado_sifen: "cancelado",
        sifen_cancelado_at: nowIso,
        sifen_cancelacion_motivo: motivo,
        last_error: null,
        error: null,
      })
      .eq("id", ne.id)
      .eq("empresa_id", empresaId);
    if (errUpNe) {
      return NextResponse.json(
        errorResponse(
          `El SET aceptó la cancelación pero no se pudo actualizar el documento localmente: ${errUpNe.message}. La nota de crédito está cancelada en el SET.`
        ),
        { status: 500 }
      );
    }

    await supabase
      .from("nota_credito")
      .update({ estado_erp: "cancelada", updated_at: nowIso })
      .eq("id", nid)
      .eq("empresa_id", empresaId);

    // Devolver el monto de la NC al saldo de la factura (sin superar el monto de la factura).
    const { data: fac } = await supabase
      .from("facturas")
      .select("id, estado, saldo, monto")
      .eq("id", String(nc.factura_id))
      .eq("empresa_id", empresaId)
      .maybeSingle();
    let saldoNuevo: number | null = null;
    if (fac) {
      const saldoAct = Number(fac.saldo ?? 0);
      const montoFac = Number(fac.monto ?? 0);
      saldoNuevo = Math.min(saldoAct + Number(nc.monto), montoFac > 0 ? montoFac : saldoAct + Number(nc.monto));
      const estadoNuevo = String(fac.estado) === "Corregida NC" && saldoNuevo > 0.0001 ? "Pendiente" : String(fac.estado);
      await supabase
        .from("facturas")
        .update({ saldo: saldoNuevo, estado: estadoNuevo, updated_at: nowIso })
        .eq("id", String(fac.id))
        .eq("empresa_id", empresaId);
    }

    await insertEvento("cancelacion", {
      motivo,
      cancelado_en: nowIso,
      set_cod_res: setRes.dCodRes,
      set_msg_res: setRes.dMsgRes,
      factura_id: String(nc.factura_id),
      monto_nc: Number(nc.monto),
      factura_saldo_nuevo: saldoNuevo,
      reemitir,
    });

    let nuevaNcId: string | null = null;
    let errorReemision: string | null = null;
    if (reemitir) {
      const created = await createNotaCreditoBorrador({
        supabase,
        empresaId,
        facturaId: String(nc.factura_id),
        authUserId: auth.user.id,
        authEmail: auth.user.email ?? null,
        authNombre: auth.nombre ?? null,
        motivo: String(nc.motivo),
        observacionInterna: nc.observacion_interna == null ? null : String(nc.observacion_interna),
      });
      if (created.ok) {
        nuevaNcId = created.nota_credito_id;
        void emitirNcServerSide({ auth, supabase, notaCreditoId: created.nota_credito_id });
      } else {
        errorReemision = created.error;
      }
    }

    return NextResponse.json(
      successResponse({
        nota_credito_id: nid,
        set_cod_res: setRes.dCodRes,
        set_msg_res: setRes.dMsgRes,
        nueva_nota_credito_id: nuevaNcId,
        error_reemision: errorReemision,
      })
    );
  } catch (e) {
    return NextResponse.json(errorResponse(e instanceof Error ? e.message : "Error"), { status: 500 });
  }
}
