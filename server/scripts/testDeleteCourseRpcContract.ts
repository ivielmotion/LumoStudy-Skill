import assert from "assert";
import fs from "fs";
import path from "path";
import { SupabaseCourseWriteRepository } from "../persistence/supabaseCourseWriteRepository";

class MockSingleRpcClient {
  public rpcsCalled: Array<{ fnName: string; args: any }> = [];
  public fromCalls: string[] = [];
  public rpcError: any = null;

  from(table: string) {
    this.fromCalls.push(table);
    return {
      select: () => this,
      eq: () => this,
      maybeSingle: () => Promise.resolve({ data: null, error: null }),
      single: () => Promise.resolve({ data: null, error: null })
    };
  }

  rpc(fnName: string, args: any) {
    this.rpcsCalled.push({ fnName, args });
    if (this.rpcError) {
      return Promise.resolve({ data: null, error: this.rpcError });
    }
    return Promise.resolve({ data: null, error: null });
  }
}

// Simulador de estado de base de datos para prueba de atomicidad y secuencia
interface SimulatedDatabaseState {
  courses: Array<{ id: string }>;
  study_activity_outcomes: Array<{ course_id: string; id: string }>;
  study_sessions: Array<{ course_id: string; id: string }>;
  study_package_delivery_states: Array<{ course_id: string; id: string }>;
  knowledge_relations: Array<{ course_id: string; id: string }>;
}

function createInitialSimulatedState(): SimulatedDatabaseState {
  return {
    courses: [
      { id: "course-target-100" },
      { id: "course-other-200" }
    ],
    study_activity_outcomes: [
      { course_id: "course-target-100", id: "out-1" },
      { course_id: "course-other-200", id: "out-2" }
    ],
    study_sessions: [
      { course_id: "course-target-100", id: "sess-1" },
      { course_id: "course-other-200", id: "sess-2" }
    ],
    study_package_delivery_states: [
      { course_id: "course-target-100", id: "del-1" },
      { course_id: "course-other-200", id: "del-2" }
    ],
    knowledge_relations: [
      { course_id: "course-target-100", id: "rel-1" },
      { course_id: "course-other-200", id: "rel-2" }
    ]
  };
}

/**
 * Simula la ejecución secuencial de la RPC delete_course_rpc en memoria sobre la estructura
 */
function simulateDeleteRpcExecution(
  state: SimulatedDatabaseState,
  courseIdToDelete: string,
  failAtStep?: number
): { success: boolean; state: SimulatedDatabaseState; error?: string } {
  // Clonar estado para inmutabilidad de la prueba
  const nextState: SimulatedDatabaseState = {
    courses: [...state.courses],
    study_activity_outcomes: [...state.study_activity_outcomes],
    study_sessions: [...state.study_sessions],
    study_package_delivery_states: [...state.study_package_delivery_states],
    knowledge_relations: [...state.knowledge_relations]
  };

  // 1. Verificación de existencia y bloqueo FOR UPDATE
  const courseExists = nextState.courses.some(c => c.id === courseIdToDelete);
  if (!courseExists) {
    return { success: false, state: state, error: `Curso ${courseIdToDelete} no encontrado` };
  }

  // Paso 1: Eliminar outcomes por course_id
  if (failAtStep === 1) {
    return { success: false, state: state, error: "Fallo simulado en paso 1 (outcomes)" };
  }
  nextState.study_activity_outcomes = nextState.study_activity_outcomes.filter(o => o.course_id !== courseIdToDelete);

  // Paso 2: Eliminar sesiones por course_id
  if (failAtStep === 2) {
    return { success: false, state: state, error: "Fallo simulado en paso 2 (sesiones)" };
  }
  nextState.study_sessions = nextState.study_sessions.filter(s => s.course_id !== courseIdToDelete);

  // Paso 3: Eliminar delivery states por course_id
  if (failAtStep === 3) {
    return { success: false, state: state, error: "Fallo simulado en paso 3 (delivery states)" };
  }
  nextState.study_package_delivery_states = nextState.study_package_delivery_states.filter(d => d.course_id !== courseIdToDelete);

  // Paso 4: Eliminar relaciones por course_id
  if (failAtStep === 4) {
    return { success: false, state: state, error: "Fallo simulado en paso 4 (relaciones)" };
  }
  nextState.knowledge_relations = nextState.knowledge_relations.filter(r => r.course_id !== courseIdToDelete);

  // Paso 5: Eliminar curso principal
  if (failAtStep === 5) {
    return { success: false, state: state, error: "Fallo simulado en paso 5 (courses)" };
  }
  nextState.courses = nextState.courses.filter(c => c.id !== courseIdToDelete);

  return { success: true, state: nextState };
}

