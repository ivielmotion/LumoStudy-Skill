import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseReadResilientFetch } from "./supabaseResilience";

export function createSupabaseServerClient(): SupabaseClient {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !supabaseServiceKey) {
    throw new Error(
      "Configuración inválida de Supabase: Las variables SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY son obligatorias en el entorno del servidor."
    );
  }

  const originKey = process.env.SUPABASE_ORIGIN_KEY;
  return createClient(supabaseUrl, supabaseServiceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    },
    global: {
      fetch: createSupabaseReadResilientFetch(),
      headers: originKey ? { "X-LumoStudy-Origin": originKey } : undefined
    }
  });
}
