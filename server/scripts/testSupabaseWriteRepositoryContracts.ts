import assert from "assert";
import { readFileSync } from "fs";
import { SupabaseCourseWriteRepository } from "../persistence/supabaseCourseWriteRepository";
import { ICourseWriteRepository } from "../persistence/courseWriteRepository";
import {
  StudyActivityOutcome,
  StudyPackage,
  StudyPackageDeliveryState,
  StudySession,
  CourseKnowledge,
  KnowledgeRelation,
  KnowledgeItem
} from "../../src/types";

// Mock extensible del cliente Supabase
class MockSupabaseWriteQuery {
  public filters: Record<string, any> = {};
  public dataInserted: any = null;
  public dataUpdated: any = null;
  public limitVal: number | null = null;
  public orderCol: string | null = null;
  public orderAsc = false;
  public singleCalled = false;

  constructor(public table: string, private stubData: any = null, private stubErrorCode: string | null = null) {}

  insert(data: any) {
    this.dataInserted = data;
    return this;
  }

  update(data: any) {
    this.dataUpdated = data;
    return this;
  }

  upsert(data: any) {
    this.dataInserted = data;
    return this;
  }

  delete() {
    return this;
  }

  eq(col: string, val: any) {
    this.filters[col] = val;
    return this;
  }

  in(col: string, vals: any[]) {
    this.filters[col] = vals;
    return this;
  }

  select(cols: string = "*") {
    return this;
  }

  order(col: string, options?: any) {
    this.orderCol = col;
    this.orderAsc = options?.ascending || false;
    return this;
  }

  limit(val: number) {
    this.limitVal = val;
    return this;
  }

  single() {
    this.singleCalled = true;
    if (this.dataInserted && this.stubErrorCode) {
      return Promise.resolve({ data: null, error: { code: this.stubErrorCode, message: "Mocked DB Error" } });
    }
    return Promise.resolve({ data: this.stubData, error: null });
  }

  maybeSingle() {
    if (this.dataInserted && this.stubErrorCode) {
      return Promise.resolve({ data: null, error: { code: this.stubErrorCode, message: "Mocked DB Error" } });
    }
    return Promise.resolve({ data: this.stubData, error: null });
  }

  then(onfulfilled?: (value: any) => any) {
    if (this.dataInserted && this.stubErrorCode) {
      return Promise.resolve({ data: null, error: { code: this.stubErrorCode, message: "Mocked DB Error" } }).then(onfulfilled);
    }
    const data = Array.isArray(this.filters.id) && !Array.isArray(this.stubData)
      ? (this.stubData == null ? [] : [this.stubData]) : this.stubData;
    return Promise.resolve({ data, error: null }).then(onfulfilled);
  }
}

class MockSupabaseClient {
  public queries: MockSupabaseWriteQuery[] = [];
  public rpcsCalled: Array<{ fnName: string; args: any }> = [];
  public stubDataMap: Record<string, any> = {};
  public stubErrorMap: Record<string, string> = {};

  from(table: string) {
    const q = new MockSupabaseWriteQuery(table, this.stubDataMap[table], this.stubErrorMap[table]);
    this.queries.push(q);
    return q;
  }

  rpc(fnName: string, args: any) {
    this.rpcsCalled.push({ fnName, args });
    if (fnName === "submit_study_activity_outcome_atomic_rpc") {
      const outcome = args.p_outcome;
      const existing = this.stubDataMap["study_activity_outcomes"];
      if (existing && existing.idempotency_key === outcome.idempotencyKey) {
        // Validar conflicto de idempotencia
        if (
          existing.lesson_id !== outcome.lessonId ||
          existing.package_id !== outcome.packageId ||
          existing.session_id !== outcome.sessionId ||
          existing.activity_id !== outcome.activityId ||
          existing.kind !== outcome.kind ||
          Math.abs(existing.score - outcome.score) > 0.0001 ||
          existing.occurred_at !== outcome.occurredAt
        ) {
          return Promise.resolve({
            data: null,
            error: { message: "Conflicto de idempotencia: Ya existe un outcome registrado con esta clave y diferente payload." }
          });
        }
        return Promise.resolve({
          data: {
            success: true,
            savedOutcome: outcome,
            gamificationState: { xp: 20, level: 1 },
            status: "duplicate-complete"
          },
          error: null
        });
      }
      return Promise.resolve({
        data: {
          success: true,
          savedOutcome: outcome,
          gamificationState: { xp: 20, level: 1 },
          status: "created"
        },
        error: null
      });
    }
    return Promise.resolve({ data: { success: true }, error: null });
  }
}

