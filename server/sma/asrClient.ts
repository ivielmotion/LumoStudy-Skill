import { createClient, SupabaseClient } from "@supabase/supabase-js";

/**
 * Cliente exclusivo para los datos del SMA Definitivo.
 *
 * La clave sb_secret_ debe viajar únicamente como `apikey`. El cliente de
 * Supabase suele añadir también `Authorization: Bearer`; el fetch de este
 * módulo lo elimina para que ASR reciba la credencial en el formato correcto.
 */
export function createSmaAsrClient(): SupabaseClient {
  const url = process.env.ASR_SMA_SUPABASE_URL?.trim();
  const secretKey = process.env.ASR_SMA_SUPABASE_SECRET_KEY?.trim();

  if (!url || !secretKey) {
    throw new Error("Configuración inválida: la base ASR del SMA no está configurada en el servidor.");
  }

  try {
    new URL(url);
  } catch {
    throw new Error("Configuración inválida: la URL de la base ASR del SMA no es válida.");
  }

  const asrFetch: typeof fetch = async (input, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.delete("authorization");
    headers.set("apikey", secretKey);
    return fetch(input, { ...init, headers });
  };

  return createClient(url, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    },
    global: {
      fetch: asrFetch
    }
  });
}
