import assert from "assert";
import { createSupabaseServerClient } from "../persistence/supabaseServerClient";
import { SupabaseCourseRepository } from "../persistence/supabaseCourseRepository";
import {
  mapCourseRow,
  mapLessonRow,
  mapLessonKnowledgeItemRow,
  mapRelationRow,
  mapPackageRow,
  mapDeliveryStateRow
} from "../persistence/supabaseRowMappers";

// --- MOCK DETERMINISTA DEL CLIENTE SUPABASE ---
class MockSupabaseQuery {
  public filters: Record<string, any> = {};
  public orderCol: string | null = null;
  public singleCalled = false;
  public table: string;

  constructor(table: string, private mockData: any = null, private mockError: any = null) {
    this.table = table;
  }

  select(columns: string) {
    return this;
  }

  eq(column: string, value: any) {
    this.filters[column] = value;
    return this;
  }

  in(column: string, values: any[]) {
    this.filters[column] = values;
    return this;
  }

  order(column: string, options?: any) {
    this.orderCol = column;
    return this;
  }

  maybeSingle() {
    this.singleCalled = true;
    const data = Array.isArray(this.mockData)
      ? (this.mockData.length === 1 ? this.mockData[0] : null)
      : this.mockData;
    return Promise.resolve({ data, error: this.mockError });
  }

  then(onfulfilled?: (value: any) => any) {
    const promise = Promise.resolve({ data: this.mockData, error: this.mockError });
    return promise.then(onfulfilled);
  }
}

class MockSupabaseClient {
  public queries: MockSupabaseQuery[] = [];
  public lastQuery: MockSupabaseQuery | null = null;

  constructor(private mockDataMap: Record<string, any> = {}, private mockErrorMap: Record<string, any> = {}) {}

  from(table: string) {
    const q = new MockSupabaseQuery(table, this.mockDataMap[table], this.mockErrorMap[table]);
    this.queries.push(q);
    this.lastQuery = q;
    return q;
  }
}

