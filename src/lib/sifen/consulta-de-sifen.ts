/**
 * Consulta de un Documento Electrónico por CDC ante la SET (WS siConsDE).
 *
 * Petición `rEnviConsDeRequest` (dId + dCDC), respuesta `rEnviConsDeResponse`
 * (dFecProc, dCodRes, dMsgRes y, si existe, `xContenDE` con el DE y sus eventos).
 * mTLS con el mismo .p12 de la empresa. Es solo lectura: no cambia nada en la SET.
 *
 * Códigos habituales: 0422 = CDC encontrado; 0420 = el documento no existe en
 * SIFEN o fue rechazado.
 */
import * as https from "node:https";
import { URL } from "node:url";
import type { AmbienteSifen } from "./types";
import { extractKeyAndCertFromP12 } from "./sign-xml";
import { urlConsultaDe } from "./sifen-ws-urls";
import { decodeXmlNumericEntities } from "./decode-xml-entities";

const SIFEN_NS = "http://ekuatia.set.gov.py/sifen/xsd";
const SOAP_ENV = "http://www.w3.org/2003/05/soap-envelope";

export type ConsultaDeEvento = {
  /** "cancelacion" | "inutilizacion" | "conformidad" | "disconformidad" | "desconocimiento" | "notificacion" | "otro" */
  tipo: string;
  fecha: string | null;
  motivo: string | null;
};

export type ConsultaDeResultado = {
  httpStatus: number;
  soapFault: boolean;
  faultString: string | null;
  dFecProc: string | null;
  dCodRes: string | null;
  dMsgRes: string | null;
  /** true si la SET devolvió el documento (0422). */
  encontrado: boolean;
  /** Número de autorización (dProtAut), si vino en el contenido. */
  dProtAut: string | null;
  /** Eventos registrados sobre el DE que vinieron en la respuesta (cancelación, etc.). */
  eventos: ConsultaDeEvento[];
  /** true si entre los eventos hay una cancelación. */
  cancelado: boolean;
  /** Datos básicos del DE devuelto (si vino). */
  documento: {
    tipo: string | null;
    numero: string | null;
    fechaEmision: string | null;
    rucEmisor: string | null;
    nombreReceptor: string | null;
    rucReceptor: string | null;
    total: string | null;
    cdcAsociado: string | null;
  } | null;
  /** Respuesta de la SET (recortada) para diagnóstico. */
  respuestaCruda: string;
};

