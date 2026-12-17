/**
 * Endpoints WSDL SIFEN (TEST y producción). POST al .wsdl, como documenta la SET / integraciones de referencia.
 */
import type { AmbienteSifen } from "./types";

export const SIFEN_WS = {
  test: {
    recepLote: "https://sifen-test.set.gov.py/de/ws/async/recibe-lote.wsdl",
    consultaLote: "https://sifen-test.set.gov.py/de/ws/consultas/consulta-lote.wsdl",
    recibeSync: "https://sifen-test.set.gov.py/de/ws/sync/recibe.wsdl",
    // Endpoint correcto de eventos (cancelación): `evento.wsdl` (NO `recibe-evento.wsdl`).
    eventos: "https://sifen-test.set.gov.py/de/ws/eventos/evento.wsdl",
    consultaDe: "https://sifen-test.set.gov.py/de/ws/consultas/consulta.wsdl",
  },
  produccion: {
    recepLote: "https://sifen.set.gov.py/de/ws/async/recibe-lote.wsdl",
    consultaLote: "https://sifen.set.gov.py/de/ws/consultas/consulta-lote.wsdl",
    recibeSync: "https://sifen.set.gov.py/de/ws/sync/recibe.wsdl",
    eventos: "https://sifen.set.gov.py/de/ws/eventos/evento.wsdl",
    consultaDe: "https://sifen.set.gov.py/de/ws/consultas/consulta.wsdl",
  },
} as const satisfies Record<
  AmbienteSifen,
  { recepLote: string; consultaLote: string; recibeSync: string; eventos: string; consultaDe: string }
>;

export function urlRecepLote(ambiente: AmbienteSifen): string {
  return SIFEN_WS[ambiente].recepLote;
}

/** siRecepEvento — endpoint de eventos (cancelación de DE por CDC). */
export function urlEventos(ambiente: AmbienteSifen): string {
  return SIFEN_WS[ambiente].eventos;
}

export function urlConsultaLote(ambiente: AmbienteSifen): string {
  return SIFEN_WS[ambiente].consultaLote;
}

export function urlRecibeSync(ambiente: AmbienteSifen): string {
  return SIFEN_WS[ambiente].recibeSync;
}

/** siConsDE — consulta de un DE por CDC (estado, autorización y eventos). */
export function urlConsultaDe(ambiente: AmbienteSifen): string {
  return SIFEN_WS[ambiente].consultaDe;
}