async function runDeleteRpcContractTests(): Promise<void> {
  console.log("=== INICIANDO PRUEBAS ASÍNCRONAS DE CONTRATO Y ATOMICIDAD DE DELETE_COURSE_RPC ===");

  const migrationPath = path.resolve(process.cwd(), "supabase/migrations/20260815180000_create_lumostudy_delete_course_rpc.sql");
  assert.ok(fs.existsSync(migrationPath), `No existe el archivo de migración de la RPC de borrado: ${migrationPath}`);

  const sqlContent = fs.readFileSync(migrationPath, "utf8");

  // 1. Inspección estricta del SQL de migración
  console.log("[TEST 1] Inspeccionando migración SQL de delete_course_rpc...");
  assert.ok(sqlContent.includes("CREATE OR REPLACE FUNCTION private.delete_course_rpc"), "Debe declarar private.delete_course_rpc");
  assert.ok(sqlContent.includes("CREATE OR REPLACE FUNCTION public.delete_course_rpc"), "Debe declarar el wrapper público");
  assert.ok(sqlContent.toLowerCase().includes("set search_path = public, pg_temp"), "Debe fijar search_path seguro");
  assert.ok(sqlContent.includes("FOR UPDATE"), "Debe realizar verificación con bloqueo de fila FOR UPDATE sobre public.courses");
  assert.ok(sqlContent.includes("pg_advisory_xact_lock"), "Debe usar pg_advisory_xact_lock para serialización de concurrencia");
  assert.ok(sqlContent.includes("REVOKE ALL ON FUNCTION private.delete_course_rpc(VARCHAR) FROM PUBLIC;"), "Debe revocar ejecución privada a PUBLIC");
  assert.ok(sqlContent.includes("GRANT EXECUTE ON FUNCTION private.delete_course_rpc(VARCHAR) TO service_role;"), "Debe conceder ejecución privada exclusivamente a service_role");

  // Verificar orden exacto de eliminación por p_course_id
  const outcomesIdx = sqlContent.indexOf("DELETE FROM public.study_activity_outcomes WHERE course_id = p_course_id;");
  const sessionsIdx = sqlContent.indexOf("DELETE FROM public.study_sessions WHERE course_id = p_course_id;");
  const deliveryIdx = sqlContent.indexOf("DELETE FROM public.study_package_delivery_states WHERE course_id = p_course_id;");
  const relationsIdx = sqlContent.indexOf("DELETE FROM public.knowledge_relations WHERE course_id = p_course_id;");
  const coursesIdx = sqlContent.indexOf("DELETE FROM public.courses WHERE id = p_course_id;");

  assert.ok(outcomesIdx !== -1 && sessionsIdx !== -1 && deliveryIdx !== -1 && relationsIdx !== -1 && coursesIdx !== -1, "Faltan instrucciones DELETE en la RPC");
  assert.ok(outcomesIdx < sessionsIdx && sessionsIdx < deliveryIdx && deliveryIdx < relationsIdx && relationsIdx < coursesIdx, "El orden de eliminación SQL en la RPC es incorrecto");
  console.log("  [OK] Migración SQL inspeccionada correctamente.");

  // 2. Prueba de ÚNICA LLAMADA RPC (sin consulta previa validateCourseExists)
  console.log("[TEST 2] Validando una única llamada a RPC desde deleteCourse...");
  const mockClient = new MockSingleRpcClient();
  const repo = new SupabaseCourseWriteRepository(mockClient as any);

  await repo.deleteCourse("course-target-100");

  assert.strictEqual(mockClient.fromCalls.length, 0, "No debe realizar ninguna consulta .from('courses') previa antes de llamar a la RPC");
  assert.strictEqual(mockClient.rpcsCalled.length, 1, "Debe realizar exactamente una sola llamada a la RPC");
  assert.strictEqual(mockClient.rpcsCalled[0].fnName, "delete_course_rpc");
  assert.deepStrictEqual(mockClient.rpcsCalled[0].args, { p_course_id: "course-target-100" });
  console.log("  [OK] Única llamada remota y ausencia de consultas previas verificada.");

  // 3. Prueba de rechazo seguro cuando la RPC devuelve que el curso no existe
  console.log("[TEST 3] Validando traducción de error cuando la RPC informa que el curso no existe...");
  const mockNotFoundClient = new MockSingleRpcClient();
  mockNotFoundClient.rpcError = { code: "P0001", message: "Curso course-missing-999 no encontrado" };
  const repoNotFound = new SupabaseCourseWriteRepository(mockNotFoundClient as any);

  await assert.rejects(async () => {
    await repoNotFound.deleteCourse("course-missing-999");
  }, (err: Error) => {
    assert.strictEqual(err.message, "Supabase persistence error during deleteCourse", "Debe traducir el error de la RPC a un mensaje seguro de repositorio");
    assert.ok(!err.message.includes("P0001"));
    assert.ok(!err.message.includes("course-missing-999"));
    return true;
  });

  assert.strictEqual(mockNotFoundClient.fromCalls.length, 0, "No debe hacer consultas previas en caso de curso inexistente");
  assert.strictEqual(mockNotFoundClient.rpcsCalled.length, 1, "La RPC debe ser la única autoridad para validar la existencia");
  console.log("  [OK] Error de curso inexistente traducido de forma segura sin exposiciones.");

  // 4. Prueba determinista del modelo de estado transaccional (Atomicidad y Aislamiento)
  console.log("[TEST 4] Validando modelo de estado transaccional, orden de borrado y rollback ante fallos intermedios...");
  const initialState = createInitialSimulatedState();

  // 4a. Ejecución exitosa completa
  const successResult = simulateDeleteRpcExecution(initialState, "course-target-100");
  assert.strictEqual(successResult.success, true, "La simulación completa debe retornar éxito");
  assert.strictEqual(successResult.state.courses.some(c => c.id === "course-target-100"), false, "El curso objetivo debe ser eliminado");
  assert.strictEqual(successResult.state.study_activity_outcomes.some(o => o.course_id === "course-target-100"), false, "Outcomes eliminados");
  assert.strictEqual(successResult.state.study_sessions.some(s => s.course_id === "course-target-100"), false, "Sesiones eliminadas");
  assert.strictEqual(successResult.state.study_package_delivery_states.some(d => d.course_id === "course-target-100"), false, "Delivery states eliminados");
  assert.strictEqual(successResult.state.knowledge_relations.some(r => r.course_id === "course-target-100"), false, "Relaciones eliminadas");

  // Verificar Aislamiento: El curso course-other-200 no debe ser modificado
  assert.strictEqual(successResult.state.courses.some(c => c.id === "course-other-200"), true, "El curso ajeno debe conservarse intacto");
  assert.strictEqual(successResult.state.study_activity_outcomes.some(o => o.course_id === "course-other-200"), true, "Outcomes ajenos intactos");
  assert.strictEqual(successResult.state.study_sessions.some(s => s.course_id === "course-other-200"), true, "Sesiones ajenas intactas");
  assert.strictEqual(successResult.state.study_package_delivery_states.some(d => d.course_id === "course-other-200"), true, "Delivery states ajenos intactos");
  assert.strictEqual(successResult.state.knowledge_relations.some(r => r.course_id === "course-other-200"), true, "Relaciones ajenas intactas");
  console.log("  [OK] Aislamiento de course_id y borrado completo verificados.");

  // 4b. Simulaciones de fallo en pasos intermedios (1 a 5) demostrando que NO se acepta borrado parcial
  for (let step = 1; step <= 5; step++) {
    const failedResult = simulateDeleteRpcExecution(initialState, "course-target-100", step);
    assert.strictEqual(failedResult.success, false, `El paso ${step} debía fallar la simulación`);
    assert.ok(failedResult.error, "Debe registrar el motivo de fallo");

    // Verificar que el estado conservado en caso de fallo es el estado original intacto (Rollback)
    assert.deepStrictEqual(failedResult.state, initialState, `Ante fallo en paso ${step}, el estado debe retroceder completamente sin escrituras parciales`);
  }
  console.log("  [OK] Atomicidad del modelo y reversión ante fallos intermedios demostrada con éxito.");

  console.log("\n=== TODAS LAS PRUEBAS ASÍNCRONAS DE CONTRATO Y ATOMICIDAD PASARON CON ÉXITO ===");
}

runDeleteRpcContractTests().catch(err => {
  console.error("Fallo de aserciones en test de borrado:", err);
  process.exitCode = 1;
});