function escaparXmlTexto(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Des-escapa el XML embebido en xContenDE (viene como texto escapado o CDATA). */
function desescaparXml(s: string): string {
  return decodeXmlNumericEntities(
    s
      .replace(/<!\[CDATA\[/g, "")
      .replace(/\]\]>/g, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, "&")
  );
}

function texto(xml: string, local: string): string | null {
  const re = new RegExp(
    `<(?:[^\\s/>:]+:)?${local}\\b[^>]*>([\\s\\S]*?)</(?:[^\\s/>:]+:)?${local}\\b[^>]*>`,
    "i"
  );
  const m = xml.match(re);
  if (!m?.[1]) return null;
  const inner = decodeXmlNumericEntities(m[1].replace(/<[^>]+>/g, "").trim());
  return inner.length > 0 ? inner : null;
}

function bloques(xml: string, local: string): string[] {
  const re = new RegExp(
    `<(?:[^\\s/>:]+:)?${local}\\b[^>]*>([\\s\\S]*?)</(?:[^\\s/>:]+:)?${local}\\b[^>]*>`,
    "gi"
  );
  const out: string[] = [];
  for (const m of xml.matchAll(re)) if (m[1] != null) out.push(m[1]);
  return out;
}

const TIPOS_EVENTO: Array<[string, string]> = [
  ["rGeVeCan", "cancelacion"],
  ["rGeVeInu", "inutilizacion"],
  ["rGeVeConf", "conformidad"],
  ["rGeVeDisconf", "disconformidad"],
  ["rGeVeDescon", "desconocimiento"],
  ["rGeVeNotRec", "notificacion"],
];

function parsearEventos(contenido: string): ConsultaDeEvento[] {
  const eventos: ConsultaDeEvento[] = [];
  const eves = bloques(contenido, "rEve");
  const fuentes = eves.length > 0 ? eves : [contenido];
  for (const ev of fuentes) {
    for (const [tag, tipo] of TIPOS_EVENTO) {
      for (const b of bloques(ev, tag)) {
        eventos.push({
          tipo,
          fecha: texto(ev, "dFecFirma"),
          motivo: texto(b, "mOtEve"),
        });
      }
    }
  }
  return eventos;
}

export function parsearRespuestaConsultaDe(httpStatus: number, xml: string): ConsultaDeResultado {
  const soapFault = /<(?:\w+:)?Fault\b/i.test(xml);
  // Los datos de la respuesta van fuera de xContenDE (adentro vienen los del DE original).
  const sinContenido = xml.replace(/<(?:[^\s/>:]+:)?xContenDE\b[^>]*>[\s\S]*?<\/(?:[^\s/>:]+:)?xContenDE\b[^>]*>/i, "");
  const dCodRes = texto(sinContenido, "dCodRes");
  const dMsgRes = texto(sinContenido, "dMsgRes");
  const dFecProc = texto(sinContenido, "dFecProc");

  const crudoContenido = (() => {
    const m = xml.match(/<(?:[^\s/>:]+:)?xContenDE\b[^>]*>([\s\S]*?)<\/(?:[^\s/>:]+:)?xContenDE\b[^>]*>/i);
    return m?.[1] ? desescaparXml(m[1]) : "";
  })();

  const eventos = crudoContenido ? parsearEventos(crudoContenido) : [];
  const de = crudoContenido ? (bloques(crudoContenido, "DE")[0] ?? crudoContenido) : "";

  return {
    httpStatus,
    soapFault,
    faultString: soapFault ? texto(xml, "Text") ?? texto(xml, "faultstring") ?? "Fault SOAP" : null,
    dFecProc,
    dCodRes,
    dMsgRes,
    encontrado: !soapFault && (dCodRes === "0422" || crudoContenido.length > 0),
    dProtAut: crudoContenido ? texto(crudoContenido, "dProtAut") : null,
    eventos,
    cancelado: eventos.some((e) => e.tipo === "cancelacion"),
    documento: de
      ? {
          tipo: texto(de, "dDesTiDE"),
          numero: (() => {
            const est = texto(de, "dEst");
            const pto = texto(de, "dPunExp");
            const num = texto(de, "dNumDoc");
            return est && pto && num ? `${est}-${pto}-${num}` : null;
          })(),
          fechaEmision: texto(de, "dFeEmiDE"),
          rucEmisor: (() => {
            const r = texto(de, "dRucEm");
            const dv = texto(de, "dDVEmi");
            return r ? (dv ? `${r}-${dv}` : r) : null;
          })(),
          nombreReceptor: texto(de, "dNomRec"),
          rucReceptor: (() => {
            const r = texto(de, "dRucRec");
            const dv = texto(de, "dDVRec");
            return r ? (dv ? `${r}-${dv}` : r) : null;
          })(),
          total: texto(de, "dTotGralOpe"),
          cdcAsociado: texto(de, "dCdCDERef"),
        }
      : null,
    respuestaCruda: (crudoContenido ? crudoContenido : xml).slice(0, 6000),
  };
}

function postHttpsMtls(
  urlStr: string,
  body: string,
  certPem: string,
  keyPem: string
): Promise<{ status: number; body: string }> {
  const url = new URL(urlStr);
  const port = url.port ? Number(url.port) : 443;
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: url.hostname,
        port,
        path: `${url.pathname}${url.search}`,
        method: "POST",
        cert: certPem,
        key: keyPem,
        rejectUnauthorized: true,
        timeout: 30_000,
        headers: {
          "Content-Type": "application/soap+xml; charset=utf-8",
          "Content-Length": Buffer.byteLength(body, "utf8"),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (ch) => chunks.push(ch as Buffer));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") })
        );
      }
    );
    req.on("timeout", () => req.destroy(new Error("La SET no respondió a tiempo (30 s).")));
    req.on("error", reject);
    req.write(body, "utf8");
    req.end();
  });
}

export async function consultarDePorCdc(params: {
  ambiente: AmbienteSifen;
  cdc: string;
  certificadoP12: Buffer;
  certificadoPassword: string;
}): Promise<ConsultaDeResultado> {
  const cdc = String(params.cdc ?? "").replace(/\D/g, "");
  if (cdc.length !== 44) {
    throw new Error(`El CDC debe tener 44 dígitos (tiene ${cdc.length}).`);
  }
  const dId = Number(BigInt(Date.now()) % BigInt("999999999999999")) || 1;
  const soap =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<env:Envelope xmlns:env="${SOAP_ENV}">` +
    `<env:Header/>` +
    `<env:Body>` +
    `<rEnviConsDeRequest xmlns="${SIFEN_NS}">` +
    `<dId>${dId}</dId>` +
    `<dCDC>${escaparXmlTexto(cdc)}</dCDC>` +
    `</rEnviConsDeRequest>` +
    `</env:Body>` +
    `</env:Envelope>`;

  const { privateKeyPem, certificatePem } = extractKeyAndCertFromP12(
    params.certificadoP12,
    params.certificadoPassword
  );
  const res = await postHttpsMtls(urlConsultaDe(params.ambiente), soap, certificatePem, privateKeyPem);
  return parsearRespuestaConsultaDe(res.status, res.body);
}
