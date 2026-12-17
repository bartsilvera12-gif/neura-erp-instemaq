"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { fetchWithSupabaseSession } from "@/lib/api/fetch-with-supabase-session";
import type { NotaCreditoGlobalDetailDTO, NotaCreditoEventoAuditoriaDTO } from "@/lib/nota-credito/types";
import ConsultaSetPorCdc from "@/components/sifen/ConsultaSetPorCdc";

function labelTipoEvento(t: string) {
  const m: Record<string, string> = {
    creacion: "Creación",
    validacion: "Validación",
    rechazo_negocio: "Rechazo negocio",
    cambio_estado_erp: "Cambio estado ERP",
    preparacion_sifen: "Preparación SIFEN",
    error: "Error",
    observacion_operativa: "Observación",
    anulacion_borrador: "Anulación borrador",
    xml_generado: "XML generado",
    xml_firmado: "XML firmado",
    enviado_set: "Enviado a SET",
    respuesta_set: "Respuesta SET",
    aprobado: "Aprobado SET",
    rechazado: "Rechazado SET",
    impacto_saldo_aplicado: "Impacto en saldo",
    error_envio: "Error de envío",
    cancelacion: "Cancelación SET",
    cancelacion_rechazada: "Cancelación rechazada",
  };
  return m[t] ?? t;
}

function formatFecha(iso: string | null): string {
  if (iso == null || !iso.trim()) return "—";
  try {
    return new Date(iso).toLocaleString("es-PY", { dateStyle: "short", timeStyle: "short" });
  } catch {
    return iso;
  }
}

