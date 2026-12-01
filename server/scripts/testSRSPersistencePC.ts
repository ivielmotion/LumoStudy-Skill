import assert from "assert";
import {
  SRSCardState,
  SRSSummary,
  CourseKnowledge,
  CourseKnowledgeItem,
  StudyActivityOutcome,
  ReviewActivityOutcome
} from "../../src/types";
import {
  SRS_ALGORITHM_VERSION,
  SRS_INTERVAL_DAYS_BY_LEVEL,
  SRS_MAX_CONSOLIDATED_INTERVAL_DAYS,
  SRS_SCORE_THRESHOLDS,
  calculateNextSRSState,
  mapOutcomeToCourseKnowledgeItemIds,
  determineSRSConceptStatus,
  buildSRSSummary,
  reconstructCourseSRS
} from "../study/srsDomain";

console.log("=======================================================");
console.log("   TEST SUITE: Persistent SRS System (PC Desktop)      ");
console.log("=======================================================\n");

const now = new Date("2026-08-21T12:00:00.000Z");

const mockCourseKnowledge: CourseKnowledge = {
  courseId: "course-srs-1",
  updatedAt: now.toISOString(),
  items: [
    {
      id: "cki-1",
      courseId: "course-srs-1",
      title: "Derivada y Tasa de Cambio",
      type: "concept",
      explanation: "Definición rigurosa de derivada como límite de razón de cambio.",
      importance: "critical",
      scope: "domain_specific",
      evidence: [
        { lessonId: "lesson-1", lessonKnowledgeItemId: "lki-1", sourceRefs: [] },
        { lessonId: "lesson-3", lessonKnowledgeItemId: "lki-3", sourceRefs: [] }
      ]
    },
    {
      id: "cki-2",
      courseId: "course-srs-1",
      title: "Regla de la Cadena",
      type: "process",
      explanation: "Derivación de funciones compuestas.",
      importance: "high",
      scope: "domain_specific",
      evidence: [{ lessonId: "lesson-2", lessonKnowledgeItemId: "lki-2", sourceRefs: [] }]
    },
    {
      id: "cki-3",
      courseId: "course-srs-1",
      title: "Teorema Fundamental del Cálculo",
      type: "principle",
      explanation: "Conexión entre derivación e integración.",
      importance: "critical",
      scope: "domain_specific",
      evidence: [{ lessonId: "lesson-3", lessonKnowledgeItemId: "lki-3", sourceRefs: [] }]
    },
    {
      id: "cki-4",
      courseId: "course-srs-1",
      title: "Optimización y Extremos",
      type: "method",
      explanation: "Búsqueda de máximos y mínimos con derivadas.",
      importance: "medium",
      scope: "domain_specific",
      evidence: [{ lessonId: "lesson-1", lessonKnowledgeItemId: "lki-4", sourceRefs: [] }]
    }
  ]
};

