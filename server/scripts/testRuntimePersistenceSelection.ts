import assert from "assert";
import { getPersistenceMode, getCourseRepository, getCourseWriteRepository, resetPersistenceGateway } from "../persistence/persistenceGateway";
import { SupabaseCourseRepository } from "../persistence/supabaseCourseRepository";
import { SupabaseCourseWriteRepository } from "../persistence/supabaseCourseWriteRepository";

async function runTests() {
  console.log("=== INICIANDO PRUEBAS DE SELECCIÓN DE RUNTIME Y PERSISTENCIA (SUPABASE OBLIGATORIO) ===");

  // Guardar modo original
  const originalMode = process.env.LUMOSTUDY_PERSISTENCE_MODE;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  // Mockear variables de Supabase para poder instanciar en test
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key-mock";

  try {
    // --- PRUEBA 1: Validación de modo supabase obligatorio ---
    console.log("[PRUEBA 1] Validando modo supabase...");
    process.env.LUMOSTUDY_PERSISTENCE_MODE = "supabase";
    resetPersistenceGateway();

    assert.strictEqual(getPersistenceMode(), "supabase");
    const supabaseRepo = getCourseRepository();
    const supabaseWriteRepo = getCourseWriteRepository();

    assert.ok(supabaseRepo instanceof SupabaseCourseRepository);
    assert.ok(supabaseWriteRepo instanceof SupabaseCourseWriteRepository);
    console.log("[OK] Modo Supabase e instancias validadas.");

    // --- PRUEBA 2: Rechazo cuando falta la variable de entorno ---
    console.log("[PRUEBA 2] Validando rechazo cuando LUMOSTUDY_PERSISTENCE_MODE está ausente...");
    delete process.env.LUMOSTUDY_PERSISTENCE_MODE;
    resetPersistenceGateway();

    assert.throws(() => {
      getPersistenceMode();
    }, /Configuración de persistencia faltante.*Supabase es obligatorio/);
    console.log("[OK] Ausencia de configuración rechazada correctamente con mensaje claro.");

    // --- PRUEBA 3: Rechazo de modo local retirado ---
    console.log("[PRUEBA 3] Validando rechazo explícito de modo local...");
    process.env.LUMOSTUDY_PERSISTENCE_MODE = "local";
    resetPersistenceGateway();

    assert.throws(() => {
      getPersistenceMode();
    }, /El único modo soportado por LumoStudy es "supabase"\. El almacenamiento local ha sido retirado\./);
    console.log("[OK] Modo local rechazado correctamente.");

    // --- PRUEBA 4: Rechazo de modos desconocidos ---
    console.log("[PRUEBA 4] Validando rechazo de modos inválidos...");
    process.env.LUMOSTUDY_PERSISTENCE_MODE = "mongodb";
    resetPersistenceGateway();

    assert.throws(() => {
      getPersistenceMode();
    }, /Modo de persistencia inválido/);
    console.log("[OK] Modos inválidos correctamente rechazados.");

  } finally {
    // Restaurar variables originales
    if (originalMode === undefined) {
      delete process.env.LUMOSTUDY_PERSISTENCE_MODE;
    } else {
      process.env.LUMOSTUDY_PERSISTENCE_MODE = originalMode;
    }
    if (originalUrl === undefined) {
      delete process.env.SUPABASE_URL;
    } else {
      process.env.SUPABASE_URL = originalUrl;
    }
    if (originalKey === undefined) {
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    } else {
      process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
    }
    resetPersistenceGateway();
  }

  console.log("\n=== TODAS LAS PRUEBAS DE SELECCIÓN DE PERSISTENCIA PASARON CON ÉXITO ===");
}

runTests().catch(err => {
  console.error("Fallo de aserciones en test de selección de persistencia:", err);
  process.exit(1);
});
