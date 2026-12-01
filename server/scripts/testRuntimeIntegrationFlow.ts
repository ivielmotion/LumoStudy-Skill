import assert from "assert";
import { getPersistenceMode, getCourseRepository, resetPersistenceGateway } from "../persistence/persistenceGateway";

async function runRuntimeIntegrationTests() {
  console.log("=== INICIANDO PRUEBAS DE INTEGRACION DE RUNTIME (EXCLUSIVO SUPABASE) ===");

  const originalMode = process.env.LUMOSTUDY_PERSISTENCE_MODE;
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  try {
    // 1. Ausencia de configuración debe fallar y detenerse sin caer a local
    console.log("[TEST RUNTIME 1] Comprobando que la falta de configuración detiene la ejecución...");
    delete process.env.LUMOSTUDY_PERSISTENCE_MODE;
    resetPersistenceGateway();

    assert.throws(() => {
      getCourseRepository();
    }, /Configuración de persistencia faltante.*Supabase es obligatorio/);
    console.log("[OK] Sin configuración la aplicación falla visiblemente.");

    // 2. Modo Supabase
    console.log("[TEST RUNTIME 2] Configurando modo Supabase...");
    process.env.LUMOSTUDY_PERSISTENCE_MODE = "supabase";
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key-mock";
    resetPersistenceGateway();

    const supabaseRepo = getCourseRepository();
    // Reemplazar el cliente Supabase para mockear la respuesta vacía
    const mockClient = {
      from: () => ({
        select: () => ({
          order: () => Promise.resolve({ data: [], error: null })
        })
      })
    };
    (supabaseRepo as any).client = mockClient as any;

    const coursesSupabase = await supabaseRepo.getCourses();
    assert.strictEqual(coursesSupabase.length, 0, "El modo Supabase con base vacía retorna un array vacío.");
    console.log("[OK] Modo Supabase correcto. Se comunica exclusivamente con el adaptador remoto.");

  } finally {
    // Restaurar entorno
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

  console.log("=== INTEGRACIÓN DE RUNTIME COMPROBADA CON ÉXITO ===");
}

runRuntimeIntegrationTests().catch(err => {
  console.error("Fallo de aserciones en test de integración de runtime:", err);
  process.exit(1);
});