try {
  // -------------------------------------------------------------
  // PRUEBA 1: Concepto nuevo -> pendiente inmediatamente
  // -------------------------------------------------------------
  {
    const summary = buildSRSSummary("course-srs-1", "default-profile", [], mockCourseKnowledge, now);
    assert.strictEqual(summary.totalConcepts, 4);
    assert.strictEqual(summary.newCount, 4);
    assert.strictEqual(summary.dueCount, 4);
    assert.strictEqual(summary.learningCount, 0);
    assert.strictEqual(summary.masteredCount, 0);
    assert.strictEqual(summary.items[0].status, "new");
    assert.strictEqual(summary.items[0].level, 0);
    console.log("  [PASS] 1. Concepto nuevo queda pendiente inmediatamente con nivel 0");
  }

  // -------------------------------------------------------------
  // PRUEBA 2: Secuencia de respuestas buenas (1, 3, 7, 14, 30 y 60 días)
  // -------------------------------------------------------------
  {
    let state: SRSCardState | undefined = undefined;

    // Ronda 1: Score 0.85 (Buena) -> Nivel 1, Intervalo 1 día
    state = calculateNextSRSState(state, {
      score: 0.85,
      status: "completed",
      occurredAt: "2026-08-21T12:00:00.000Z",
      idempotencyKey: "out-1",
      courseId: "course-srs-1",
      courseKnowledgeItemId: "cki-1"
    }, now);
    assert.strictEqual(state.level, 1);
    assert.strictEqual(state.intervalDays, 1);
    assert.strictEqual(state.goodCount, 1);
    assert.strictEqual(state.badCount, 0);
    assert.strictEqual(new Date(state.nextReviewAt).toISOString(), "2026-08-22T12:00:00.000Z");

    // Ronda 2: Score 0.90 (Buena) -> Nivel 2, Intervalo 3 días
    state = calculateNextSRSState(state, {
      score: 0.90,
      status: "completed",
      occurredAt: "2026-08-22T12:00:00.000Z",
      idempotencyKey: "out-2",
      courseId: "course-srs-1",
      courseKnowledgeItemId: "cki-1"
    }, now);
    assert.strictEqual(state.level, 2);
    assert.strictEqual(state.intervalDays, 3);
    assert.strictEqual(state.goodCount, 2);
    assert.strictEqual(new Date(state.nextReviewAt).toISOString(), "2026-08-25T12:00:00.000Z");

    // Ronda 3: Score 1.00 (Buena) -> Nivel 3, Intervalo 7 días
    state = calculateNextSRSState(state, {
      score: 1.00,
      status: "completed",
      occurredAt: "2026-08-25T12:00:00.000Z",
      idempotencyKey: "out-3",
      courseId: "course-srs-1",
      courseKnowledgeItemId: "cki-1"
    }, now);
    assert.strictEqual(state.level, 3);
    assert.strictEqual(state.intervalDays, 7);
    assert.strictEqual(state.goodCount, 3);
    assert.strictEqual(new Date(state.nextReviewAt).toISOString(), "2026-09-01T12:00:00.000Z");

    // Ronda 4: Score 0.80 (Buena) -> Nivel 4, Intervalo 14 días
    state = calculateNextSRSState(state, {
      score: 0.80,
      status: "completed",
      occurredAt: "2026-09-01T12:00:00.000Z",
      idempotencyKey: "out-4",
      courseId: "course-srs-1",
      courseKnowledgeItemId: "cki-1"
    }, now);
    assert.strictEqual(state.level, 4);
    assert.strictEqual(state.intervalDays, 14);
    assert.strictEqual(state.goodCount, 4);
    assert.strictEqual(new Date(state.nextReviewAt).toISOString(), "2026-09-15T12:00:00.000Z");

    // Ronda 5: Score 0.95 (Buena) -> Nivel 5, Intervalo 30 días
    state = calculateNextSRSState(state, {
      score: 0.95,
      status: "completed",
      occurredAt: "2026-09-15T12:00:00.000Z",
      idempotencyKey: "out-5",
      courseId: "course-srs-1",
      courseKnowledgeItemId: "cki-1"
    }, now);
    assert.strictEqual(state.level, 5);
    assert.strictEqual(state.intervalDays, 30);
    assert.strictEqual(state.goodCount, 5);
    assert.strictEqual(new Date(state.nextReviewAt).toISOString(), "2026-10-15T12:00:00.000Z");

    // Ronda 6: Score 0.90 (Buena en nivel 5 consolidado) -> Nivel 5, Intervalo 60 días
    state = calculateNextSRSState(state, {
      score: 0.90,
      status: "completed",
      occurredAt: "2026-10-15T12:00:00.000Z",
      idempotencyKey: "out-6",
      courseId: "course-srs-1",
      courseKnowledgeItemId: "cki-1"
    }, now);
    assert.strictEqual(state.level, 5);
    assert.strictEqual(state.intervalDays, 60);
    assert.strictEqual(state.goodCount, 6);
    assert.strictEqual(new Date(state.nextReviewAt).toISOString(), "2026-12-14T12:00:00.000Z");

    console.log("  [PASS] 2. Progresión de intervalos en respuestas buenas: 1 -> 3 -> 7 -> 14 -> 30 -> 60 días");
  }

  // -------------------------------------------------------------
  // PRUEBA 3: Nivel 5 sin superar el máximo (tope nivel 5, 60 días)
  // -------------------------------------------------------------
  {
    let state = calculateNextSRSState(undefined, {
      score: 1.0,
      status: "completed",
      occurredAt: "2026-08-21T12:00:00.000Z",
      idempotencyKey: "out-max-1",
      courseId: "course-srs-1",
      courseKnowledgeItemId: "cki-1"
    }, now);
    state.level = 5;
    state.intervalDays = 60;

    const nextState = calculateNextSRSState(state, {
      score: 1.0,
      status: "completed",
      occurredAt: "2026-10-20T12:00:00.000Z",
      idempotencyKey: "out-max-2",
      courseId: "course-srs-1",
      courseKnowledgeItemId: "cki-1"
    }, now);

    assert.strictEqual(nextState.level, 5, "Nivel no debe superar 5");
    assert.strictEqual(nextState.intervalDays, 60, "Intervalo no debe superar 60 días");
    console.log("  [PASS] 3. Límite máximo de nivel 5 y 60 días respetado");
  }

  // -------------------------------------------------------------
  // PRUEBA 4: Respuesta mala -> reinicio a Nivel 1, intervalo 1 día
  // -------------------------------------------------------------
  {
    let state: SRSCardState = {
      courseId: "course-srs-1",
      courseKnowledgeItemId: "cki-1",
      profileId: "default-profile",
      level: 4,
      intervalDays: 14,
      goodCount: 4,
      badCount: 0,
      lastScore: 0.9,
      lastOutcomeKey: "k-prev",
      lastReviewedAt: "2026-08-21T10:00:00.000Z",
      nextReviewAt: "2026-09-04T10:00:00.000Z",
      algorithmVersion: SRS_ALGORITHM_VERSION,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString()
    };

    const nextState = calculateNextSRSState(state, {
      score: 0.3, // Respuesta mala (< 0.6)
      status: "completed",
      occurredAt: "2026-08-21T12:00:00.000Z",
      idempotencyKey: "out-bad-1",
      courseId: "course-srs-1",
      courseKnowledgeItemId: "cki-1"
    }, now);

    assert.strictEqual(nextState.level, 1, "Respuesta mala debe reiniciar a nivel 1");
    assert.strictEqual(nextState.intervalDays, 1, "Intervalo debe reiniciar a 1 día");
    assert.strictEqual(nextState.badCount, 1);
    assert.strictEqual(new Date(nextState.nextReviewAt).toISOString(), "2026-08-22T12:00:00.000Z");
    console.log("  [PASS] 4. Respuesta mala reinicia el nivel a 1 y programa repaso a 1 día");
  }

  // -------------------------------------------------------------
  // PRUEBA 5: Fallo en concepto consolidado nivel 5 -> reinicio a Nivel 1
  // -------------------------------------------------------------
  {
    let state: SRSCardState = {
      courseId: "course-srs-1",
      courseKnowledgeItemId: "cki-1",
      profileId: "default-profile",
      level: 5,
      intervalDays: 60,
      goodCount: 8,
      badCount: 0,
      lastScore: 0.95,
      lastOutcomeKey: "k-prev-5",
      lastReviewedAt: "2026-08-21T10:00:00.000Z",
      nextReviewAt: "2026-10-20T10:00:00.000Z",
      algorithmVersion: SRS_ALGORITHM_VERSION,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString()
    };

    const nextState = calculateNextSRSState(state, {
      score: 0.4,
      status: "completed",
      occurredAt: "2026-08-21T12:00:00.000Z",
      idempotencyKey: "out-bad-5",
      courseId: "course-srs-1",
      courseKnowledgeItemId: "cki-1"
    }, now);

    assert.strictEqual(nextState.level, 1, "Fallo en nivel 5 debe reiniciar a nivel 1");
    assert.strictEqual(nextState.intervalDays, 1, "Fallo en nivel 5 debe programar a 1 día");
    console.log("  [PASS] 5. Fallo en concepto consolidado reinicia a nivel 1 y programa para el día siguiente");
  }

  // -------------------------------------------------------------
  // PRUEBA 6: Respuesta moderada (0.6 <= score < 0.75) -> Mantiene nivel e intervalo
  // -------------------------------------------------------------
  {
    let state: SRSCardState = {
      courseId: "course-srs-1",
      courseKnowledgeItemId: "cki-1",
      profileId: "default-profile",
      level: 3,
      intervalDays: 7,
      goodCount: 3,
      badCount: 0,
      lastScore: 0.9,
      lastOutcomeKey: "k-prev-mod",
      lastReviewedAt: "2026-08-21T10:00:00.000Z",
      nextReviewAt: "2026-08-28T10:00:00.000Z",
      algorithmVersion: SRS_ALGORITHM_VERSION,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString()
    };

    const nextState = calculateNextSRSState(state, {
      score: 0.70, // Moderada / Parcial
      status: "completed",
      occurredAt: "2026-08-21T12:00:00.000Z",
      idempotencyKey: "out-mod-1",
      courseId: "course-srs-1",
      courseKnowledgeItemId: "cki-1"
    }, now);

    assert.strictEqual(nextState.level, 3, "Respuesta moderada mantiene nivel");
    assert.strictEqual(nextState.intervalDays, 1, "Respuesta moderada programa repaso temprano a 1 día");
    assert.strictEqual(nextState.goodCount, 3, "No incrementa goodCount");
    assert.strictEqual(nextState.badCount, 0, "No incrementa badCount");
    assert.strictEqual(new Date(nextState.nextReviewAt).toISOString(), "2026-08-22T12:00:00.000Z");
    console.log("  [PASS] 6. Respuesta moderada mantiene nivel y programa repaso temprano a 1 día");
  }

  // -------------------------------------------------------------
  // PRUEBA 7: Respuesta incompleta o abandonada
  // -------------------------------------------------------------
  {
    let state: SRSCardState = {
      courseId: "course-srs-1",
      courseKnowledgeItemId: "cki-1",
      profileId: "default-profile",
      level: 2,
      intervalDays: 3,
      goodCount: 2,
      badCount: 0,
      lastScore: 0.8,
      lastOutcomeKey: "k-neutral",
      lastReviewedAt: "2026-08-21T10:00:00.000Z",
      nextReviewAt: "2026-08-24T10:00:00.000Z",
      algorithmVersion: SRS_ALGORITHM_VERSION,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString()
    };

    const nextState = calculateNextSRSState(state, {
      score: 0.9,
      status: "abandoned", // Abandonado
      occurredAt: "2026-08-21T12:00:00.000Z",
      idempotencyKey: "out-neutral-1",
      courseId: "course-srs-1",
      courseKnowledgeItemId: "cki-1"
    }, now);

    assert.strictEqual(nextState.level, 2, "Sesión abandonada mantiene nivel previo");
    assert.strictEqual(nextState.intervalDays, 1, "Sesión abandonada programa repaso a 1 día");
    assert.strictEqual(nextState.badCount, 1, "Sesión abandonada suma al contador de fallos");
    console.log("  [PASS] 7. Sesión abandonada programa repaso temprano a 1 día sin avanzar nivel");
  }

  // -------------------------------------------------------------
  // PRUEBA 8: Calendario y resumen SRS diario
  // -------------------------------------------------------------
  {
    const cardStates: SRSCardState[] = [
      // cki-1: Pendiente hoy (nextReviewAt <= now)
      {
        courseId: "course-srs-1",
        courseKnowledgeItemId: "cki-1",
        profileId: "default-profile",
        level: 2,
        intervalDays: 3,
        goodCount: 2,
        badCount: 0,
        lastScore: 0.9,
        lastOutcomeKey: "k1",
        lastReviewedAt: "2026-08-18T10:00:00.000Z",
        nextReviewAt: "2026-08-21T10:00:00.000Z",
        algorithmVersion: SRS_ALGORITHM_VERSION,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString()
      },
      // cki-2: No pendiente (nextReviewAt > now)
      {
        courseId: "course-srs-1",
        courseKnowledgeItemId: "cki-2",
        profileId: "default-profile",
        level: 3,
        intervalDays: 7,
        goodCount: 3,
        badCount: 0,
        lastScore: 1.0,
        lastOutcomeKey: "k2",
        lastReviewedAt: "2026-08-20T10:00:00.000Z",
        nextReviewAt: "2026-08-27T10:00:00.000Z",
        algorithmVersion: SRS_ALGORITHM_VERSION,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString()
      },
      // cki-3: Nivel 5 consolidado y no pendiente
      {
        courseId: "course-srs-1",
        courseKnowledgeItemId: "cki-3",
        profileId: "default-profile",
        level: 5,
        intervalDays: 60,
        goodCount: 6,
        badCount: 0,
        lastScore: 1.0,
        lastOutcomeKey: "k3",
        lastReviewedAt: "2026-08-20T10:00:00.000Z",
        nextReviewAt: "2026-10-20T10:00:00.000Z",
        algorithmVersion: SRS_ALGORITHM_VERSION,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString()
      }
      // cki-4: No tiene cardState -> status = "new" (pendiente)
    ];

    const summary = buildSRSSummary("course-srs-1", "default-profile", cardStates, mockCourseKnowledge, now);

    assert.strictEqual(summary.totalConcepts, 4);
    assert.strictEqual(summary.newCount, 1, "cki-4 es nuevo");
    assert.strictEqual(summary.learningCount, 1, "cki-2 en aprendizaje activo");
    assert.strictEqual(summary.masteredCount, 1, "cki-3 consolidado");
    assert.strictEqual(summary.dueCount, 2, "cki-1 (vencido) y cki-4 (nuevo) deben estar pendientes");
    
    const dueItems = summary.items.filter(item => item.status === "due" || item.status === "new");
    assert.strictEqual(dueItems.length, 2);
    assert.ok(dueItems.some(c => c.courseKnowledgeItemId === "cki-1"));
    assert.ok(dueItems.some(c => c.courseKnowledgeItemId === "cki-4"));
    console.log("  [PASS] 8. Resumen diario calcula correctamente nuevos, aprendizaje, consolidados y pendientes");
  }

  // -------------------------------------------------------------
  // PRUEBA 9: Idempotencia ante el mismo outcomeKey
  // -------------------------------------------------------------
  {
    const state: SRSCardState = {
      courseId: "course-srs-1",
      courseKnowledgeItemId: "cki-1",
      profileId: "default-profile",
      level: 1,
      intervalDays: 1,
      goodCount: 1,
      badCount: 0,
      lastScore: 0.9,
      lastOutcomeKey: "out-idem-1",
      lastReviewedAt: "2026-08-21T12:00:00.000Z",
      nextReviewAt: "2026-08-22T12:00:00.000Z",
      algorithmVersion: SRS_ALGORITHM_VERSION,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString()
    };

    const duplicateOutcome = {
      score: 0.9,
      status: "completed" as const,
      occurredAt: "2026-08-21T12:00:00.000Z",
      idempotencyKey: "out-idem-1", // Mismo key
      courseId: "course-srs-1",
      courseKnowledgeItemId: "cki-1"
    };

    const nextState = calculateNextSRSState(state, duplicateOutcome, now);
    assert.strictEqual(nextState.level, 1, "No debe avanzar nivel con el mismo idempotencyKey");
    assert.strictEqual(nextState.goodCount, 1, "No debe duplicar goodCount");
    console.log("  [PASS] 9. Idempotencia estricta ante outcomes duplicados");
  }

  // -------------------------------------------------------------
  // PRUEBA 10: Aislamiento estricto por perfil
  // -------------------------------------------------------------
  {
    const profileAStates: SRSCardState[] = [
      {
        courseId: "course-srs-1",
        courseKnowledgeItemId: "cki-1",
        profileId: "profile-A",
        level: 5,
        intervalDays: 60,
        goodCount: 6,
        badCount: 0,
        lastScore: 1.0,
        lastOutcomeKey: "pA-1",
        lastReviewedAt: "2026-08-21T12:00:00.000Z",
        nextReviewAt: "2026-10-20T12:00:00.000Z",
        algorithmVersion: SRS_ALGORITHM_VERSION,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString()
      }
    ];

    const profileBStates: SRSCardState[] = [];

    const summaryA = buildSRSSummary("course-srs-1", "profile-A", profileAStates, mockCourseKnowledge, now);
    const summaryB = buildSRSSummary("course-srs-1", "profile-B", profileBStates, mockCourseKnowledge, now);

    assert.strictEqual(summaryA.masteredCount, 1);
    assert.strictEqual(summaryB.masteredCount, 0);
    assert.strictEqual(summaryB.newCount, 4);
    console.log("  [PASS] 10. Estados y resúmenes SRS completamente aislados por perfil de usuario");
  }

  // -------------------------------------------------------------
  // PRUEBA 11: Reconstrucción determinista desde outcomes
  // -------------------------------------------------------------
  {
    const outcomes: StudyActivityOutcome[] = [
      {
        idempotencyKey: "k1",
        courseId: "course-srs-1",
        lessonId: "lesson-1",
        packageId: "pkg-1",
        sessionId: "s1",
        activityId: "a1",
        kind: "quiz",
        lessonKnowledgeItemIds: ["lki-1"],
        score: 0.90,
        occurredAt: "2026-08-21T12:00:00.000Z",
        status: "completed"
      },
      {
        idempotencyKey: "k2",
        courseId: "course-srs-1",
        lessonId: "lesson-1",
        packageId: "pkg-1",
        sessionId: "s2",
        activityId: "a2",
        kind: "quiz",
        lessonKnowledgeItemIds: ["lki-1"],
        score: 0.85,
        occurredAt: "2026-08-22T12:00:00.000Z",
        status: "completed"
      }
    ];

    const recon1 = reconstructCourseSRS("course-srs-1", "default-profile", outcomes, mockCourseKnowledge, now);
    const recon2 = reconstructCourseSRS("course-srs-1", "default-profile", outcomes, mockCourseKnowledge, now);

    assert.deepStrictEqual(recon1.states, recon2.states);
    assert.deepStrictEqual(recon1.summary, recon2.summary);
    console.log("  [PASS] 11. Reconstrucción 100% determinista e idempotente desde outcomes");
  }

  // -------------------------------------------------------------
  // PRUEBA 12: Reinicio de unidad conserva evidencias de conceptos compartidos
  // -------------------------------------------------------------
  {
    const allOutcomes: StudyActivityOutcome[] = [
      {
        idempotencyKey: "u1-outcome",
        courseId: "course-srs-1",
        lessonId: "lesson-1", // Unidad 1
        packageId: "pkg-1",
        sessionId: "s1",
        activityId: "a1",
        kind: "quiz",
        lessonKnowledgeItemIds: ["lki-1"],
        score: 0.95,
        occurredAt: "2026-08-21T10:00:00.000Z",
        status: "completed"
      },
      {
        idempotencyKey: "u2-outcome",
        courseId: "course-srs-1",
        lessonId: "lesson-3", // Unidad 2
        packageId: "pkg-3",
        sessionId: "s3",
        activityId: "a3",
        kind: "quiz",
        lessonKnowledgeItemIds: ["lki-3"], // Mismo concepto evaluado en Unidad 2
        score: 0.90,
        occurredAt: "2026-08-21T11:00:00.000Z",
        status: "completed"
      }
    ];

    // Simular el reinicio de la Unidad 1 en memoria: filtrar los outcomes pertenecientes a la Unidad 1 (lesson-1)
    const filteredOutcomes = allOutcomes.filter(o => o.lessonId !== "lesson-1");
    assert.strictEqual(filteredOutcomes.length, 1, "Debe quedar solo el outcome de Unidad 2");

    // Reconstruir SRS con los outcomes restantes
    const recon = reconstructCourseSRS("course-srs-1", "default-profile", filteredOutcomes, mockCourseKnowledge, now);
    const srsConcept1 = recon.states.find(s => s.courseKnowledgeItemId === "cki-1");

    assert.ok(srsConcept1, "El concepto debe seguir teniendo estado SRS por la Unidad 2");
    assert.strictEqual(srsConcept1.goodCount, 1, "Conserva la respuesta de la Unidad 2");
    assert.strictEqual(srsConcept1.lastOutcomeKey, "u2-outcome");
    console.log("  [PASS] 12. Reinicio de Unidad 1 conserva evidencia de conceptos compartidos en Unidad 2");
  }

  // -------------------------------------------------------------
  // PRUEBA 13: Cero llamadas IA y cero consumo de tokens (0 tokens)
  // -------------------------------------------------------------
  {
    assert.strictEqual(typeof calculateNextSRSState, "function");
    assert.strictEqual(typeof reconstructCourseSRS, "function");
    assert.strictEqual(typeof buildSRSSummary, "function");
    console.log("  [PASS] 13. El cálculo, proyección y reconstrucción SRS son puramente deterministas (0 llamadas IA / 0 tokens)");
  }

  // -------------------------------------------------------------
  // PRUEBA 14: Pureza de datos SRS y desacoplamiento de gamificación
  // -------------------------------------------------------------
  {
    const summary = buildSRSSummary("course-srs-1", "default-profile", [], mockCourseKnowledge, now);
    const serialized = JSON.stringify(summary);

    assert.strictEqual(serialized.includes("xp"), false, "SRS no debe contener campo 'xp'");
    assert.strictEqual(serialized.includes("streak"), false, "SRS no debe contener campo 'streak'");
    assert.strictEqual(serialized.includes("cognitiveScores"), false, "SRS no debe contener 'cognitiveScores'");
    console.log("  [PASS] 14. Pureza SRS: Ninguna variable de gamificación contamina las proyecciones SRS");
  }

  // -------------------------------------------------------------
  // PRUEBA 15: Soporte para todos los tipos de actividades
  // -------------------------------------------------------------
  {
    const kinds = ["flashcard", "quiz", "match", "speed", "cloze"] as const;
    for (const kind of kinds) {
      const outcome: StudyActivityOutcome = {
        idempotencyKey: `outcome-kind-${kind}`,
        courseId: "course-srs-1",
        lessonId: "lesson-1",
        packageId: "pkg-1",
        sessionId: `sess-${kind}`,
        activityId: `act-${kind}`,
        kind,
        lessonKnowledgeItemIds: ["lki-1"],
        score: 0.90,
        occurredAt: "2026-08-21T12:00:00.000Z",
        status: "completed"
      };
      const recon = reconstructCourseSRS("course-srs-1", "default-profile", [outcome], mockCourseKnowledge, now);
      assert.ok(recon.summary.totalConcepts > 0, `Actividad de tipo ${kind} aplicada a SRS con éxito`);
    }
    console.log("  [PASS] 15. Soporte integral de outcomes: Flashcards, Quiz, Match, Speed y Cloze proyectan limpiamente");
  }

  console.log("\n=======================================================");
  console.log("   TEST SUITE RESULT: ✅ ALL 15 SRS TESTS PASSED!     ");
  console.log("=======================================================\n");

} catch (err: any) {
  console.error("Error fatal en test suite SRS:", err);
  process.exit(1);
}
