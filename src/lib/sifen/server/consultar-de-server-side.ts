/**
 * Consulta de un DE por CDC ante la SET con el certificado de la empresa.
 * Solo lectura: no modifica nada en la SET ni en la base.
 */
import type { AppSupabaseClient } from "@/lib/supabase/schema";
import { decryptSecret } from "@/lib/sifen/security";
import { downloadSifenCertificadoObject } from "@/lib/sifen/sifen-certificados-storage";
import { parseAmbiente } from "@/lib/sifen/config-validation";
import { consultarDePorCdc, type ConsultaDeResultado } from "@/lib/sifen/consulta-de-sifen";

export async function consultarDeServerSide(args: {
  supabase: AppSupabaseClient;
  empresaId: string;
  cdc: string;
}): Promise<{ ok: true; data: ConsultaDeResultado } | { ok: false; error: string }> {
  const { supabase, empresaId, cdc } = args;
  try {
    const { data: cfg, error } = await supabase
      .from("empresa_sifen_config")
      .select("certificado_path, certificado_password_encrypted, ambiente, activo")
      .eq("empresa_id", empresaId)
      .maybeSingle();
    if (error) return { ok: false, error: error.message };
    if (!cfg) return { ok: false, error: "No hay configuración SIFEN para esta empresa." };

    const certPath = cfg.certificado_path == null ? "" : String(cfg.certificado_path).trim();
    if (!certPath) return { ok: false, error: "No hay certificado cargado para consultar a la SET." };
    const enc = cfg.certificado_password_encrypted;
    if (enc == null || String(enc).trim() === "") {
      return { ok: false, error: "Falta la contraseña del certificado." };
    }
    const ambiente = parseAmbiente(cfg.ambiente);
    if (!ambiente) return { ok: false, error: 'Ambiente SIFEN inválido (use "test" o "produccion").' };

    let password: string;
    try {
      password = decryptSecret(String(enc));
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "No se pudo descifrar la contraseña del certificado." };
    }

    const p12 = await downloadSifenCertificadoObject(supabase, certPath);
    if (!p12.ok) return { ok: false, error: `No se pudo descargar el certificado: ${p12.message}` };

    const data = await consultarDePorCdc({ ambiente, cdc, certificadoP12: p12.data, certificadoPassword: password });
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error al consultar la SET." };
  }
}
