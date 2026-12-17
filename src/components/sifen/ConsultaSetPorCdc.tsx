"use client";

import { useState } from "react";
import { fetchWithSupabaseSession } from "@/lib/api/fetch-with-supabase-session";
import type { ConsultaDeResultado } from "@/lib/sifen/consulta-de-sifen";

const TIPO_EVENTO: Record<string, string> = {
  cancelacion: "Cancelación",
  inutilizacion: "Inutilización",
  conformidad: "Conformidad del receptor",
  disconformidad: "Disconformidad del receptor",
  desconocimiento: "Desconocimiento del receptor",
  notificacion: "Notificación de recepción",
};

function formatGs(v: string | null): string {
  if (!v) return "—";
  const n = Number(v);
  return Number.isFinite(n) ? `Gs. ${n.toLocaleString("es-PY")}` : v;
}

/**
 * Consulta directa a la SET (WS Consulta DE) por CDC: muestra si el documento existe,
 * su autorización y los eventos (cancelación, etc.). Solo lectura.
 */
export default function ConsultaSetPorCdc({ cdcInicial }: { cdcInicial?: string | null }) {
  const [cdc, setCdc] = useState(String(cdcInicial ?? ""));
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<ConsultaDeResultado | null>(null);
  const [verCrudo, setVerCrudo] = useState(false);

  const consultar = async () => {
    setCargando(true);
    setError(null);
    setRes(null);
    try {
      const r = await fetchWithSupabaseSession("/api/sifen/consulta-de", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cdc }),
      });
      const j = (await r.json()) as { success?: boolean; data?: ConsultaDeResultado; error?: string };
      if (!r.ok || !j.success || !j.data) {
        setError(j.error ?? "No se pudo consultar a la SET.");
        return;
      }
      setRes(j.data);
    } catch {
      setError("Error de red al consultar a la SET.");
    } finally {
      setCargando(false);
    }
  };

  const cdcLimpio = cdc.replace(/\D/g, "");

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
      <h2 className="text-sm font-bold text-slate-700 uppercase tracking-wide">Consultar en la SET por CDC</h2>
      <p className="text-xs text-slate-500">
        Pregunta directamente a la SET el estado actual del documento (aprobado, cancelado o inexistente). No modifica nada.
      </p>
      <div className="flex flex-wrap gap-2">
        <input
          value={cdc}
          onChange={(e) => setCdc(e.target.value)}
          placeholder="CDC de 44 dígitos"
          className="flex-1 min-w-[280px] rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
        />
        <button
          type="button"
          disabled={cargando || cdcLimpio.length !== 44}
          onClick={() => void consultar()}
          className="px-3 py-2 text-xs font-semibold rounded-lg bg-slate-800 text-white hover:bg-slate-900 disabled:opacity-50"
        >
          {cargando ? "Consultando…" : "Consultar en la SET"}
        </button>
      </div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">{error}</div>}

      {res && (
        <div className="space-y-3 text-sm">
          {res.soapFault ? (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-900">
              La SET devolvió un error: {res.faultString ?? "sin detalle"}
            </div>
          ) : !res.encontrado ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
              <span className="font-semibold">La SET no tiene este documento como vigente.</span>{" "}
              {res.dMsgRes ?? ""} {res.dCodRes ? `(código ${res.dCodRes})` : ""}
            </div>
          ) : res.cancelado ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-900">
              <span className="font-semibold">Documento CANCELADO en la SET.</span>{" "}
              {res.dCodRes ? `(${res.dMsgRes ?? ""} — código ${res.dCodRes})` : ""}
            </div>
          ) : (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">
              <span className="font-semibold">Documento vigente (aprobado) en la SET.</span>{" "}
              {res.dCodRes ? `(${res.dMsgRes ?? ""} — código ${res.dCodRes})` : ""}
            </div>
          )}

          {res.encontrado && (
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
              {res.documento?.tipo && (
                <div>
                  <dt className="text-slate-400 text-xs">Tipo</dt>
                  <dd>{res.documento.tipo}</dd>
                </div>
              )}
              {res.documento?.numero && (
                <div>
                  <dt className="text-slate-400 text-xs">Número</dt>
                  <dd className="font-mono">{res.documento.numero}</dd>
                </div>
              )}
              {res.documento?.fechaEmision && (
                <div>
                  <dt className="text-slate-400 text-xs">Fecha de emisión</dt>
                  <dd>{res.documento.fechaEmision}</dd>
                </div>
              )}
              {res.dProtAut && (
                <div>
                  <dt className="text-slate-400 text-xs">N° de autorización</dt>
                  <dd className="font-mono">{res.dProtAut}</dd>
                </div>
              )}
              {res.documento?.nombreReceptor && (
                <div>
                  <dt className="text-slate-400 text-xs">Receptor</dt>
                  <dd>
                    {res.documento.nombreReceptor}
                    {res.documento.rucReceptor ? ` — RUC ${res.documento.rucReceptor}` : ""}
                  </dd>
                </div>
              )}
              {res.documento?.total && (
                <div>
                  <dt className="text-slate-400 text-xs">Total</dt>
                  <dd>{formatGs(res.documento.total)}</dd>
                </div>
              )}
              {res.documento?.cdcAsociado && (
                <div className="sm:col-span-2">
                  <dt className="text-slate-400 text-xs">Documento asociado (CDC)</dt>
                  <dd className="font-mono text-[11px] break-all">{res.documento.cdcAsociado}</dd>
                </div>
              )}
            </dl>
          )}

          {res.eventos.length > 0 && (
            <div>
              <p className="text-slate-400 text-xs mb-1">Eventos registrados en la SET</p>
              <ul className="space-y-1">
                {res.eventos.map((e, i) => (
                  <li key={i} className="text-sm">
                    <span className="font-semibold">{TIPO_EVENTO[e.tipo] ?? e.tipo}</span>
                    {e.fecha ? ` — ${e.fecha}` : ""}
                    {e.motivo ? ` — Motivo: ${e.motivo}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {res.dFecProc && <p className="text-xs text-slate-400">Consultado en la SET: {res.dFecProc}</p>}

          <button type="button" onClick={() => setVerCrudo((v) => !v)} className="text-xs text-slate-500 underline">
            {verCrudo ? "Ocultar respuesta completa" : "Ver respuesta completa de la SET"}
          </button>
          {verCrudo && (
            <pre className="max-h-72 overflow-auto rounded bg-slate-50 p-2 text-[10px] text-slate-700 whitespace-pre-wrap break-all">
              {res.respuestaCruda}
            </pre>
          )}
        </div>
      )}
    </section>
  );
}
