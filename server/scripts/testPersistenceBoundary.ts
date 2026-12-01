import assert from "assert";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getPersistenceMode } from "../persistence/persistenceMode";
import { SupabaseCourseRepository } from "../persistence/supabaseCourseRepository";
import { ICourseRepository } from "../persistence/courseRepository";

// Comprobación de compilación y contratos: SupabaseCourseRepository cumple ICourseRepository
const _supabaseCheck: ICourseRepository = new SupabaseCourseRepository(null as unknown as SupabaseClient);
void _supabaseCheck;

async function runTests() {
  console.log("=== INICIANDO PRUEBAS DE FRONTERA UNICA DE PERSISTENCIA (SUPABASE OBLIGATORIO) ===");

  const oldModeExists = "LUMOSTUDY_PERSISTENCE_MODE" in process.env;
  const oldMode = process.env.LUMOSTUDY_PERSISTENCE_MODE;

  try {
    console.log("[PRUEBA 1] Validando rechazo cuando LUMOSTUDY_PERSISTENCE_MODE está ausente...");
    delete process.env.LUMOSTUDY_PERSISTENCE_MODE;
    assert.throws(
      () => getPersistenceMode(),
      /Configuración de persistencia faltante.*Supabase es obligatorio/
    );
    console.log("[OK] Modo ausente lanza error explícito y no recurre a almacenamiento local.");

    console.log("[PRUEBA 2] Validando rechazo explícito de modo 'local'...");
    process.env.LUMOSTUDY_PERSISTENCE_MODE = "local";
    assert.throws(
      () => getPersistenceMode(),
      /El único modo soportado por LumoStudy es "supabase"\. El almacenamiento local ha sido retirado\./
    );
    console.log("[OK] Modo 'local' rechazado categóricamente.");

    console.log("[PRUEBA 3] Validando aceptación exclusiva de 'supabase'...");
    process.env.LUMOSTUDY_PERSISTENCE_MODE = "supabase";
    assert.strictEqual(getPersistenceMode(), "supabase");
    console.log("[OK] Modo 'supabase' aceptado correctamente.");

    console.log("[PRUEBA 4] Validando rechazo de modos inválidos...");
    process.env.LUMOSTUDY_PERSISTENCE_MODE = "invalid_mode_xyz";
    assert.throws(() => getPersistenceMode(), /Modo de persistencia inválido/);
    console.log("[OK] Modos inválidos rechazados correctamente.");

    console.log("[PRUEBA 5] Verificando no exposición de service keys...");
    const hasExposedServiceKey = Object.keys(process.env).some(
      key => key.startsWith("VITE_") && process.env[key]?.includes(process.env.SUPABASE_SERVICE_ROLE_KEY || "nonexistent")
    );
    assert.strictEqual(hasExposedServiceKey, false, "La service key no debe estar expuesta en variables VITE_*");
    console.log("[OK] Seguridad de variables verificada.");

  } finally {
    if (oldModeExists) {
      process.env.LUMOSTUDY_PERSISTENCE_MODE = oldMode;
    } else {
      delete process.env.LUMOSTUDY_PERSISTENCE_MODE;
    }
  }

  console.log("\n=== TODAS LAS PRUEBAS DE LA FRONTERA PASARON CON EXITO ===");
}

runTests().catch(error => {
  console.error(error);
  process.exit(1);
});
