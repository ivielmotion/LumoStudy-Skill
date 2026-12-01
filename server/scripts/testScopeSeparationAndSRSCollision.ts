import assert from "assert";
import {
  aggregatePracticeByHierarchy,
  projectPracticeToMastery,
  buildLessonToCourseKnowledgeMap
} from "../study/masteryDomain";
import {
  mapOutcomeToCourseKnowledgeItemIds,
  calculateNextSRSState,
  reconstructCourseSRS,
  buildSRSSummary
} from "../study/srsDomain";
import {
  Course,
  CourseUnit,
  Lesson,
  CourseKnowledge,
  StudyActivityOutcome,
  ReviewActivityOutcome,
  SRSCardState
} from "../../src/types";

async function runScopeAndSRSCollisionTests() {
  console.log("================================================================================");
  console.log("SUITE DE PRUEBAS: ALCANCES DE ESTADÍSTICAS, AISLAMIENTO Y NO-COLISIÓN SRS");
  console.log("================================================================================");

  // -------------------------------------------------------------------------
  // 1. CONFIGURACIÓN DEL CURSO DE AUDITORÍA: 59 CONCEPTOS Y 4 LECCIONES
  // -------------------------------------------------------------------------
  const course: Course = {
    id: "course-pub-1",
    title: "Publicidad",
    description: "Curso de prueba para validar los alcances de estadísticas y SRS.",
    createdAt: "2026-08-22T00:00:00Z"
  };

  const unit1: CourseUnit = {
    id: "unit-1",
    courseId: "course-pub-1",
    title: "Unidad 1",
    order: 1
  };

  const lesson1: Lesson = {
    id: "lesson-1",
    unitId: "unit-1",
    title: "1. Fundamentos",
    order: 1,
    summary: "Conceptos fundamentales.",
    knowledgeItems: Array.from({ length: 13 }, (_, i) => ({
      id: `ki-${String(i + 1).padStart(3, "0")}`,
      title: `L1 Concepto ${i + 1}`,
      type: "concept",
      explanation: "...",
      importance: "high",
      scope: "domain_specific"
    }))
  };

  const lesson2: Lesson = {
    id: "lesson-2",
    unitId: "unit-1",
    title: "2. Reglas y brief 1",
    order: 2,
    summary: "Reglas y brief.",
    knowledgeItems: Array.from({ length: 10 }, (_, i) => ({
      id: `ki-${String(i + 1).padStart(3, "0")}`, // IDs repetidos 'ki-001' ... 'ki-010'
      title: `L2 Concepto ${i + 1}`,
      type: "concept",
      explanation: "...",
      importance: "high",
      scope: "domain_specific"
    }))
  };

  const lesson3: Lesson = {
    id: "lesson-3",
    unitId: "unit-1",
    title: "3. Reglas y brief 2",
    order: 3,
    summary: "Reglas y brief avanzado.",
    knowledgeItems: Array.from({ length: 27 }, (_, i) => ({
      id: `ki-${String(i + 1).padStart(3, "0")}`,
      title: `L3 Concepto ${i + 1}`,
      type: "concept",
      explanation: "...",
      importance: "medium",
      scope: "domain_specific"
    }))
  };

  const lesson4: Lesson = {
    id: "lesson-4",
    unitId: "unit-1",
    title: "4. Investigación",
    order: 4,
    summary: "Investigación publicitaria.",
    knowledgeItems: Array.from({ length: 12 }, (_, i) => ({
      id: `ki-${String(i + 1).padStart(3, "0")}`,
      title: `L4 Concepto ${i + 1}`,
      type: "concept",
      explanation: "...",
      importance: "high",
      scope: "domain_specific"
    }))
  };

  const allLessons = [lesson1, lesson2, lesson3, lesson4];

  // Construir 59 CourseKnowledgeItems únicos en courseKnowledge (13 en L1, 10 en L2, 27 en L3, 12 en L4, 3 compartidos)
  const courseKnowledgeItems: CourseKnowledge["items"] = [];

  // 13 de Lesson 1
  for (let i = 1; i <= 13; i++) {
    const kId = `ki-${String(i).padStart(3, "0")}`;
    const evidence = [{ lessonId: "lesson-1", lessonKnowledgeItemId: kId, sourceRefs: [] }];
    // Compartir 2 conceptos con Lesson 2 y 1 con Lesson 4
    if (i === 1) {
      evidence.push({ lessonId: "lesson-2", lessonKnowledgeItemId: "ki-009", sourceRefs: [] });
    } else if (i === 2) {
      evidence.push({ lessonId: "lesson-2", lessonKnowledgeItemId: "ki-010", sourceRefs: [] });
    } else if (i === 3) {
      evidence.push({ lessonId: "lesson-4", lessonKnowledgeItemId: "ki-012", sourceRefs: [] });
    }

    courseKnowledgeItems.push({
      id: `concept-l1-${i}`,
      courseId: "course-pub-1",
      title: `Concepto L1-${i}`,
      explanation: "...",
      importance: "high",
      scope: "domain_specific",
      type: "concept",
      evidence
    });
  }

  // 8 conceptos exclusivos de Lesson 2 (ki-001..ki-008) -> Total en L2 = 2 compartidos + 8 = 10
  for (let i = 1; i <= 8; i++) {
    const kId = `ki-${String(i).padStart(3, "0")}`;
    courseKnowledgeItems.push({
      id: `concept-l2-${i}`,
      courseId: "course-pub-1",
      title: `Concepto L2-${i}`,
      explanation: "...",
      importance: "high",
      scope: "domain_specific",
      type: "concept",
      evidence: [{ lessonId: "lesson-2", lessonKnowledgeItemId: kId, sourceRefs: [] }]
    });
  }

  // 27 conceptos de Lesson 3 (ki-001..ki-027)
  for (let i = 1; i <= 27; i++) {
    const kId = `ki-${String(i).padStart(3, "0")}`;
    courseKnowledgeItems.push({
      id: `concept-l3-${i}`,
      courseId: "course-pub-1",
      title: `Concepto L3-${i}`,
      explanation: "...",
      importance: "medium",
      scope: "domain_specific",
      type: "concept",
      evidence: [{ lessonId: "lesson-3", lessonKnowledgeItemId: kId, sourceRefs: [] }]
    });
  }

  // 11 conceptos exclusivos de Lesson 4 (ki-001..ki-011) -> Total en L4 = 1 compartido + 11 = 12
  for (let i = 1; i <= 11; i++) {
    const kId = `ki-${String(i).padStart(3, "0")}`;
    courseKnowledgeItems.push({
      id: `concept-l4-${i}`,
      courseId: "course-pub-1",
      title: `Concepto L4-${i}`,
      explanation: "...",
      importance: "high",
      scope: "domain_specific",
      type: "concept",
      evidence: [{ lessonId: "lesson-4", lessonKnowledgeItemId: kId, sourceRefs: [] }]
    });
  }

  const courseKnowledge: CourseKnowledge = {
    courseId: "course-pub-1",
    updatedAt: "2026-08-22T00:00:00Z",
    items: courseKnowledgeItems
  };

  assert.strictEqual(courseKnowledge.items.length, 59, "El curso debe tener exactamente 59 conceptos totales");

  // -------------------------------------------------------------------------
  // [13.1] PRUEBAS DE ESTADÍSTICAS Y ALCANCES
  // -------------------------------------------------------------------------
  console.log("\n--- [13.1] PRUEBAS DE ESTADÍSTICAS Y SELECCIÓN DE ALCANCE ---");

  // Simular 3 actividades completadas en Lección 1 y 1 abandonada
  // Actividad 1: 1 concepto (ki-001)
  // Actividad 2: 2 conceptos (ki-002, ki-003) -> Debe contar como 1 sola actividad evaluada
  // Actividad 3: 1 concepto (ki-004)
  // Actividad 4: Abandonada (ki-005) -> No debe contar como actividad evaluada
  const outcomes: StudyActivityOutcome[] = [
    {
      courseId: "course-pub-1",
      lessonId: "lesson-1",
      packageId: "pkg-1",
      sessionId: "ses-1",
      activityId: "act-1",
      idempotencyKey: "outcome-act-1",
      kind: "quiz",
      lessonKnowledgeItemIds: ["ki-001"],
      score: 1.0,
      occurredAt: "2026-08-22T01:00:00Z",
      status: "completed"
    },
    {
      courseId: "course-pub-1",
      lessonId: "lesson-1",
      packageId: "pkg-1",
      sessionId: "ses-1",
      activityId: "act-2",
      idempotencyKey: "outcome-act-2",
      kind: "quiz",
      lessonKnowledgeItemIds: ["ki-002", "ki-003"], // Multi-concepto
      score: 0.9,
      occurredAt: "2026-08-22T01:05:00Z",
      status: "completed"
    },
    {
      courseId: "course-pub-1",
      lessonId: "lesson-1",
      packageId: "pkg-1",
      sessionId: "ses-1",
      activityId: "act-3",
      idempotencyKey: "outcome-act-3",
      kind: "quiz",
      lessonKnowledgeItemIds: ["ki-004"],
      score: 1.0,
      occurredAt: "2026-08-22T01:10:00Z",
      status: "completed"
    },
    {
      courseId: "course-pub-1",
      lessonId: "lesson-1",
      packageId: "pkg-1",
      sessionId: "ses-1",
      activityId: "act-4-abandoned",
      idempotencyKey: "outcome-act-4-abandoned",
      kind: "match",
      lessonKnowledgeItemIds: ["ki-005"],
      score: 0.0,
      occurredAt: "2026-08-22T01:15:00Z",
      status: "abandoned"
    }
  ];

  const practiceAggregate = aggregatePracticeByHierarchy(
    course,
    [unit1],
    allLessons,
    courseKnowledge,
    outcomes
  );

  // 1. Verificar Lección 1
  console.log("[13.1.1] Verificando métricas de Lección 1...");
  const l1Agg = practiceAggregate.lessons.find(l => l.lessonId === "lesson-1")!;
  assert.strictEqual(l1Agg.totalKnowledgeItemCount, 13, "Lección 1 debe tener 13 conceptos totales, no 59");
  assert.strictEqual(l1Agg.practicedKnowledgeItemCount, 5, "Lección 1 debe tener 5 conceptos practicados (ki-001..ki-005 con intentos)");
  assert.strictEqual(l1Agg.evaluatedActivitiesCount, 3, "Lección 1 debe tener exactamente 3 actividades evaluadas (la multi-concepto cuenta como 1, y la abandonada se excluye)");
  assert.strictEqual(l1Agg.outcomesCount, 3, "outcomesCount debe ser 3");
  console.log("  [PASS] Lección 1 usa sus 13 conceptos y 3 actividades evaluadas.");

  // 2. Verificar Lección 2 (Aislamiento: no practicada)
  console.log("[13.1.2] Verificando aislamiento de Lección 2...");
  const l2Agg = practiceAggregate.lessons.find(l => l.lessonId === "lesson-2")!;
  assert.strictEqual(l2Agg.totalKnowledgeItemCount, 10, "Lección 2 debe tener 10 conceptos totales");
  assert.strictEqual(l2Agg.practicedKnowledgeItemCount, 0, "Lección 2 debe tener 0 practicados");
  assert.strictEqual(l2Agg.evaluatedActivitiesCount, 0, "Lección 2 debe tener 0 actividades evaluadas");
  console.log("  [PASS] Lección 2 permanece intacta con 0 practicados.");

  // 3. Verificar Unidad 1 (Suma acumulada de todas sus lecciones: 59 conceptos)
  console.log("[13.1.3] Verificando métricas de Unidad 1...");
  const u1Agg = practiceAggregate.units.find(u => u.unitId === "unit-1")!;
  assert.strictEqual(u1Agg.totalKnowledgeItemCount, 59, "Unidad 1 debe sumar 59 conceptos de sus 4 lecciones");
  assert.strictEqual(u1Agg.practicedKnowledgeItemCount, 5, "Unidad 1 refleja los 5 conceptos practicados en sus lecciones");
  assert.strictEqual(u1Agg.evaluatedActivitiesCount, 3, "Unidad 1 suma 3 actividades evaluadas de sus lecciones");
  console.log("  [PASS] Unidad 1 acumula las 4 lecciones con 59 conceptos.");

  // 4. Verificar Curso Completo
  console.log("[13.1.4] Verificando métricas del Curso Completo...");
  assert.strictEqual(practiceAggregate.metrics.totalKnowledgeItemCount, 59, "Curso completo debe tener 59 conceptos");
  assert.strictEqual(practiceAggregate.metrics.evaluatedActivitiesCount, 3, "Curso completo debe tener 3 actividades evaluadas");
  console.log("  [PASS] Curso completo verificado.");

  // -------------------------------------------------------------------------
  // [13.2] PRUEBAS DE NO-COLISIÓN SRS POR IDENTIFICADORES REPETIDOS
  // -------------------------------------------------------------------------
  console.log("\n--- [13.2] PRUEBAS DE NO-COLISIÓN SRS POR IDs REPETIDOS ---");

  // Outcome de Lección 1 para 'ki-001'
  const outcomeL1_ki1: StudyActivityOutcome = {
    courseId: "course-pub-1",
    lessonId: "lesson-1",
    packageId: "pkg-1",
    sessionId: "ses-1",
    activityId: "act-l1-k1",
    idempotencyKey: "outcome-l1-k1-unique",
    kind: "quiz",
    lessonKnowledgeItemIds: ["ki-001"],
    score: 1.0,
    occurredAt: "2026-08-22T02:00:00Z",
    status: "completed"
  };

  // Mapear con la nueva función estricta
  const mappedConceptsL1 = mapOutcomeToCourseKnowledgeItemIds(outcomeL1_ki1, courseKnowledge);
  assert.deepStrictEqual(mappedConceptsL1, ["concept-l1-1"], "Debe mapear ÚNICAMENTE al concepto concept-l1-1 de la Lección 1");
  assert.ok(!mappedConceptsL1.includes("concept-l2-1"), "NUNCA debe tocar concept-l2-1 de la Lección 2 aunque comparta el ID ki-001");
  console.log("  [PASS] Mapeo estricto resolvió concept-l1-1 y excluyó concept-l2-1.");

  // Outcome de Lección 2 para 'ki-001'
  const outcomeL2_ki1: StudyActivityOutcome = {
    courseId: "course-pub-1",
    lessonId: "lesson-2",
    packageId: "pkg-2",
    sessionId: "ses-2",
    activityId: "act-l2-k1",
    idempotencyKey: "outcome-l2-k1-unique",
    kind: "quiz",
    lessonKnowledgeItemIds: ["ki-001"],
    score: 0.9,
    occurredAt: "2026-08-22T02:10:00Z",
    status: "completed"
  };

  const mappedConceptsL2 = mapOutcomeToCourseKnowledgeItemIds(outcomeL2_ki1, courseKnowledge);
  assert.deepStrictEqual(mappedConceptsL2, ["concept-l2-1"], "Debe mapear ÚNICAMENTE al concepto concept-l2-1 de la Lección 2");
  console.log("  [PASS] Mapeo de Lección 2 resolvió únicamente concept-l2-1.");

  const outcomeWithoutLesson = { ...outcomeL1_ki1, lessonId: "" };
  assert.deepStrictEqual(
    mapOutcomeToCourseKnowledgeItemIds(outcomeWithoutLesson, courseKnowledge),
    [],
    "Un outcome sin lección no debe mapear IDs de ninguna lección"
  );
  console.log("  [PASS] Outcome sin lección rechazado sin mezclar conceptos.");

  // Reconstrucción completa del curso con ambos outcomes
  console.log("[13.2.3] Ejecutando reconstrucción determinista SRS con outcomes de ambas lecciones...");
  const { states: srsStates, summary: fullCourseSummary } = reconstructCourseSRS(
    "course-pub-1",
    "default-profile",
    [outcomeL1_ki1, outcomeL2_ki1],
    courseKnowledge,
    new Date("2026-08-22T03:00:00Z")
  );

  assert.strictEqual(srsStates.length, 2, "Deben existir exactamente 2 estados SRS generados");
  const stateL1 = srsStates.find(s => s.courseKnowledgeItemId === "concept-l1-1");
  const stateL2 = srsStates.find(s => s.courseKnowledgeItemId === "concept-l2-1");

  assert.ok(stateL1, "concept-l1-1 debe tener estado");
  assert.ok(stateL2, "concept-l2-1 debe tener estado");
  assert.strictEqual(stateL1.level, 1, "concept-l1-1 sube a nivel 1");
  assert.strictEqual(stateL2.level, 1, "concept-l2-1 sube a nivel 1");
  assert.strictEqual(stateL1.lastOutcomeKey, "outcome-l1-k1-unique");
  assert.strictEqual(stateL2.lastOutcomeKey, "outcome-l2-k1-unique");
  console.log("  [PASS] Estados SRS reconstruidos independientemente sin interferencias.");

  // -------------------------------------------------------------------------
  // [13.3] PRUEBAS DE RESUMEN SRS POR ÁMBITO FILTRADO (Lección vs Unidad vs Curso)
  // -------------------------------------------------------------------------
  console.log("\n--- [13.3] PRUEBAS DE RESUMEN SRS POR ÁMBITO (FILTROS) ---");

  // Resumen del Curso Completo
  assert.strictEqual(fullCourseSummary.totalConcepts, 59, "Resumen del curso debe reportar 59 conceptos totales");

  // Resumen de Lección 1
  const l1ConceptIds = new Set(courseKnowledgeItems.filter(i => i.evidence.some(e => e.lessonId === "lesson-1")).map(i => i.id));
  const l1States = srsStates.filter(s => l1ConceptIds.has(s.courseKnowledgeItemId));
  const l1CourseKnowledge: CourseKnowledge = {
    ...courseKnowledge,
    items: courseKnowledge.items.filter(i => l1ConceptIds.has(i.id))
  };
  const l1Summary = buildSRSSummary("course-pub-1", "default-profile", l1States, l1CourseKnowledge, new Date("2026-08-22T03:00:00Z"));

  assert.strictEqual(l1Summary.totalConcepts, 13, "Resumen SRS de Lección 1 debe reportar 13 conceptos totales");
  assert.strictEqual(l1Summary.learningCount + l1Summary.newCount + l1Summary.masteredCount, 13);
  console.log("  [PASS] Resumen SRS de Lección 1 reporta exactamente 13 conceptos.");

  console.log("\n================================================================================");
  console.log("TODAS LAS PRUEBAS DETERMINISTAS DE SEPARACIÓN DE ALCANCES Y SRS PASARON AL 100%");
  console.log("================================================================================");
}

runScopeAndSRSCollisionTests().catch(err => {
  console.error("Fallo en pruebas:", err);
  process.exit(1);
});
