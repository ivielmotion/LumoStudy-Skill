import assert from "assert";
import { 
  Course, 
  CourseUnit, 
  Lesson, 
  CourseKnowledge, 
  StudyActivityOutcome 
} from "../../src/types";
import { aggregatePracticeByHierarchy } from "../study/masteryDomain";

function runAggregatesTests() {
  console.log("=== INICIANDO PRUEBAS DETERMINISTAS DE AGREGADOS (FASE 8 - ETAPA 3) ===");

  // 1. Fixture de Curso
  const mockCourse: Course = {
    id: "course-marketing-101",
    title: "Marketing 101",
    description: "Curso de marketing",
    createdAt: "2026-08-14T12:00:00Z"
  };

  // 2. Fixture de Unidades (desordenadas a propósito en la entrada)
  const mockUnits: CourseUnit[] = [
    { id: "unit-2", courseId: "course-marketing-101", title: "Unidad 2", order: 2 },
    { id: "unit-1", courseId: "course-marketing-101", title: "Unidad 1", order: 1 }
  ];

  // 3. Fixture de Lecciones (desordenadas a propósito)
  const mockLessons: Lesson[] = [
    {
      id: "les-3",
      unitId: "unit-2",
      title: "Lección 3 (U2)",
      order: 3,
      summary: "L3",
      knowledgeItems: [
        { id: "lk-3-orphan", type: "concept", title: "Huérfano 3", explanation: "O3", importance: "medium", scope: "general", sourceRefs: [] }
      ]
    },
    {
      id: "les-1",
      unitId: "unit-1",
      title: "Lección 1 (U1)",
      order: 1,
      summary: "L1",
      knowledgeItems: [
        { id: "lk-1", type: "concept", title: "Concepto 1", explanation: "E1", importance: "critical", scope: "general", sourceRefs: [] },
        { id: "lk-shared", type: "concept", title: "Concepto Compartido", explanation: "Shared", importance: "high", scope: "general", sourceRefs: [] }
      ]
    },
    {
      id: "les-2",
      unitId: "unit-1",
      title: "Lección 2 (U1)",
      order: 2,
      summary: "L2",
      knowledgeItems: [
        { id: "lk-2", type: "concept", title: "Concepto 2", explanation: "E2", importance: "high", scope: "general", sourceRefs: [] },
        { id: "lk-shared", type: "concept", title: "Concepto Compartido", explanation: "Shared", importance: "high", scope: "general", sourceRefs: [] }
      ]
    }
  ];

  // 4. Fixture de CourseKnowledge
  const mockCourseKnowledge: CourseKnowledge = {
    courseId: "course-marketing-101",
    updatedAt: "2026-08-14T12:00:00Z",
    items: [
      {
        id: "ck-1",
        courseId: "course-marketing-101",
        type: "concept",
        title: "K1",
        explanation: "E1",
        importance: "critical",
        scope: "general",
        evidence: [{ lessonId: "les-1", lessonKnowledgeItemId: "lk-1", sourceRefs: [] }]
      },
      {
        id: "ck-2",
        courseId: "course-marketing-101",
        type: "concept",
        title: "K2",
        explanation: "E2",
        importance: "high",
        scope: "general",
        evidence: [{ lessonId: "les-2", lessonKnowledgeItemId: "lk-2", sourceRefs: [] }]
      },
      {
        id: "ck-shared",
        courseId: "course-marketing-101",
        type: "concept",
        title: "K Shared",
        explanation: "ES",
        importance: "high",
        scope: "general",
        evidence: [
          { lessonId: "les-1", lessonKnowledgeItemId: "lk-shared", sourceRefs: [] },
          { lessonId: "les-2", lessonKnowledgeItemId: "lk-shared", sourceRefs: [] }
        ]
      },
      {
        id: "ck-unpracticed",
        courseId: "course-marketing-101",
        type: "concept",
        title: "K Unpracticed",
        explanation: "EU",
        importance: "medium",
        scope: "general",
        evidence: [{ lessonId: "les-3", lessonKnowledgeItemId: "lk-unpracticed-linked-but-no-outcomes", sourceRefs: [] }]
      }
    ]
  };

  // 5. Fixture de Outcomes (desordenados a propósito)
  const outcomes: StudyActivityOutcome[] = [
    {
      idempotencyKey: "dup-key",
      courseId: "course-marketing-101",
      lessonId: "les-1",
      packageId: "pkg-1",
      sessionId: "sess-1",
      activityId: "act-1",
      kind: "quiz",
      lessonKnowledgeItemIds: ["lk-1"],
      status: "completed",
      score: 0.9,
      occurredAt: "2026-08-14T13:00:00Z"
    },
    {
      idempotencyKey: "dup-key", // Clave de idempotencia duplicada
      courseId: "course-marketing-101",
      lessonId: "les-1",
      packageId: "pkg-1",
      sessionId: "sess-1",
      activityId: "act-1-dup",
      kind: "quiz",
      lessonKnowledgeItemIds: ["lk-1"],
      status: "completed",
      score: 1.0,
      occurredAt: "2026-08-14T13:02:00Z"
    },
    {
      idempotencyKey: "key-abandoned", // Outcome abandonado
      courseId: "course-marketing-101",
      lessonId: "les-2",
      packageId: "pkg-2",
      sessionId: "sess-2",
      activityId: "act-2",
      kind: "quiz",
      lessonKnowledgeItemIds: ["lk-shared"],
      status: "abandoned",
      score: 0.0,
      occurredAt: "2026-08-14T13:10:00Z"
    },
    {
      idempotencyKey: "key-completed-shared", // Outcome completado para el compartido
      courseId: "course-marketing-101",
      lessonId: "les-2",
      packageId: "pkg-2",
      sessionId: "sess-2",
      activityId: "act-3",
      kind: "quiz",
      lessonKnowledgeItemIds: ["lk-shared"],
      status: "completed",
      score: 0.8,
      occurredAt: "2026-08-14T13:15:00Z"
    },
    {
      idempotencyKey: "key-completed-lk2",
      courseId: "course-marketing-101",
      lessonId: "les-2",
      packageId: "pkg-2",
      sessionId: "sess-2",
      activityId: "act-4",
      kind: "match",
      lessonKnowledgeItemIds: ["lk-2"],
      status: "completed",
      score: 0.6, // Promedio 0.6 (<0.7) -> Débil!
      occurredAt: "2026-08-14T13:20:00Z"
    }
  ];

  // --- Clonar para verificar no mutación ---
  const origCourse = JSON.stringify(mockCourse);
  const origUnits = JSON.stringify(mockUnits);
  const origLessons = JSON.stringify(mockLessons);
  const origKnowledge = JSON.stringify(mockCourseKnowledge);
  const origOutcomes = JSON.stringify(outcomes);

  // --- Ejecutar Agregación ---
  const result = aggregatePracticeByHierarchy(
    mockCourse,
    mockUnits,
    mockLessons,
    mockCourseKnowledge,
    outcomes
  );

  // --- Verificaciones de Inmutabilidad ---
  assert.strictEqual(JSON.stringify(mockCourse), origCourse);
  assert.strictEqual(JSON.stringify(mockUnits), origUnits);
  assert.strictEqual(JSON.stringify(mockLessons), origLessons);
  assert.strictEqual(JSON.stringify(mockCourseKnowledge), origKnowledge);
  assert.strictEqual(JSON.stringify(outcomes), origOutcomes);
  console.log("[OK] Inmutabilidad de entradas verificada.");

  // --- Verificaciones de Duplicados e Idempotencia ---
  assert.deepStrictEqual(result.ignoredDuplicateOutcomeKeys, ["dup-key"]);
  console.log("[OK] ignoredDuplicateOutcomeKeys conservado y ordenado.");

  // --- Verificaciones de Orden Estable ---
  assert.strictEqual(result.units[0].unitId, "unit-1", "Unidad 1 va primero.");
  assert.strictEqual(result.units[1].unitId, "unit-2", "Unidad 2 va segundo.");
  assert.strictEqual(result.lessons[0].lessonId, "les-1", "Lección 1 va primero.");
  assert.strictEqual(result.lessons[1].lessonId, "les-2", "Lección 2 va segundo.");
  assert.strictEqual(result.lessons[2].lessonId, "les-3", "Lección 3 va tercero.");
  console.log("[OK] Orden estable de lecciones y unidades según 'order'.");

  // --- Verificaciones de Mapeo y Métricas por Lección ---
  // les-1: Concepts asociados = ck-1 y ck-shared
  // - ck-1: attemptCount = 1 (dup-key), completedCount = 1, score = 0.9, lastPracticedAt = 13:00, isWeak = false
  // - ck-shared: no practicado en les-1 (intento en les-2 no se cuenta en les-1)
  // - Métricas les-1:
  //   total = 2, practiced = 1 (ck-1), attempts = 1, completed = 1, scoreAverage = 0.9, progressRatio = 0.5, weakCourseKnowledgeItemIds = [ck-shared]
  //   lastPracticedAt = 13:00
  const l1 = result.lessons.find(l => l.lessonId === "les-1");
  assert.ok(l1);
  assert.strictEqual(l1.totalKnowledgeItemCount, 2);
  assert.strictEqual(l1.practicedKnowledgeItemCount, 1);
  assert.strictEqual(l1.attemptCount, 1);
  assert.strictEqual(l1.completedCount, 1);
  assert.strictEqual(l1.scoreAverage, 0.9);
  assert.strictEqual(l1.progressRatio, 0.5);
  assert.deepStrictEqual(l1.weakCourseKnowledgeItemIds, ["ck-shared"]);
  assert.strictEqual(l1.lastPracticedAt, "2026-08-14T13:00:00Z");

  // les-2: Concepts asociados = ck-2 y ck-shared
  // - ck-2: attempt = 1, completed = 1, score = 0.6, lastPracticedAt = 13:20, isWeak = true (score < 0.7)
  // - ck-shared: attempt = 2, completed = 1, score = 0.8, lastPracticedAt = 13:15, isWeak = false
  // - Métricas les-2:
  //   total = 2, practiced = 2, attempts = 3, completed = 2, weightedScoreSum = (0.6*1 + 0.8*1) = 1.4
  //   scoreAverage = 0.7, progressRatio = 1.0, weakCourseKnowledgeItemIds = [ck-2]
  //   lastPracticedAt = 13:20
  const l2 = result.lessons.find(l => l.lessonId === "les-2");
  assert.ok(l2);
  assert.strictEqual(l2.totalKnowledgeItemCount, 2);
  assert.strictEqual(l2.practicedKnowledgeItemCount, 2);
  assert.strictEqual(l2.attemptCount, 3);
  assert.strictEqual(l2.completedCount, 2);
  assert.strictEqual(l2.scoreAverage, 0.7);
  assert.strictEqual(l2.progressRatio, 1.0);
  assert.deepStrictEqual(l2.weakCourseKnowledgeItemIds, ["ck-2"]);
  assert.strictEqual(l2.lastPracticedAt, "2026-08-14T13:20:00Z");

  // les-3: Concepts asociados = ck-unpracticed (sin práctica)
  // - ck-unpracticed: attempt = 0, completed = 0, score = 0, isWeak = true
  // - Métricas les-3: total = 1, practiced = 0, attempts = 0, completed = 0, scoreAverage = 0, progressRatio = 0.0, weak = [ck-unpracticed]
  const l3 = result.lessons.find(l => l.lessonId === "les-3");
  assert.ok(l3);
  assert.strictEqual(l3.totalKnowledgeItemCount, 1);
  assert.strictEqual(l3.practicedKnowledgeItemCount, 0);
  assert.strictEqual(l3.attemptCount, 0);
  assert.strictEqual(l3.completedCount, 0);
  assert.strictEqual(l3.scoreAverage, 0);
  assert.strictEqual(l3.progressRatio, 0.0);
  assert.deepStrictEqual(l3.weakCourseKnowledgeItemIds, ["ck-unpracticed"]);
  assert.strictEqual(l3.lastPracticedAt, undefined);
  console.log("[OK] Métricas por lección y debilidades calculadas correctamente.");

  // --- Verificaciones de Huérfanos por Lección y Curso ---
  // les-3 tiene lk-3-orphan que es huérfano (no está en courseKnowledge evidence)
  assert.deepStrictEqual(l3.orphanedLessonKnowledgeItemIds, ["lk-3-orphan"]);
  assert.deepStrictEqual(result.orphanedLessonKnowledgeItemIds, ["lk-3-orphan"]);
  console.log("[OK] Huérfanos recolectados determinísticamente.");

  // --- Verificaciones de Métricas por Unidad ---
  // unit-1: Contiene les-1 y les-2.
  // Concepts unidos = ck-1, ck-2, ck-shared. (Deduplicación del concepto compartido ck-shared)
  // - total = 3, practiced = 3, attempts = 4 (dup-key, key-abandoned, key-completed-shared, key-completed-lk2)
  // - completed = 3 (ck-1 completed 1, ck-2 completed 1, ck-shared completed 1)
  // - scoreAverage = (0.9*1 + 0.6*1 + 0.8*1) / 3 = 2.3 / 3 = 0.7667
  // - progress = 1.0, weak = [ck-2]
  const u1 = result.units.find(u => u.unitId === "unit-1");
  assert.ok(u1);
  assert.strictEqual(u1.totalKnowledgeItemCount, 3);
  assert.strictEqual(u1.practicedKnowledgeItemCount, 3);
  assert.strictEqual(u1.attemptCount, 4);
  assert.strictEqual(u1.completedCount, 3);
  assert.strictEqual(u1.scoreAverage, 0.7667);
  assert.strictEqual(u1.progressRatio, 1.0);
  assert.deepStrictEqual(u1.weakCourseKnowledgeItemIds, ["ck-2"]);
  assert.strictEqual(u1.lastPracticedAt, "2026-08-14T13:20:00Z");
  console.log("[OK] Métricas por unidad con concepto compartido deduplicado.");

  // --- Verificaciones de Métricas de Curso ---
  // curso completo: ck-1, ck-2, ck-shared, ck-unpracticed
  // - total = 4, practiced = 3, attempts = 4, completed = 3
  // - scoreAverage = (0.9*1 + 0.6*1 + 0.8*1) / 3 = 0.7667
  // - progress = 3 / 4 = 0.75
  // - weak = [ck-2, ck-unpracticed] (ordenado alfabéticamente)
  const courseMetrics = result.metrics;
  assert.strictEqual(courseMetrics.totalKnowledgeItemCount, 4);
  assert.strictEqual(courseMetrics.practicedKnowledgeItemCount, 3);
  assert.strictEqual(courseMetrics.attemptCount, 4);
  assert.strictEqual(courseMetrics.completedCount, 3);
  assert.strictEqual(courseMetrics.scoreAverage, 0.7667);
  assert.strictEqual(courseMetrics.progressRatio, 0.75);
  assert.deepStrictEqual(courseMetrics.weakCourseKnowledgeItemIds, ["ck-2", "ck-unpracticed"]);
  assert.strictEqual(courseMetrics.lastPracticedAt, "2026-08-14T13:20:00Z");
  console.log("[OK] Métricas globales del curso calculadas correctamente.");

  // --- Verificaciones de Validación de Consistencia (Errores) ---
  // 1. courseId no coincidente
  let didThrowCourseId = false;
  try {
    aggregatePracticeByHierarchy(
      { ...mockCourse, id: "course-different-999" },
      mockUnits,
      mockLessons,
      mockCourseKnowledge,
      outcomes
    );
  } catch (err: any) {
    didThrowCourseId = true;
    assert.ok(err.message.includes("courseId"));
  }
  assert.ok(didThrowCourseId);

  // 2. Unidad con courseId inconsistente
  let didThrowUnitCourseId = false;
  try {
    aggregatePracticeByHierarchy(
      mockCourse,
      [{ ...mockUnits[0], courseId: "course-different-999" }, mockUnits[1]],
      mockLessons,
      mockCourseKnowledge,
      outcomes
    );
  } catch (err: any) {
    didThrowUnitCourseId = true;
    assert.ok(err.message.includes("no pertenece al curso"));
  }
  assert.ok(didThrowUnitCourseId);

  // 3. Lección que pertenece a una unidad no recibida
  let didThrowLessonUnit = false;
  try {
    aggregatePracticeByHierarchy(
      mockCourse,
      [mockUnits[0]], // solo pasamos la unidad 2, la lección 1 y 2 apuntan a unit-1 (no provista)
      mockLessons,
      mockCourseKnowledge,
      outcomes
    );
  } catch (err: any) {
    didThrowLessonUnit = true;
    assert.ok(err.message.includes("no recibida"));
  }
  assert.ok(didThrowLessonUnit);
  console.log("[OK] Validación de consistencia de jerarquía verificada.");

  console.log("\n=== TODAS LAS PRUEBAS DE AGREGADOS DE LA FASE 8 PASARON CON ÉXITO ===");
}

runAggregatesTests();