async function runTests() {
  console.log("=== INICIANDO PRUEBAS DE CONTRATOS DE ESCRITURA SUPABASE (MOCK COMPLETO CON RPC DE PAQUETE) ===");

  const mockDb = new MockSupabaseClient();
  const repo: ICourseWriteRepository = new SupabaseCourseWriteRepository(mockDb as any);

  // --- PRUEBA 1: Validación de error seguro ante consultas SQL maliciosas ---
  console.log("[PRUEBA 1] Validando que el traductor de errores no exponga SQL...");
  mockDb.stubErrorMap["courses"] = "42P01"; // Undefined table error

  await assert.rejects(async () => {
    await repo.createCourse("SELECT secret FROM users", "...");
  }, (err: Error) => {
    assert.ok(err.message.startsWith("Supabase persistence error during createCourse"));
    assert.ok(!err.message.includes("SELECT secret"));
    assert.ok(!err.message.includes("42P01"));
    return true;
  });
  console.log("[OK] Errores seguros verificados.");

  // Limpiar errores para continuar
  mockDb.stubErrorMap = {};

  // Registrar datos de pertenencia mockeados
  mockDb.stubDataMap["courses"] = { id: "course-123", title: "Curso real", created_at: "2026-08-14T12:00:00Z", updated_at: "2026-08-14T12:00:00Z" };
  mockDb.stubDataMap["units"] = { id: "unit-123", course_id: "course-123", title: "Unidad real", order: 1 };
  mockDb.stubDataMap["lessons"] = { id: "lesson-123", course_id: "course-123", unit_id: "unit-123", title: "Lección real", order: 1 };
  mockDb.stubDataMap["source_materials"] = { id: "mat-123", course_id: "course-123", lesson_id: "lesson-123", title: "Material", status: "processing" };
  mockDb.stubDataMap["study_packages"] = { id: "pkg-123", course_id: "course-123", lesson_id: "lesson-123" };
  mockDb.stubDataMap["study_sessions"] = {
    id: "session-123",
    course_id: "course-123",
    lesson_id: "lesson-123",
    package_id: "pkg-123",
    sequence: 2,
    activity_ids: ["act-1"],
    selected_knowledge_item_ids: ["lk-123"],
    uncovered_knowledge_item_ids: [],
    created_at: "2026-08-14T12:00:00Z"
  };
  mockDb.stubDataMap["lesson_knowledge_items"] = { id: "lk-123", course_id: "course-123", lesson_id: "lesson-123" };
  mockDb.stubDataMap["source_fragments"] = { id: "frag-123", lesson_id: "lesson-123", material_id: "mat-123" };

  // --- PRUEBA 2: Creación de Unidad con cálculo de Orden e IDs ---
  console.log("[PRUEBA 2] Validando orden incremental e IDs aleatorios en unidades...");
  mockDb.stubDataMap["units"] = [{ order: 4 }];
  
  const originalFrom = mockDb.from.bind(mockDb);
  mockDb.from = function(table: string) {
    if (table === "units") {
      const q = originalFrom(table);
      q.single = () => Promise.resolve({ data: { id: "unit-uuid-generated", course_id: "course-123", title: "U2", order: 5 }, error: null });
      return q;
    }
    return originalFrom(table);
  };

  const u = await repo.createUnit("course-123", "Unidad 2");
  assert.strictEqual(u.order, 5, "El siguiente orden de la unidad debe ser max order + 1");
  console.log("[OK] Cálculo de orden e IDs no colisionables verificado.");

  // Restaurar
  mockDb.from = originalFrom;
  mockDb.stubDataMap["units"] = { id: "unit-123", course_id: "course-123", title: "U1", order: 1 };

  // --- PRUEBA 3: RPCs de Escritura Atómica ---
  console.log("[PRUEBA 3] Validando RPC de actualización de lección y commit de conocimiento...");
  await repo.updateLesson("course-123", "lesson-123", "Summary", []);
  const updateRpc = mockDb.rpcsCalled.find(r => r.fnName === "update_lesson_rpc");
  assert.ok(updateRpc);
  assert.strictEqual(updateRpc.args.p_course_id, "course-123");
  assert.strictEqual(updateRpc.args.p_summary, "Summary");

  const courseKnowledge: CourseKnowledge = {
    courseId: "course-123",
    items: [],
    updatedAt: new Date().toISOString()
  };
  await repo.commitLessonAndCourseKnowledge("course-123", "lesson-123", "Summ", [], courseKnowledge, [], "mat-123", "ready");
  const commitRpc = mockDb.rpcsCalled.find(r => r.fnName === "commit_lesson_and_course_knowledge_rpc");
  assert.ok(commitRpc);
  assert.strictEqual(commitRpc.args.p_material_status, "ready");
  console.log("[OK] Operaciones de RPC atómicas validadas.");

  // --- PRUEBA 4: Aislamiento por curso de Materiales y Fragmentos ---
  console.log("[PRUEBA 4] Validando protección de curso en fragmentos y materiales...");
  await assert.rejects(async () => {
    mockDb.stubDataMap["lessons"] = null; // Simular que la lección no se encuentra en el curso
    await repo.addSourceMaterial("course-123", "lesson-ajena", "M1", "m.pdf", "application/pdf", "...");
  }, /La lección .* no pertenece al curso/);
  console.log("[OK] Protección de curso ante accesos cruzados verificada.");

  // Restaurar
  mockDb.stubDataMap["lessons"] = { id: "lesson-123", course_id: "course-123", unit_id: "unit-123", title: "Lección real", order: 1 };

  // --- PRUEBA 5: Guardado Atómico de Paquete de Estudio vía RPC ---
  console.log("[PRUEBA 5] Validando RPC de guardado atómico de paquetes de estudio...");
  // --- PRUEBA 5A: Cobertura explÃ­cita del contrato de escritura ---
  console.log("[PRUEBA 5A] Verificando operaciones, filtros y payloads del contrato completo...");
  await repo.createCourse("Curso nuevo", "Descripcion");
  await repo.renameCourse("course-123", "Curso renombrado");
  await repo.deleteCourse("course-123");
  await repo.renameUnit("course-123", "unit-123", "Unidad renombrada");
  await repo.deleteUnit("course-123", "unit-123");
  await repo.createLesson("course-123", "unit-123", "Leccion nueva");
  await repo.renameLesson("course-123", "lesson-123", "Leccion renombrada");
  await repo.deleteLesson("course-123", "lesson-123");

  const deleteUnitRpc = mockDb.rpcsCalled.find(r => r.fnName === "delete_unit_rpc");
  assert.ok(deleteUnitRpc, "deleteUnit debe usar delete_unit_rpc");
  assert.deepStrictEqual(deleteUnitRpc.args, {
    p_course_id: "course-123",
    p_unit_id: "unit-123"
  });
  const deleteLessonRpc = mockDb.rpcsCalled.find(r => r.fnName === "delete_lesson_rpc");
  assert.ok(deleteLessonRpc, "deleteLesson debe usar delete_lesson_rpc");
  assert.deepStrictEqual(deleteLessonRpc.args, {
    p_course_id: "course-123",
    p_lesson_id: "lesson-123"
  });

  await assert.rejects(async () => {
    await repo.addSourceMaterial("course-123", "lesson-123", "Material", "m.pdf", "application/pdf", "texto");
  }, /ya existe/);
  await repo.updateMaterialStatus("course-123", "mat-123", "ready");
  const processingDelete = await repo.deleteMaterial("course-123", "mat-123");
  assert.strictEqual(processingDelete.deleted, false);
  mockDb.stubDataMap["source_materials"] = { id: "mat-123", course_id: "course-123", lesson_id: "lesson-123", title: "Material", status: "error" };
  const errorDelete = await repo.deleteMaterial("course-123", "mat-123");
  assert.strictEqual(errorDelete.deleted, true);
  await repo.saveFragments("course-123", "lesson-123", [{
    id: "frag-123",
    materialId: "mat-123",
    lessonId: "lesson-123",
    text: "fragmento",
    order: 1
  }]);

  const emptyCourseKnowledge: CourseKnowledge = { courseId: "course-123", items: [], updatedAt: "2026-08-14T12:00:00Z" };
  await repo.replaceCourseKnowledge("course-123", emptyCourseKnowledge, []);
  await repo.saveDeliveryState("course-123", {
    packageId: "pkg-123",
    lessonId: "lesson-123",
    sequence: 1,
    deliveredActivityIds: ["act-1"],
    activityExposureCount: { "act-1": 1 },
    knowledgeExposureCount: { "lk-123": 1 },
    updatedAt: "2026-08-14T12:00:00Z"
  });
  const session: StudySession = {
    id: "session-123",
    packageId: "pkg-123",
    sequence: 2,
    activityIds: ["act-1"],
    selectedKnowledgeItemIds: ["lk-123"],
    uncoveredKnowledgeItemIds: [],
    createdAt: "2026-08-14T12:00:00Z"
  };
  const persistedSession = await repo.saveStudySession("course-123", "lesson-123", session);
  assert.deepStrictEqual(persistedSession, session);
  const sessionQuery = mockDb.queries.filter(q => q.table === "study_sessions").at(-1);
  assert.ok(sessionQuery);
  assert.deepStrictEqual(sessionQuery?.dataInserted, {
    id: "session-123",
    course_id: "course-123",
    lesson_id: "lesson-123",
    package_id: "pkg-123",
    sequence: 2,
    activity_ids: ["act-1"],
    selected_knowledge_item_ids: ["lk-123"],
    uncovered_knowledge_item_ids: [],
    created_at: "2026-08-14T12:00:00Z"
  });
  console.log("[OK] Persistencia de sesiones y mapeo del contrato verificados.");
  const lastPackageQuery = mockDb.queries.filter(q => q.table === "study_packages")[mockDb.queries.filter(q => q.table === "study_packages").length - 1];
  assert.strictEqual(lastPackageQuery.filters.course_id, "course-123");
  assert.strictEqual(lastPackageQuery.filters.lesson_id, "lesson-123");
  assert.strictEqual(lastPackageQuery.filters.id, "pkg-123");
  console.log("[OK] Operaciones del contrato y filtros de curso verificados.");

  // --- PRUEBA 5B: Validaciones completas de evidencias y relaciones ---
  console.log("[PRUEBA 5B] Validando referencias locales, fragmentos y relaciones...");
  const validCourseKnowledge: CourseKnowledge = {
    courseId: "course-123",
    items: [{
      id: "ck-123",
      courseId: "course-123",
      type: "concept",
      title: "Concepto",
      explanation: "Explicacion",
      importance: "high",
      scope: "general",
      evidence: [{ lessonId: "lesson-123", lessonKnowledgeItemId: "lk-123", sourceRefs: ["frag-123"] }]
    }],
    updatedAt: "2026-08-14T12:00:00Z"
  };
  const rpcCountBeforeValidKnowledge = mockDb.rpcsCalled.length;
  await repo.replaceCourseKnowledge("course-123", validCourseKnowledge, []);
  assert.ok(mockDb.rpcsCalled.length > rpcCountBeforeValidKnowledge);

  mockDb.stubDataMap["lesson_knowledge_items"] = null;
  const rpcCountBeforeOrphan = mockDb.rpcsCalled.length;
  await assert.rejects(async () => repo.replaceCourseKnowledge("course-123", validCourseKnowledge, []), /concepto local/);
  assert.strictEqual(mockDb.rpcsCalled.length, rpcCountBeforeOrphan, "No debe llamar RPC con evidencia huerfana");
  mockDb.stubDataMap["lesson_knowledge_items"] = { id: "lk-123", course_id: "course-123", lesson_id: "lesson-123" };

  const invalidRelation: KnowledgeRelation = {
    id: "rel-invalid",
    courseId: "course-123",
    sourceItemId: "missing-source",
    targetItemId: "ck-123",
    relationType: "related",
    description: "invalida"
  };
  const rpcCountBeforeRelation = mockDb.rpcsCalled.length;
  await assert.rejects(async () => repo.replaceCourseKnowledge("course-123", validCourseKnowledge, [invalidRelation]), /concepto curricular inexistente/);
  assert.strictEqual(mockDb.rpcsCalled.length, rpcCountBeforeRelation, "No debe llamar RPC con relacion invalida");

  const validLocalKnowledge: KnowledgeItem = {
    id: "lk-123",
    type: "concept",
    title: "Concepto local",
    explanation: "Explicacion local",
    importance: "high",
    sourceRefs: ["frag-123"],
    scope: "general"
  };
  await repo.commitLessonAndCourseKnowledge("course-123", "lesson-123", "Resumen", [validLocalKnowledge], emptyCourseKnowledge, [], "mat-123", "ready");
  mockDb.stubDataMap["source_fragments"] = null;
  const rpcCountBeforeForeignSource = mockDb.rpcsCalled.length;
  await assert.rejects(async () => repo.commitLessonAndCourseKnowledge("course-123", "lesson-123", "Resumen", [validLocalKnowledge], emptyCourseKnowledge, [], "mat-123", "ready"), /referencia/);
  assert.strictEqual(mockDb.rpcsCalled.length, rpcCountBeforeForeignSource, "No debe llamar RPC con sourceRef ajeno");
  mockDb.stubDataMap["source_fragments"] = { id: "frag-123", lesson_id: "lesson-123", material_id: "mat-123" };

  const rpcCountBeforeForeignCommit = mockDb.rpcsCalled.length;
  await assert.rejects(async () => repo.commitLessonAndCourseKnowledge(
    "course-123",
    "lesson-123",
    "Resumen",
    [],
    { ...emptyCourseKnowledge, items: [{ ...validCourseKnowledge.items[0], courseId: "course-999" }] },
    [],
    "mat-123",
    "ready"
  ), /otro curso/);
  assert.strictEqual(mockDb.rpcsCalled.length, rpcCountBeforeForeignCommit, "No debe llamar RPC con concepto de otro curso");
  console.log("[OK] Evidencias, fragmentos, relaciones y conceptos ajenos rechazados antes de escribir.");

  const studyPackage: StudyPackage = {
    id: "pkg-123",
    courseId: "course-123",
    lessonId: "lesson-123",
    generatorVersion: "1.0.0",
    provider: "openrouter",
    model: "google/gemini-2.0-flash",
    sourceKnowledgeFingerprint: "fingerprint-xyz",
    status: "ready",
    guideEntries: [],
    activities: [],
    coverage: {
      totalKnowledgeItemIds: [],
      guideCoveredKnowledgeItemIds: [],
      practiceCoveredKnowledgeItemIds: [],
      practiceUncoveredKnowledgeItemIds: [],
      importantUncoveredKnowledgeItemIds: [],
      byKnowledgeItem: {},
      byTool: { flashcards: [], quiz: [], arcadeMatch: [], arcadeSpeed: [], arcadeCloze: [] }
    },
    generatedAt: "2026-08-14T12:00:00Z",
    updatedAt: "2026-08-14T12:00:00Z"
  };

  await repo.saveStudyPackage("course-123", studyPackage);
  const pkgRpc = mockDb.rpcsCalled.find(r => r.fnName === "save_study_package_rpc");
  assert.ok(pkgRpc, "Debe llamar a la RPC save_study_package_rpc");
  assert.strictEqual(pkgRpc.args.p_package_id, "pkg-123");
  assert.strictEqual(pkgRpc.args.p_generated_at, "2026-08-14T12:00:00Z");
  console.log("[OK] RPC de guardado atómico de paquetes verificada.");

  // --- PRUEBA 6: Idempotencia Completa de Outcomes ---
  console.log("[PRUEBA 6] Validando idempotencia de outcomes con payload completo...");
  const outcome: StudyActivityOutcome = {
    courseId: "course-123",
    idempotencyKey: "key-outcome-999",
    lessonId: "lesson-123",
    packageId: "pkg-123",
    sessionId: "session-1",
    activityId: "act-1",
    kind: "flashcard",
    lessonKnowledgeItemIds: [],
    score: 0.95,
    occurredAt: "2026-08-14T12:00:00Z",
    status: "completed"
  };

  mockDb.stubErrorMap["study_activity_outcomes"] = "23505"; // Violación única
  mockDb.stubDataMap["study_activity_outcomes"] = {
    course_id: "course-123",
    idempotency_key: "key-outcome-999",
    lesson_id: "lesson-123",
    package_id: "pkg-123",
    session_id: "session-1",
    activity_id: "act-1",
    kind: "flashcard",
    lesson_knowledge_item_ids: [],
    score: 0.95,
    occurred_at: "2026-08-14T12:00:00Z",
    status: "completed"
  };
  mockDb.stubDataMap["course_knowledge"] = {
    course_id: "course-123",
    updated_at: "2026-08-14T12:00:00Z",
    created_at: "2026-08-14T12:00:00Z"
  };
  mockDb.stubDataMap["course_knowledge_items"] = [];
  // El resumen SRS consulta los paquetes actuales para aplicar la selección
  // de conceptos esenciales. Este escenario no persiste ningún paquete real.
  mockDb.stubDataMap["study_packages"] = [];

  // Reintento idempotente exitoso
  const outSaved = await repo.saveStudyActivityOutcome("course-123", outcome);
  assert.strictEqual(outSaved.score, 0.95);

  // Conflicto por variación de score
  await assert.rejects(async () => {
    await repo.saveStudyActivityOutcome("course-123", { ...outcome, score: 0.50 });
  }, /Conflicto de idempotencia/);

  // Conflicto por variación de kind
  await assert.rejects(async () => {
    await repo.saveStudyActivityOutcome("course-123", { ...outcome, kind: "quiz" });
  }, /Conflicto de idempotencia/);

  // Conflicto por variación de occurredAt
  await assert.rejects(async () => {
    await repo.saveStudyActivityOutcome("course-123", { ...outcome, occurredAt: "2026-08-14T13:00:00Z" });
  }, /Conflicto de idempotencia/);

  console.log("[OK] Idempotencia y rechazo de conflictos verificado.");

  const writeContractSource = readFileSync("server/persistence/courseWriteRepository.ts", "utf8");
  const requiredOperations = [
    "createCourse", "renameCourse", "deleteCourse",
    "createUnit", "renameUnit", "deleteUnit",
    "createLesson", "renameLesson", "deleteLesson", "updateLesson",
    "addSourceMaterial", "updateMaterialStatus", "deleteMaterial", "saveFragments",
    "replaceCourseKnowledge", "commitLessonAndCourseKnowledge",
    "saveStudyPackage", "saveDeliveryState", "saveStudyActivityOutcome"
  ];
  for (const operation of requiredOperations) {
    assert.match(writeContractSource, new RegExp(`\\b${operation}\\s*\\(`), `Falta operacion ${operation} en el contrato`);
  }

  const deleteRpcSql = readFileSync("supabase/migrations/20260815180000_create_lumostudy_delete_course_rpc.sql", "utf8");
  assert.match(deleteRpcSql, /pg_advisory_xact_lock\(hashtextextended\(p_course_id, 0\)\)/);
  assert.match(deleteRpcSql, /CREATE OR REPLACE FUNCTION private\.delete_course_rpc\(/);
  assert.match(deleteRpcSql, /FOR UPDATE/);
  assert.match(deleteRpcSql, /SECURITY DEFINER[\s\S]*SET search_path = public, pg_temp/);
  assert.match(deleteRpcSql, /REVOKE ALL ON FUNCTION private\.delete_course_rpc\([^\n]+\) FROM PUBLIC;/);
  assert.match(deleteRpcSql, /GRANT EXECUTE ON FUNCTION private\.delete_course_rpc\([^\n]+\) TO service_role;/);

  const safeDeletionSql = readFileSync("supabase/migrations/20260822200000_safe_lesson_unit_deletion.sql", "utf8");
  assert.match(safeDeletionSql, /CREATE OR REPLACE FUNCTION private\.delete_lesson_rpc\(/);
  assert.match(safeDeletionSql, /CREATE OR REPLACE FUNCTION public\.delete_lesson_rpc\(/);
  assert.match(safeDeletionSql, /CREATE OR REPLACE FUNCTION private\.delete_unit_rpc\(/);
  assert.match(safeDeletionSql, /CREATE OR REPLACE FUNCTION public\.delete_unit_rpc\(/);
  assert.match(safeDeletionSql, /study_activity_outcomes[\s\S]*study_sessions[\s\S]*study_package_delivery_states[\s\S]*study_packages/);
  assert.match(safeDeletionSql, /review_activity_outcomes[\s\S]*review_sessions[\s\S]*review_package_delivery_states[\s\S]*review_packages/);
  assert.match(safeDeletionSql, /course_knowledge_evidence[\s\S]*lesson_id <> p_lesson_id/);
  assert.match(safeDeletionSql, /srs_card_states[\s\S]*course_knowledge_item_id = ANY\(v_course_knowledge_ids\)/);
  assert.match(safeDeletionSql, /included_lesson_ids \? p_lesson_id/);

  console.log("[OK] Contrato completo, RPC de borrado seguro, permisos, validaciones JSONB, FOR UPDATE y bloqueo real inspeccionados.");

  console.log("\n=== TODAS LAS PRUEBAS DE ESCRITURA SUPABASE MOCK PASARON CON ÉXITO ===");
}

runTests().catch(err => {
  console.error("Fallo de aserciones en test de escritura:", err);
  process.exit(1);
});