async function runTests() {
  console.log("=== INICIANDO PRUEBAS DE CONTRATOS Y ADAPTADORES DE SUPABASE ===");

  // --- PRUEBA 1: Error controlado por variables faltantes ---
  console.log("[PRUEBA 1] Validando rechazo por falta de variables en entorno...");
  const oldUrl = process.env.SUPABASE_URL;
  const oldKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;

  assert.throws(() => {
    createSupabaseServerClient();
  }, /Las variables SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY son obligatorias/);
  console.log("[OK] Rechazo por variables faltantes verificado.");

  // Restaurar variables temporales para no romper pruebas siguientes
  process.env.SUPABASE_URL = oldUrl || "https://mock.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = oldKey || "mock-service-key-123456789";

  // --- PRUEBA 2: No exposición de service key en frontend ---
  console.log("[PRUEBA 2] Validando no exposición de service key a variables VITE_*...");
  const keys = Object.keys(process.env);
  const exposesServiceKey = keys.some(
    k => k.startsWith("VITE_") && process.env[k]?.includes(process.env.SUPABASE_SERVICE_ROLE_KEY || "")
  );
  assert.strictEqual(exposesServiceKey, false, "La service key nunca debe exponerse a variables de cliente VITE_*");
  console.log("[OK] Seguridad de Service Key verificada.");

  // --- PRUEBA 3: Mapeo de snake_case a camelCase ---
  console.log("[PRUEBA 3] Validando mappers bidireccionales...");
  const mockCourseRow = {
    id: "course-123",
    title: "Curso Test",
    description: "Una descripción",
    created_at: "2026-08-14T12:00:00.000Z"
  };

  const courseMapped = mapCourseRow(mockCourseRow);
  assert.strictEqual(courseMapped.id, "course-123");
  assert.strictEqual(courseMapped.title, "Curso Test");
  assert.strictEqual(courseMapped.description, "Una descripción");
  assert.strictEqual(courseMapped.createdAt, "2026-08-14T12:00:00.000Z");

  const mockLessonRow = {
    id: "lesson-456",
    unit_id: "unit-789",
    title: "Lección Test",
    order: 2,
    summary: "Resumen didáctico"
  };

  const lessonMapped = mapLessonRow(mockLessonRow, []);
  assert.strictEqual(lessonMapped.id, "lesson-456");
  assert.strictEqual(lessonMapped.unitId, "unit-789");
  assert.strictEqual(lessonMapped.title, "Lección Test");
  assert.strictEqual(lessonMapped.order, 2);
  assert.strictEqual(lessonMapped.summary, "Resumen didáctico");
  console.log("[OK] Mapeo de campos camelCase correcto.");

  // --- PRUEBA 4: Conservación de Enums y Tipos Pedagógicos ---
  console.log("[PRUEBA 4] Validando conservación de importancia, scope y sourceRefs...");
  const mockKiRow = {
    id: "ki-001",
    type: "technical_term",
    title: "Briefing",
    explanation: "Documento guía",
    importance: "critical",
    source_quote: "El briefing es vital",
    source_refs: ["fr-001", "fr-002"],
    scope: "domain_specific"
  };

  const kiMapped = mapLessonKnowledgeItemRow(mockKiRow);
  assert.strictEqual(kiMapped.id, "ki-001");
  assert.strictEqual(kiMapped.type, "technical_term");
  assert.strictEqual(kiMapped.importance, "critical");
  assert.deepStrictEqual(kiMapped.sourceRefs, ["fr-001", "fr-002"]);
  assert.strictEqual(kiMapped.scope, "domain_specific");
  assert.throws(
    () => mapLessonKnowledgeItemRow({ ...mockKiRow, importance: "urgent" }),
    /KnowledgeItem.importance/
  );
  assert.throws(
    () => mapLessonKnowledgeItemRow({ ...mockKiRow, source_refs: ["fr-001", 7] }),
    /source_refs/
  );

  const mockRelationRow = {
    id: "rel-1",
    course_id: "course-123",
    source_item_id: "ki-001",
    target_item_id: "ki-002",
    relation_type: "prerequisite",
    description: "Debe saber briefing primero",
    origin_lesson_id: "lesson-456",
    origin_knowledge_item_id: "ki-001"
  };

  const relationMapped = mapRelationRow(mockRelationRow);
  assert.strictEqual(relationMapped.relationType, "prerequisite");
  assert.strictEqual(relationMapped.originLessonId, "lesson-456");
  assert.strictEqual(relationMapped.originKnowledgeItemId, "ki-001");
  assert.throws(
    () => mapRelationRow({ ...mockRelationRow, origin_knowledge_item_id: undefined }),
    /ambos campos de origen/
  );
  console.log("[OK] Enums y tipos pedagógicos locales validados.");

  // --- PRUEBA 5: Discriminante StudyActivity y Cobertura ---
  console.log("[PRUEBA 5] Validando validación del discriminador de actividades en paquetes...");
  const mockPackageRow = {
    id: "pkg-1",
    course_id: "course-123",
    lesson_id: "lesson-456",
    generator_version: "1.0.0",
    provider: "openrouter",
    model: "google/gemini-2.0-flash",
    source_knowledge_fingerprint: "hash-123",
    status: "ready",
    guide_entries: [],
    activities: [
      {
        id: "act-1",
        kind: "flashcard",
        tool: "flashcards",
        knowledgeItemIds: ["ki-001"],
        difficulty: "medium",
        front: "Pregunta test",
        back: "Respuesta test"
      }
    ],
    coverage: {
      totalKnowledgeItemIds: ["ki-001"],
      guideCoveredKnowledgeItemIds: ["ki-001"],
      practiceCoveredKnowledgeItemIds: ["ki-001"],
      practiceUncoveredKnowledgeItemIds: [],
      importantUncoveredKnowledgeItemIds: [],
      byKnowledgeItem: {
        "ki-001": {
          importance: "critical",
          recommendedTools: ["flashcards"],
          activityIds: ["act-1"],
          tools: ["flashcards"],
          practiceCount: 1,
          guideOnly: false
        }
      },
      byTool: {
        flashcards: ["ki-001"],
        quiz: [],
        arcadeMatch: [],
        arcadeSpeed: [],
        arcadeCloze: []
      }
    },
    generated_at: "2026-08-14T12:00:00Z",
    updated_at: "2026-08-14T12:00:00Z"
  };

  const savedWithEmptyHints = mapPackageRow({
    ...mockPackageRow,
    activities: [{ ...mockPackageRow.activities[0], hint: " ", mnemonic: "" }]
  }).activities[0];
  assert.equal(savedWithEmptyHints.kind, "flashcard");
  if (savedWithEmptyHints.kind !== "flashcard") throw new Error("Antes debía fallar al leer la tarjeta.");
  assert.equal(savedWithEmptyHints.hint, undefined);
  assert.equal(savedWithEmptyHints.mnemonic, undefined);
  const packageMapped = mapPackageRow(mockPackageRow);
  assert.strictEqual(packageMapped.id, "pkg-1");
  assert.strictEqual(packageMapped.activities[0].kind, "flashcard");
  assert.strictEqual(packageMapped.activities[0].tool, "flashcards");
  assert.deepStrictEqual(packageMapped.activities[0].knowledgeItemIds, ["ki-001"]);

  // Comprobar que tira error si falta un campo de la unión discriminada
  const badPackageRow = {
    ...mockPackageRow,
    activities: [
      {
        id: "act-2",
        kind: "flashcard",
        tool: "quiz", // Incompatible con flashcard
        knowledgeItemIds: ["ki-001"],
        difficulty: "medium"
      }
    ]
  };

  assert.throws(() => {
    mapPackageRow(badPackageRow);
    }, /combina kind\/tool incompatibles/);

  const missingVariantField = {
    ...mockPackageRow,
    activities: [
      {
        id: "act-3",
        kind: "flashcard",
        tool: "flashcards",
        knowledgeItemIds: ["ki-001"],
        difficulty: "medium",
        front: "Solo frente"
      }
    ]
  };
  assert.throws(() => mapPackageRow(missingVariantField), /back/);

  const missingCoverageField = {
    ...mockPackageRow,
    coverage: {
      ...mockPackageRow.coverage,
      byTool: { ...mockPackageRow.coverage.byTool, arcadeCloze: undefined }
    }
  };
  assert.throws(() => mapPackageRow(missingCoverageField), /arcadeCloze/);

  const missingGuideField = {
    ...mockPackageRow,
    guide_entries: [{ knowledgeItemId: "ki-001", title: "Titulo" }]
  };
  assert.throws(() => mapPackageRow(missingGuideField), /GuideEntry 0\.explanation/);

  const incompleteQuiz = {
    ...mockPackageRow,
    activities: [{
      id: "act-quiz",
      kind: "quiz",
      tool: "quiz",
      knowledgeItemIds: ["ki-001"],
      difficulty: "medium",
      options: ["A"],
      correctIndex: 0,
      explanation: "Explicacion",
      topic: "Tema"
    }]
  };
  assert.throws(() => mapPackageRow(incompleteQuiz), /question/);

  const incompleteMatch = {
    ...mockPackageRow,
    activities: [{
      id: "act-match",
      kind: "match",
      tool: "arcade",
      knowledgeItemIds: ["ki-001"],
      difficulty: "medium",
      definition: "Definicion"
    }]
  };
  assert.throws(() => mapPackageRow(incompleteMatch), /term/);

  const incompleteSpeed = {
    ...mockPackageRow,
    activities: [{
      id: "act-speed",
      kind: "speed",
      tool: "arcade",
      knowledgeItemIds: ["ki-001"],
      difficulty: "medium",
      statement: "Afirmacion",
      explanation: "Explicacion"
    }]
  };
  assert.throws(() => mapPackageRow(incompleteSpeed), /isTrue/);

  const incompleteCloze = {
    ...mockPackageRow,
    activities: [{
      id: "act-cloze",
      kind: "cloze",
      tool: "arcade",
      knowledgeItemIds: ["ki-001"],
      difficulty: "medium",
      sentenceWithBlank: "Una frase ___",
      targetWord: "palabra",
      distractors: ["otra"]
    }]
  };
  assert.throws(() => mapPackageRow(incompleteCloze), /fullSentence/);
  console.log("[OK] Validación y discriminación de StudyActivity verificada.");

  // --- PRUEBA 6: Delivery State ---
  console.log("[PRUEBA 6] Validando mapeo de delivery states...");
  const mockDeliveryRow = {
    package_id: "pkg-1",
    lesson_id: "lesson-456",
    sequence: 3,
    delivered_activity_ids: ["act-1"],
    activity_exposure_count: { "act-1": 1 },
    knowledge_exposure_count: { "ki-001": 1 },
    last_session_at: "2026-08-14T12:30:00Z",
    updated_at: "2026-08-14T12:30:00Z"
  };

  const deliveryMapped = mapDeliveryStateRow(mockDeliveryRow);
  assert.strictEqual(deliveryMapped.packageId, "pkg-1");
  assert.strictEqual(deliveryMapped.sequence, 3);
  assert.deepStrictEqual(deliveryMapped.deliveredActivityIds, ["act-1"]);
  assert.strictEqual(deliveryMapped.activityExposureCount["act-1"], 1);
  assert.strictEqual(deliveryMapped.lastSessionAt, "2026-08-14T12:30:00Z");
  assert.throws(
    () => mapDeliveryStateRow({ ...mockDeliveryRow, updated_at: "not-a-date" }),
    /Delivery.updated_at/
  );
  console.log("[OK] Mapeo de delivery state verificado.");

  // --- PRUEBA 7: Filtro por courseId del Repositorio Real (Mockeado) ---
  console.log("[PRUEBA 7] Validando que el repositorio aplique estrictamente .eq('course_id', courseId)...");
  
  const mockDb = new MockSupabaseClient({
    courses: [{ id: "course-abc", title: "Curso", description: "", created_at: "2026-08-14T12:00:00Z" }],
    units: [{ id: "unit-1", course_id: "course-abc", title: "Unidad 1", order: 1 }],
    lessons: [{ id: "lesson-xyz", course_id: "course-abc", unit_id: "unit-1", title: "Leccion", order: 1, summary: "Resumen" }],
    source_materials: [{ id: "mat-1", course_id: "course-abc", lesson_id: "lesson-xyz", title: "Material", file_name: "material.txt", file_type: "text/plain", text_content: "Text", uploaded_at: "2026-08-14T12:00:00Z", status: "ready" }],
    source_fragments: [{ id: "fr-1", material_id: "mat-1", lesson_id: "lesson-xyz", text: "Text", order: 1 }],
    lesson_knowledge_items: [mockKiRow],
    course_knowledge_items: [{ id: "ki-001", course_id: "course-abc", type: "technical_term", title: "Briefing", explanation: "Documento guia", importance: "critical", scope: "domain_specific", updated_at: "2026-08-14T13:00:00Z" }],
    course_knowledge_evidence: [{ course_id: "course-abc", course_knowledge_item_id: "ki-001", lesson_id: "lesson-456", lesson_knowledge_item_id: "ki-001", source_refs: ["fr-001"] }],
    knowledge_relations: [mockRelationRow],
    study_packages: [mockPackageRow],
    study_package_delivery_states: [mockDeliveryRow]
  });

  const repo = new SupabaseCourseRepository(mockDb as any);

  // Probar Units
  await repo.getUnits("course-abc");
  const unitQuery = mockDb.queries.find(q => q.table === "units");
  assert.ok(unitQuery);
  assert.strictEqual(unitQuery.filters["course_id"], "course-abc", "La consulta de unidades debe filtrar por course_id");

  // Probar Materiales
  await repo.getMaterialsForLesson("course-abc", "lesson-xyz");
  const materialQuery = mockDb.queries.find(q => q.table === "source_materials");
  assert.ok(materialQuery);
  assert.strictEqual(materialQuery.filters["course_id"], "course-abc", "La consulta de materiales debe filtrar por course_id");

  // Probar Fragmentos con filtro de courseId heredado del material
  await repo.getFragmentsForLesson("course-abc", "lesson-xyz");
  const fragmentQuery = mockDb.queries.find(q => q.table === "source_fragments");
  assert.ok(fragmentQuery);
  assert.strictEqual(fragmentQuery.filters["lesson_id"], "lesson-xyz");

  await repo.getCourses();
  await repo.getCourse("course-abc");
  await repo.getLessons("course-abc", "unit-1");
  const knowledge = await repo.getCourseKnowledge("course-abc");
  assert.ok(knowledge);
  assert.strictEqual(knowledge.updatedAt, "2026-08-14T13:00:00.000Z");
  const evidenceQueries = mockDb.queries.filter(query => query.table === "course_knowledge_evidence");
  assert.strictEqual(evidenceQueries.length, 1, "CourseKnowledge debe leer evidencias en una sola consulta.");
  assert.strictEqual(evidenceQueries[0].filters["course_id"], "course-abc");
  await repo.getKnowledgeRelations("course-abc");
  await repo.getStudyPackage("course-abc", "lesson-xyz");
  await repo.getDeliveryState("course-abc", "lesson-xyz");

  const pedagogicalTables = new Set([
    "units",
    "lessons",
    "source_materials",
    "lesson_knowledge_items",
    "course_knowledge_items",
    "course_knowledge_evidence",
    "knowledge_relations",
    "study_packages",
    "study_package_delivery_states"
  ]);
  const pedagogicalQueries = mockDb.queries.filter(query => pedagogicalTables.has(query.table));
  assert.ok(pedagogicalQueries.length >= 9, "El mock debe ejercitar las lecturas pedagogicas del repositorio.");
  assert.ok(
    pedagogicalQueries.filter(query => query.filters["course_id"] === "course-abc").length >= 8,
    "Las lecturas pedagogicas deben estar acotadas al curso."
  );
  assert.deepStrictEqual(fragmentQuery.filters["material_id"], ["mat-1"], "getFragmentsForLesson debe filtrar por los materiales del curso/lección.");

  console.log("[OK] Filtro estricto por courseId en fragmentos verificado.");

  // --- PRUEBA 8: Traducción de errores ---
  console.log("[PRUEBA 8] Validando que se traduzcan errores de Supabase sin exponer SQL...");
  const errDb = new MockSupabaseClient({}, {
    courses: { message: "SQL error: relation courses does not exist" }
  });
  const errRepo = new SupabaseCourseRepository(errDb as any);

  await assert.rejects(async () => {
    await errRepo.getCourses();
  }, error => {
    assert.match((error as Error).message, /Supabase persistence error during getCourses/);
    assert.doesNotMatch((error as Error).message, /SQL error|relation courses/);
    return true;
  });
  console.log("[OK] Manejo y traducción de errores relacionales verificado.");

  console.log("\n=== TODAS LAS PRUEBAS DEL ADAPTADOR PASARON CON ÉXITO ===");
}

runTests();
