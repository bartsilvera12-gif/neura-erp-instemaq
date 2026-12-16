import { NextRequest, NextResponse } from "next/server";
import { getFacturasSupabaseFromAuth } from "@/lib/facturacion/facturas-service-client";
import { errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";
import { downloadSifenObject } from "@/lib/sifen/sifen-storage";
import { buildKudePdfBuffer, type KudeBranding } from "@/lib/sifen/kude-pdf";
import { kudeFallbackQrUrl, parseKudeFromSignedRdeXml } from "@/lib/sifen/parse-kude-from-signed-xml";
import type { AppSupabaseClient } from "@/lib/supabase/schema";

function dProtAutDesdeConsulta(cdc: string, consulta: unknown): string | null {
  if (!consulta || typeof consulta !== "object") return null;
  const o = consulta as Record<string, unknown>;
  const raw = o.detallePorCdc ?? o.detalle_por_cdc;
  if (!Array.isArray(raw)) return null;
  const hit = (raw as { cdc: string; dProtAut: string | null }[]).find((d) => d.cdc === cdc);
  const v = hit?.dProtAut;
  return v != null && String(v).trim() !== "" ? String(v).trim() : null;
}

async function loadKudeBranding(supabase: AppSupabaseClient, empresaId: string): Promise<KudeBranding | null> {
  const { data, error } = await supabase
    .from("empresa_sifen_config")
    .select("kude_logo_path, kude_color_primario, kude_color_primario_fill")
    .eq("empresa_id", empresaId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as {
    kude_logo_path: string | null;
    kude_color_primario: string | null;
    kude_color_primario_fill: string | null;
  };
  const clean = (v: string | null) => (v == null || String(v).trim() === "" ? null : String(v).trim());
  const colorPrimario = clean(row.kude_color_primario);
  const colorPrimarioFill = clean(row.kude_color_primario_fill);
  const logoPath = clean(row.kude_logo_path);
  let logoBytes: Uint8Array | null = null;
  if (logoPath) {
    const dl = await downloadSifenObject(supabase, logoPath);
    if (dl.ok) logoBytes = new Uint8Array(dl.data);
  }
  if (!logoBytes && !colorPrimario && !colorPrimarioFill) return null;
  return { logoBytes, colorPrimario, colorPrimarioFill };
}

/**
 * GET /api/notas-credito/[id]/sifen/kude
 * PDF KuDE de la nota de crédito electrónica, desde su XML firmado. Solo lectura:
 * no genera, firma ni envía nada a SIFEN. `download=1` → attachment.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getFacturasSupabaseFromAuth(request);
    if (!ctx) {
      return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    }
    const { auth, supabase } = ctx;
    const { id } = await params;
    const nid = id?.trim() ?? "";
    if (!nid) {
      return NextResponse.json(errorResponse("id de nota de crédito es obligatorio"), { status: 400 });
    }
    const download = request.nextUrl.searchParams.get("download") === "1";

    const { data: nc, error: errNc } = await supabase
      .from("nota_credito")
      .select("id, factura_id")
      .eq("id", nid)
      .eq("empresa_id", auth.empresa_id)
      .maybeSingle();
    if (errNc) return NextResponse.json(errorResponse(errNc.message), { status: 400 });
    if (!nc) return NextResponse.json(errorResponse("Nota de crédito no encontrada."), { status: 404 });

    const { data: fac } = await supabase
      .from("facturas")
      .select("numero_factura")
      .eq("id", (nc as { factura_id: string }).factura_id)
      .eq("empresa_id", auth.empresa_id)
      .maybeSingle();

    const { data: ne, error: errNe } = await supabase
      .from("nota_credito_electronica")
      .select("estado_sifen, xml_firmado_path, cdc, sifen_ultima_respuesta_consulta_lote")
      .eq("nota_credito_id", nid)
      .eq("empresa_id", auth.empresa_id)
      .maybeSingle();
    if (errNe) return NextResponse.json(errorResponse(errNe.message), { status: 400 });
    if (!ne) {
      return NextResponse.json(errorResponse("No hay documento electrónico para esta nota de crédito."), {
        status: 404,
      });
    }

    const estado = String(ne.estado_sifen);
    if (estado === "rechazado" || estado === "cancelado") {
      return NextResponse.json(
        errorResponse(`El KuDE no está disponible: la nota de crédito está ${estado}.`),
        { status: 403 }
      );
    }
    const xmlPath = ne.xml_firmado_path == null ? "" : String(ne.xml_firmado_path).trim();
    if (!xmlPath) {
      return NextResponse.json(errorResponse("No hay XML firmado en storage."), { status: 400 });
    }
    const dl = await downloadSifenObject(supabase, xmlPath);
    if (!dl.ok) {
      return NextResponse.json(errorResponse(`No se pudo descargar el XML firmado: ${dl.message}`), {
        status: 500,
      });
    }

    let parsed;
    try {
      parsed = parseKudeFromSignedRdeXml(dl.data.toString("utf8"));
    } catch (e) {
      const m = e instanceof Error ? e.message : "Error al leer el XML";
      return NextResponse.json(errorResponse(`XML firmado inválido: ${m}`), { status: 500 });
    }
    const cdcBd = ne.cdc == null ? "" : String(ne.cdc).trim();
    if (cdcBd && cdcBd !== parsed.cdc) {
      return NextResponse.json(errorResponse("Inconsistencia CDC: contacte soporte."), { status: 409 });
    }

    const dProtAut = dProtAutDesdeConsulta(parsed.cdc, ne.sifen_ultima_respuesta_consulta_lote);
    const qrUrl = parsed.dCarQR ?? kudeFallbackQrUrl(parsed.cdc);
    const branding = await loadKudeBranding(supabase, auth.empresa_id).catch(() => null);
    const numeroFactura = fac?.numero_factura == null ? "" : String(fac.numero_factura);

    let pdf: Buffer;
    try {
      pdf = await buildKudePdfBuffer({ parsed, numeroFactura, dProtAut, qrUrl, branding });
    } catch (e) {
      const m = e instanceof Error ? e.message : "Error al generar PDF";
      return NextResponse.json(errorResponse(m), { status: 500 });
    }

    const nro = `${parsed.timbrado.dEst}-${parsed.timbrado.dPunExp}-${parsed.timbrado.dNumDoc}`;
    const fname = `KuDE-NC-${nro.replace(/[^\w.-]+/g, "_")}-${parsed.cdc.slice(-8)}.pdf`;
    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${fname}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Error";
    return NextResponse.json(errorResponse(msg), { status: 500 });
  }
}