export default function NotaCreditoDetalleClient() {
  const params = useParams();
  const id = String(params?.id ?? "");
  const [data, setData] = useState<NotaCreditoGlobalDetailDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [cancelModal, setCancelModal] = useState<"cancelar" | "reemitir" | null>(null);
  const [motivoCancel, setMotivoCancel] = useState("");
  const [cancelando, setCancelando] = useState(false);
  const [reenviando, setReenviando] = useState(false);
  const [flash, setFlash] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setErr(null);
    try {
      const res = await fetchWithSupabaseSession(`/api/notas-credito/${id}`, { cache: "no-store" });
      const j = (await res.json()) as { success?: boolean; data?: NotaCreditoGlobalDetailDTO; error?: string };
      if (!res.ok || !j.success || !j.data) {
        setData(null);
        setErr(j.error ?? "No se pudo cargar");
        return;
      }
      setData(j.data);
    } catch {
      setData(null);
      setErr("Error de red");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const ejecutarCancelacion = async (reemitir: boolean) => {
    const m = motivoCancel.trim();
    if (m.length < 5) {
      setFlash({ kind: "err", text: "El motivo es obligatorio (mínimo 5 caracteres)." });
      return;
    }
    setCancelando(true);
    setFlash({ kind: "ok", text: "Enviando cancelación al SET…" });
    try {
      const res = await fetchWithSupabaseSession(`/api/notas-credito/${id}/sifen/cancelar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ motivo: m, reemitir }),
      });
      const j = (await res.json()) as {
        success?: boolean;
        error?: string;
        data?: { nueva_nota_credito_id?: string | null; error_reemision?: string | null };
      };
      if (!res.ok || !j.success) {
        setFlash({ kind: "err", text: j.error ?? "No se pudo cancelar la nota de crédito." });
        return;
      }
      setCancelModal(null);
      setMotivoCancel("");
      if (reemitir && j.data?.nueva_nota_credito_id) {
        window.location.href = `/notas-credito/${j.data.nueva_nota_credito_id}`;
        return;
      }
      setFlash({
        kind: j.data?.error_reemision ? "err" : "ok",
        text: j.data?.error_reemision
          ? `Nota de crédito cancelada, pero no se pudo crear la nueva: ${j.data.error_reemision}`
          : "Nota de crédito cancelada: el SET confirmó la cancelación y el saldo de la factura se restituyó.",
      });
      await load();
    } catch {
      setFlash({ kind: "err", text: "Error de red" });
    } finally {
      setCancelando(false);
    }
  };

  const reenviarASet = async () => {
    setReenviando(true);
    setFlash({ kind: "ok", text: "Reenviando la nota de crédito a la SET…" });
    try {
      const res = await fetchWithSupabaseSession(`/api/notas-credito/${id}/sifen/procesar`, { method: "POST" });
      const j = (await res.json()) as { success?: boolean; error?: string };
      if (!res.ok || !j.success) {
        setFlash({ kind: "err", text: j.error ?? "No se pudo reenviar la nota de crédito." });
      } else {
        // Consulta del lote (mejor esfuerzo) para resolver la aprobación.
        await fetchWithSupabaseSession(`/api/notas-credito/${id}/sifen/consulta-lote`, { method: "POST" }).catch(() => null);
        setFlash({ kind: "ok", text: "Nota de crédito reenviada a la SET. Revisá el estado abajo." });
      }
      await load();
    } catch {
      setFlash({ kind: "err", text: "Error de red" });
    } finally {
      setReenviando(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-16 text-center text-slate-500 text-sm">
        Cargando nota de crédito…
      </div>
    );
  }
  if (err || !data) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-8">
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">{err ?? "Sin datos"}</div>
        <Link href="/notas-credito" className="inline-block mt-4 text-[#0EA5E9] text-sm font-semibold hover:underline">
          ← Volver al listado
        </Link>
      </div>
    );
  }

  const nc = data.nota_credito;
  const ne = data.nota_credito_electronica;
  const moneda = String(nc.moneda_snapshot ?? "GS");

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/notas-credito" className="text-xs font-semibold text-[#0EA5E9] hover:underline">
            ← Notas de crédito
          </Link>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">Detalle de nota de crédito</h1>
          <p className="text-xs font-mono text-slate-500 mt-0.5">{String(nc.id)}</p>
        </div>
        <Link
          href={`/facturas/${data.factura.id}`}
          className="px-3 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
        >
          Ir a factura
        </Link>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
        <h2 className="text-sm font-bold text-slate-700 uppercase tracking-wide">Datos generales</h2>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-slate-400 text-xs">Cliente</dt>
            <dd className="font-medium">
              <Link href={`/clientes/${data.cliente.id}`} className="text-[#0EA5E9] hover:underline">
                {data.cliente.display}
              </Link>
              {data.cliente.ruc ? <span className="text-slate-500 text-xs ml-1">RUC {data.cliente.ruc}</span> : null}
            </dd>
          </div>
          <div>
            <dt className="text-slate-400 text-xs">Factura</dt>
            <dd className="font-mono text-xs">{data.factura.numero_factura ?? data.factura.id}</dd>
          </div>
          <div>
            <dt className="text-slate-400 text-xs">Monto NC</dt>
            <dd className="font-bold text-amber-900 tabular-nums">
              {moneda === "USD" ? "USD" : "Gs."} {Number(nc.monto).toLocaleString(moneda === "USD" ? "en-US" : "es-PY")}
            </dd>
          </div>
          <div>
            <dt className="text-slate-400 text-xs">Estado ERP / SIFEN</dt>
            <dd className="space-x-2">
              <span className="font-semibold">{String(nc.estado_erp)}</span>
              <span className="text-slate-400">/</span>
              <span className="font-semibold">{ne?.estado_sifen != null ? String(ne.estado_sifen) : "—"}</span>
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-slate-400 text-xs">Motivo</dt>
            <dd className="text-slate-800 whitespace-pre-wrap">{String(nc.motivo ?? "")}</dd>
          </div>
          <div>
            <dt className="text-slate-400 text-xs">Creador</dt>
            <dd className="text-xs">
              {String(nc.created_by_nombre_snapshot ?? nc.created_by_email_snapshot ?? nc.created_by_user_id ?? "—")}
            </dd>
          </div>
          <div>
            <dt className="text-slate-400 text-xs">CDC (NC)</dt>
            <dd className="font-mono text-[11px] break-all">{ne?.cdc != null ? String(ne.cdc) : "—"}</dd>
          </div>
        </dl>
      </section>

      {ne?.cdc ? <ConsultaSetPorCdc cdcInicial={String(ne.cdc)} /> : null}

      {flash && (
        <div
          className={`rounded-lg border px-3 py-2 text-sm ${
            flash.kind === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-red-200 bg-red-50 text-red-900"
          }`}
        >
          {flash.text}
        </div>
      )}

      {ne && (String(nc.estado_erp) === "rechazada" || String(nc.estado_erp) === "error") && (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 space-y-2">
          <p>
            <span className="font-semibold">La SET no aprobó esta nota de crédito.</span>
            {ne.last_error ? <> {String(ne.last_error)}</> : null}
          </p>
          {/Sumatoria de los documentos asociados/i.test(String(ne.last_error ?? "")) && (
            <p className="text-xs">
              Esto pasa cuando la factura tuvo antes una nota de crédito que se canceló: la SET la sigue sumando. Reenviar
              no lo soluciona; hay que escribir a soporte de la DNIT con los datos de la factura y de la nota de crédito
              cancelada.
            </p>
          )}
          <button
            type="button"
            disabled={reenviando}
            onClick={() => void reenviarASet()}
            className="px-3 py-2 text-xs font-semibold rounded-lg bg-amber-700 text-white hover:bg-amber-800 disabled:opacity-50"
          >
            {reenviando ? "Reenviando…" : "Reenviar a la SET"}
          </button>
        </section>
      )}

      {ne && String(nc.estado_erp) === "cancelada" && (
        <section className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          <span className="font-semibold">Nota de crédito cancelada en el SET</span>
          {ne.sifen_cancelado_at ? <> el {formatFecha(String(ne.sifen_cancelado_at))}</> : null}
          {ne.sifen_cancelacion_motivo ? <> — Motivo: {String(ne.sifen_cancelacion_motivo)}</> : null}
        </section>
      )}

      {ne && data.cancelacion && String(nc.estado_erp) === "aprobada" && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
          <h2 className="text-sm font-bold text-slate-700 uppercase tracking-wide">Cancelación ante el SET</h2>
          {data.cancelacion.puede_cancelar ? (
            <>
              <p className="text-sm text-slate-700">
                Cancelable hasta <span className="font-semibold">{formatFecha(data.cancelacion.cancelable_hasta)}</span>{" "}
                ({data.cancelacion.plazo_horas} h desde la aprobación).
              </p>
              <p className="text-xs text-amber-800">
                Si la cancelás, la SET no acepta otra nota de crédito sobre la misma factura hasta que soporte de la DNIT lo
                resuelva (hay que escribirles).
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMotivoCancel("");
                    setCancelModal("cancelar");
                  }}
                  className="px-3 py-2 text-xs font-semibold rounded-lg bg-rose-700 text-white hover:bg-rose-800"
                >
                  Cancelar nota de crédito
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMotivoCancel("");
                    setCancelModal("reemitir");
                  }}
                  className="px-3 py-2 text-xs font-semibold rounded-lg border border-rose-300 text-rose-800 hover:bg-rose-50"
                >
                  Cancelar y reemitir
                </button>
              </div>
            </>
          ) : (
            <p className="text-sm text-slate-600">Ya no se puede cancelar. {data.cancelacion.motivo_bloqueo ?? ""}</p>
          )}
        </section>
      )}

      {cancelModal != null && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-5 space-y-4 border border-slate-200">
            <h4 className="text-sm font-bold text-slate-900">
              {cancelModal === "reemitir" ? "Cancelar y reemitir nota de crédito" : "Cancelar nota de crédito (SET)"}
            </h4>
            <p className="text-xs text-slate-600 leading-relaxed">
              Se enviará el <span className="font-semibold">evento de cancelación al SET</span>. Solo si lo acepta, la
              nota de crédito pasa a cancelada y el monto vuelve al saldo de la factura.
              {cancelModal === "reemitir" ? " Después se crea una nota de crédito nueva con los mismos datos." : ""}
            </p>
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 leading-relaxed">
              <span className="font-semibold">Importante:</span> la cancelación no se puede deshacer. Después de cancelar,
              la SET <span className="font-semibold">rechaza cualquier nota de crédito nueva sobre esta misma factura</span>{" "}
              (error 2417), porque sigue contando la cancelada. Para poder emitir la nueva hay que escribir a{" "}
              <span className="font-semibold">soporte de la DNIT</span> con los datos de la factura y de esta nota de
              crédito. Mientras tanto, la factura queda vigente sin nota de crédito.
            </div>
            <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide">
              Motivo de la cancelación (obligatorio)
              <textarea
                value={motivoCancel}
                onChange={(e) => setMotivoCancel(e.target.value)}
                rows={3}
                className="mt-1 w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0EA5E9]"
                placeholder="Ej.: receptor emitido a nombre del contacto"
              />
            </label>
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={cancelando}
                onClick={() => {
                  setCancelModal(null);
                  setMotivoCancel("");
                }}
                className="px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cerrar
              </button>
              <button
                type="button"
                disabled={cancelando}
                onClick={() => void ejecutarCancelacion(cancelModal === "reemitir")}
                className="px-3 py-2 text-xs font-semibold rounded-lg bg-rose-700 text-white hover:bg-rose-800 disabled:opacity-50"
              >
                {cancelando ? "Procesando…" : "Confirmar cancelación"}
              </button>
            </div>
          </div>
        </div>
      )}

      {ne && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-2">
          <h2 className="text-sm font-bold text-slate-700 uppercase tracking-wide">Documento electrónico (SIFEN)</h2>
          <dl className="grid grid-cols-1 gap-2 text-xs font-mono text-slate-600 break-all">
            <div>
              <dt className="text-slate-400 font-sans">xml_path</dt>
              <dd>{ne.xml_path != null ? String(ne.xml_path) : "—"}</dd>
            </div>
            <div>
              <dt className="text-slate-400 font-sans">xml_firmado_path</dt>
              <dd>{ne.xml_firmado_path != null ? String(ne.xml_firmado_path) : "—"}</dd>
            </div>
            <div>
              <dt className="text-slate-400 font-sans">kude_url</dt>
              <dd>{ne.kude_url != null ? String(ne.kude_url) : "—"}</dd>
            </div>
            <div>
              <dt className="text-slate-400 font-sans">last_error</dt>
              <dd className="text-red-800">{ne.last_error != null ? String(ne.last_error) : "—"}</dd>
            </div>
            <div>
              <dt className="text-slate-400 font-sans">sifen_aprobado_at</dt>
              <dd>{ne.sifen_aprobado_at != null ? String(ne.sifen_aprobado_at) : "—"}</dd>
            </div>
          </dl>
          <details className="text-xs">
            <summary className="cursor-pointer text-[#0EA5E9] font-semibold">Respuestas SET (JSON)</summary>
            <pre className="mt-2 max-h-64 overflow-auto rounded bg-slate-50 p-2 text-[10px]">
              {JSON.stringify(
                {
                  sifen_ultima_respuesta_recibe_lote: ne.sifen_ultima_respuesta_recibe_lote,
                  sifen_ultima_respuesta_consulta_lote: ne.sifen_ultima_respuesta_consulta_lote,
                  last_response_json: ne.last_response_json,
                },
                null,
                2
              )}
            </pre>
          </details>
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <h2 className="text-sm font-bold text-slate-700 uppercase tracking-wide">Auditoría / eventos</h2>
        {data.eventos.length === 0 ? (
          <p className="text-sm text-slate-400">Sin eventos registrados.</p>
        ) : (
          <ul className="space-y-4">
            {data.eventos.map((ev: NotaCreditoEventoAuditoriaDTO) => (
              <li key={ev.id} className="border-l-4 border-sky-400 pl-4 py-1">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="text-sm font-bold text-slate-800">{labelTipoEvento(ev.tipo_evento)}</span>
                  <span className="text-xs text-slate-400">
                    {new Date(ev.created_at).toLocaleString("es-PY", { dateStyle: "short", timeStyle: "medium" })}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">Actor: {ev.actor_user_id ?? "—"}</p>
                <pre className="mt-2 max-h-48 overflow-auto rounded bg-slate-50 p-2 text-[10px] text-slate-700">
                  {JSON.stringify(ev.detalle_json, null, 2)}
                </pre>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
