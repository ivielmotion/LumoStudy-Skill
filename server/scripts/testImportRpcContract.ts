import assert from "assert";
import fs from "fs";
import path from "path";

const rpcMigrationPath = path.resolve(process.cwd(), "supabase/migrations/20260814180000_create_lumostudy_import_rpc.sql");
const rpcWrapperMigrationPath = path.resolve(process.cwd(), "supabase/migrations/20260815001000_expose_lumostudy_import_rpc.sql");

function runRpcContractTests() {
  console.log("=== INICIANDO PRUEBAS DE CONTRATO SQL Y SEGURIDAD DE LA RPC ===");

  if (!fs.existsSync(rpcMigrationPath)) {
    throw new Error(`No existe el archivo de migración de la RPC: ${rpcMigrationPath}`);
  }

  const sqlContent = fs.readFileSync(rpcMigrationPath, "utf8");
  assert.ok(fs.existsSync(rpcWrapperMigrationPath), `No existe el archivo de migraciÃ³n del wrapper pÃºblico: ${rpcWrapperMigrationPath}`);
  const wrapperSqlContent = fs.readFileSync(rpcWrapperMigrationPath, "utf8");

  // 1. Verificar que no se use UUID para IDs textuales del curso/unidades/lecciones
  console.log("[TEST] Verificando que no se use UUID para IDs de LumoStudy...");
  const uuidMatches = sqlContent.match(/UUID/gi);
  if (uuidMatches && uuidMatches.length > 0) {
    // La RPC anterior usaba UUID para llaves de curso, etc. Ahora debe usar VARCHAR/TEXT.
    // Solo se permite UUID para user_id si existiese, pero no para courses/lessons/units.
    // Busquemos declaraciones del tipo "::UUID" que existían en la RPC vieja.
    assert.ok(!sqlContent.includes("::UUID"), "El script SQL no debe castear las columnas del snapshot como ::UUID");
  }
  console.log("[OK] IDs de texto y VARCHAR verificados.");

  // 2. Verificar columnas reales y no obsoletas
  console.log("[TEST] Verificando columnas correctas del esquema real...");
  // source_materials usa uploaded_at, no created_at
  assert.ok(!sqlContent.includes("INSERT INTO public.source_materials (id, course_id, lesson_id, title, file_name, file_type, text_content, status, created_at"), "source_materials no debe usar la columna obsoleta created_at");
  assert.ok(sqlContent.includes("uploaded_at"), "source_materials debe insertar uploaded_at");

  // lesson_knowledge_items no tiene columna description
  assert.ok(!sqlContent.includes("INSERT INTO public.lesson_knowledge_items (id, course_id, lesson_id, title, description,"), "lesson_knowledge_items no tiene columna description en el esquema real");

  // knowledge_relations no tiene type ni is_directed
  assert.ok(!sqlContent.includes("is_directed"), "knowledge_relations no debe contener la columna obsoleta is_directed");
  assert.ok(sqlContent.includes("relation_type"), "knowledge_relations debe insertar relation_type");
  assert.ok(sqlContent.includes("description"), "knowledge_relations debe insertar description");

  console.log("[OK] Columnas correctas validadas.");

  // 3. Verificar orden de inserción (study_sessions antes de study_activity_outcomes)
  console.log("[TEST] Verificando orden de inserción de tablas de persistencia...");
  const sessionsIdx = sqlContent.indexOf("public.study_sessions");
  const outcomesIdx = sqlContent.indexOf("public.study_activity_outcomes");
  assert.ok(sessionsIdx !== -1, "Debe existir inserción de study_sessions");
  assert.ok(outcomesIdx !== -1, "Debe existir inserción de study_activity_outcomes");
  assert.ok(sessionsIdx < outcomesIdx, "La tabla study_sessions debe insertarse antes de study_activity_outcomes para no romper las FK");
  console.log("[OK] Orden de inserción correcto verificado.");

  // 4. Verificar mapeos de paquetes de estudio
  console.log("[TEST] Verificando mapeo detallado de study_packages...");
  assert.ok(sqlContent.includes("generator_version"), "study_packages debe mapear generator_version");
  assert.ok(sqlContent.includes("model"), "study_packages debe mapear model");
  assert.ok(sqlContent.includes("guide_entries"), "study_packages debe mapear guide_entries");
  console.log("[OK] Mapeo de paquetes verificado.");

  // 5. Verificar que no se usen castings TEXT[] a columnas JSONB
  console.log("[TEST] Verificando inserción limpia de arrays como JSONB...");
  assert.ok(!sqlContent.includes("::TEXT[]"), "Las columnas del tipo JSONB en el esquema real no deben ser insertadas o casteadas como TEXT[] en Postgres");
  console.log("[OK] Tipos JSONB y arrays limpios validados.");

  // 6. Verificar seguridad de la función (search_path y permisos de ejecución)
  console.log("[TEST] Verificando políticas de seguridad y privilegios de la RPC...");
  assert.ok(sqlContent.toLowerCase().includes("set search_path = public, pg_temp"), "La RPC debe declarar 'SET search_path = public, pg_temp' de forma explícita");
  assert.ok(sqlContent.includes("REVOKE ALL ON FUNCTION private.import_course_snapshot_rpc(JSONB) FROM PUBLIC;"), "Se debe revocar el permiso de ejecución pública");
  assert.ok(sqlContent.includes("GRANT EXECUTE ON FUNCTION private.import_course_snapshot_rpc(JSONB) TO service_role;"), "Solo se debe conceder el permiso de ejecución a service_role especificando la firma completa");
  assert.ok(!sqlContent.includes("GRANT EXECUTE TO service_role;"), "No se debe usar la sintaxis inválida GRANT EXECUTE TO service_role; sin firma");
  console.log("[OK] Políticas de seguridad y search_path verificadas.");

  assert.ok(wrapperSqlContent.includes("CREATE OR REPLACE FUNCTION public.import_course_snapshot_rpc(snapshot JSONB)"), "Debe existir un wrapper pÃºblico con la firma exacta de la RPC");
  assert.ok(wrapperSqlContent.includes("PERFORM private.import_course_snapshot_rpc(snapshot);"), "El wrapper debe delegar Ãºnicamente en la RPC privada calificada");
  assert.ok(wrapperSqlContent.toLowerCase().includes("set search_path = public, pg_temp"), "El wrapper debe fijar un search_path seguro");
  assert.ok(wrapperSqlContent.includes("REVOKE ALL ON FUNCTION public.import_course_snapshot_rpc(JSONB) FROM PUBLIC;"), "El wrapper no debe ser ejecutable por PUBLIC");
  assert.ok(wrapperSqlContent.includes("GRANT EXECUTE ON FUNCTION public.import_course_snapshot_rpc(JSONB) TO service_role;"), "Solo service_role debe ejecutar el wrapper");
  assert.ok(!wrapperSqlContent.includes("GRANT EXECUTE TO service_role;"), "El wrapper no debe usar GRANT sin firma");

  // 7. Verificar control de concurrencia y advisory locks
  console.log("[TEST] Verificando protección transaccional concurrente...");
  assert.ok(sqlContent.includes("pg_advisory_xact_lock"), "Se debe usar pg_advisory_xact_lock para evitar colisiones ante ejecuciones concurrentes");
  console.log("[OK] Protección de concurrencia verificada.");

  console.log("\n=== TODAS LAS PRUEBAS DE CONTRATO SQL Y SEGURIDAD PASARON CON ÉXITO ===");
}

try {
  runRpcContractTests();
} catch (err: any) {
  console.error("Fallo de aserciones en test de contrato SQL de la RPC:", err.message);
  process.exit(1);
}
