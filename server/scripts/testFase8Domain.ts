import assert from "assert";
import { CourseKnowledge, StudyActivityOutcome } from "../../src/types";
import { buildLessonToCourseKnowledgeMap, projectPracticeToMastery } from "../study/masteryDomain";

function runFase8Tests() {
  console.log("=== INICIANDO PRUEBAS DETERMINISTAS DE DOMINIO (FASE 8 - ETAPA 1) ===");

  // 1. Fixture de CourseKnowledge
  const mockCourseKnowledge: CourseKnowledge = {
    courseId: "course-marketing-101",
    updatedAt: "2026-08-14T12:00:00Z",
    items: [
      {
        id: "ck-1",
        courseId: "course-marketing-101",
        type: "concept",
        title: "Investigación Competitiva",
        explanation: "Analizar los competidores del sector.",
        importance: "critical",
        scope: "general",
        evidence: [
          { lessonId: "les-1", lessonKnowledgeItemId: "lk-comp-research", sourceRefs: [] }
        ]
      },
      {
        id: "ck-2",
        courseId: "course-marketing-101",
        type: "concept",
        title: "Diferenciación de Marca",
        explanation: "Crear una propuesta única de valor.",
        importance: "high",
        scope: "general",
        evidence: [
          { lessonId: "les-1", lessonKnowledgeItemId: "lk-diff-brand", sourceRefs: [] }
        ]
      },
      {
        id: "ck-shared",
        courseId: "course-marketing-101",
        type: "concept",
        title: "Concepto Compartido",
        explanation: "Concepto que se alimenta de dos conocimientos de lección.",
        importance: "medium",
        scope: "general",
        evidence: [
          { lessonId: "les-1", lessonKnowledgeItemId: "lk-diff-brand", sourceRefs: [] },
          { lessonId: "les-1", lessonKnowledgeItemId: "lk-comp-research", sourceRefs: [] }
        ]
      },
      {
        id: "ck-no-practice",
        courseId: "course-marketing-101",
        type: "concept",
        title: "Concepto Sin Práctica",
        explanation: "Un concepto que no tiene outcomes de práctica asociados.",
        importance: "low",
        scope: "general",
        evidence: [
          { lessonId: "les-1", lessonKnowledgeItemId: "lk-unpracticed", sourceRefs: [] }
        ]
      }
    ]
  };

  // 2. Fixture de Outcomes
  const outcomes: StudyActivityOutcome[] = [
    {
      idempotencyKey: "key-1",
      courseId: "course-marketing-101",
      lessonId: "les-1",
      packageId: "pkg-1",
      sessionId: "sess-1",
      activityId: "act-1",
      kind: "quiz",
      lessonKnowledgeItemIds: ["lk-comp-research"],
      status: "completed",
      score: 0.9,
      occurredAt: "2026-08-14T12:05:00Z"
    },
    {
      idempotencyKey: "key-2",
      courseId: "course-marketing-101",
      lessonId: "les-1",
      packageId: "pkg-1",
      sessionId: "sess-1",
      activityId: "act-2",
      kind: "quiz",
      lessonKnowledgeItemIds: ["lk-diff-brand"],
      status: "completed",
      score: 0.8,
      occurredAt: "2026-08-14T12:10:00Z"
    },
    {
      idempotencyKey: "key-2", // Duplicado de idempotencia
      courseId: "course-marketing-101",
      lessonId: "les-1",
      packageId: "pkg-1",
      sessionId: "sess-1",
      activityId: "act-2-dup",
      kind: "quiz",
      lessonKnowledgeItemIds: ["lk-diff-brand"],
      status: "completed",
      score: 1.0,
      occurredAt: "2026-08-14T12:12:00Z"
    },
    {
      idempotencyKey: "key-3",
      courseId: "course-marketing-101",
      lessonId: "les-1",
      packageId: "pkg-1",
      sessionId: "sess-1",
      activityId: "act-3",
      kind: "speed",
      lessonKnowledgeItemIds: ["lk-non-existent"], // Referencia inexistente (huérfana)
      status: "completed",
      score: 0.5,
      occurredAt: "2026-08-14T12:15:00Z"
    },
    {
      idempotencyKey: "key-4",
      courseId: "course-marketing-101",
      lessonId: "les-1",
      packageId: "pkg-1",
      sessionId: "sess-1",
      activityId: "act-4",
      kind: "cloze",
      lessonKnowledgeItemIds: ["lk-comp-research"],
      status: "abandoned", // Abandonado (no debe promediar puntaje)
      score: 0.0,
      occurredAt: "2026-08-14T12:20:00Z"
    }
  ];

  // --- Prueba A: buildLessonToCourseKnowledgeMap ---
  const map = buildLessonToCourseKnowledgeMap(mockCourseKnowledge);
  assert.deepStrictEqual(map["les-1"]["lk-comp-research"], ["ck-1", "ck-shared"], "Mapeo lk-comp-research mapea a ck-1 y ck-shared.");
  assert.deepStrictEqual(map["les-1"]["lk-diff-brand"], ["ck-2", "ck-shared"], "Mapeo lk-diff-brand mapea a ck-2 y ck-shared.");
  assert.deepStrictEqual(map["les-1"]["lk-unpracticed"], ["ck-no-practice"], "Mapeo lk-unpracticed mapea a ck-no-practice.");

  // Comprobación de orden determinista de mapa anidado:
  const mockCourseKnowledgeReversed: CourseKnowledge = {
    courseId: "course-1",
    updatedAt: "2026-08-14T12:00:00Z",
    items: [
      {
        id: "ck-no-practice",
        courseId: "course-1",
        type: "concept",
        title: "K-unpracticed",
        explanation: "EU",
        importance: "low",
        scope: "general",
        evidence: [{ lessonId: "les-1", lessonKnowledgeItemId: "lk-unpracticed", sourceRefs: [] }]
      },
      {
        id: "ck-shared",
        courseId: "course-1",
        type: "concept",
        title: "K-shared",
        explanation: "ES",
        importance: "high",
        scope: "general",
        evidence: [
          { lessonId: "les-1", lessonKnowledgeItemId: "lk-diff-brand", sourceRefs: [] },
          { lessonId: "les-1", lessonKnowledgeItemId: "lk-comp-research", sourceRefs: [] }
        ]
      },
      {
        id: "ck-2",
        courseId: "course-1",
        type: "concept",
        title: "K-diff-brand",
        explanation: "E2",
        importance: "medium",
        scope: "general",
        evidence: [{ lessonId: "les-1", lessonKnowledgeItemId: "lk-diff-brand", sourceRefs: [] }]
      },
      {
        id: "ck-1",
        courseId: "course-1",
        type: "concept",
        title: "K-comp-research",
        explanation: "E1",
        importance: "critical",
        scope: "general",
        evidence: [{ lessonId: "les-1", lessonKnowledgeItemId: "lk-comp-research", sourceRefs: [] }]
      }
    ]
  };

  const mapReversed = buildLessonToCourseKnowledgeMap(mockCourseKnowledgeReversed);
  assert.strictEqual(JSON.stringify(map), JSON.stringify(mapReversed), "La serialización JSON de los mapas debe ser idéntica independientemente del orden de entrada.");

  // Verificar que las claves de primer nivel (lessonId) y segundo nivel (lessonKnowledgeItemId) están ordenadas lexicográficamente en la serialización
  const keysLevel1 = Object.keys(map);
  assert.deepStrictEqual(keysLevel1, [...keysLevel1].sort(), "Las claves lessonId están ordenadas lexicográficamente.");
  keysLevel1.forEach((lId) => {
    const keysLevel2 = Object.keys(map[lId]);
    assert.deepStrictEqual(keysLevel2, [...keysLevel2].sort(), `Las claves internas de ${lId} están ordenadas lexicográficamente.`);
  });

  console.log("[OK] Prueba A: buildLessonToCourseKnowledgeMap pasó con éxito.");

  // --- Prueba B: projectPracticeToMastery ---
  // Clonar para verificar no mutación
  const originalCourseKnowledgeStr = JSON.stringify(mockCourseKnowledge);
  const originalOutcomesStr = JSON.stringify(outcomes);

  const projection = projectPracticeToMastery(mockCourseKnowledge, outcomes);

  // Verificar no mutación
  assert.strictEqual(JSON.stringify(mockCourseKnowledge), originalCourseKnowledgeStr, "La función no mutó courseKnowledge.");
  assert.strictEqual(JSON.stringify(outcomes), originalOutcomesStr, "La función no mutó outcomes.");

  // Verificar duplicados de idempotencia
  assert.deepStrictEqual(projection.ignoredDuplicateOutcomeKeys, ["key-2"], "Se ignoró e identificó el duplicado key-2.");

  // Verificar huérfanos
  assert.deepStrictEqual(projection.orphanedLessonKnowledgeItemIds, ["lk-non-existent"], "Se identificó el conocimiento huérfano lk-non-existent.");

  // Verificar snapshots de maestría
  const snaps = projection.snapshots;
  assert.strictEqual(snaps.length, 4, "Debe haber exactamente 4 snapshots (uno para cada concepto del curso).");

  // snap ck-1: lk-comp-research (act-1 y act-4)
  // act-1: completed, 0.9, 12:05
  // act-4: abandoned, 0.0, 12:20
  // completedCount = 1, attemptCount = 2, scoreAverage = 0.9, lastPracticedAt = 12:20, isWeak = false (0.9 >= 0.7)
  const snap1 = snaps.find(s => s.courseKnowledgeItemId === "ck-1");
  assert.ok(snap1);
  assert.strictEqual(snap1.attemptCount, 2, "ck-1 tiene 2 intentos.");
  assert.strictEqual(snap1.completedCount, 1, "ck-1 tiene 1 completado.");
  assert.strictEqual(snap1.scoreAverage, 0.9, "ck-1 tiene un promedio de 0.9.");
  assert.strictEqual(snap1.lastPracticedAt, "2026-08-14T12:20:00Z", "ck-1 tiene la fecha del último intento.");
  assert.strictEqual(snap1.isWeak, false, "ck-1 no es débil.");

  // snap ck-2: lk-diff-brand (act-2)
  // act-2: completed, 0.8, 12:10 (el duplicado se ignoró)
  // completedCount = 1, attemptCount = 1, scoreAverage = 0.8, isWeak = false
  const snap2 = snaps.find(s => s.courseKnowledgeItemId === "ck-2");
  assert.ok(snap2);
  assert.strictEqual(snap2.attemptCount, 1, "ck-2 tiene 1 intento.");
  assert.strictEqual(snap2.completedCount, 1, "ck-2 tiene 1 completado.");
  assert.strictEqual(snap2.scoreAverage, 0.8, "ck-2 tiene un promedio de 0.8.");
  assert.strictEqual(snap2.isWeak, false, "ck-2 no es débil.");

  // snap ck-shared: se alimenta de lk-comp-research y lk-diff-brand
  // act-1 (lk-comp-research, completed, 0.9), act-2 (lk-diff-brand, completed, 0.8), act-4 (lk-comp-research, abandoned)
  // total attempts = 3, completedCount = 2, totalScore = 1.7, scoreAverage = 0.85, isWeak = false
  const snapShared = snaps.find(s => s.courseKnowledgeItemId === "ck-shared");
  assert.ok(snapShared);
  assert.strictEqual(snapShared.attemptCount, 3, "ck-shared tiene 3 intentos.");
  assert.strictEqual(snapShared.completedCount, 2, "ck-shared tiene 2 completados.");
  assert.strictEqual(snapShared.scoreAverage, 0.85, "ck-shared tiene un promedio de 0.85.");
  assert.strictEqual(snapShared.isWeak, false, "ck-shared no es débil.");

  // snap ck-no-practice: lk-unpracticed (sin outcomes)
  // completedCount = 0, attempts = 0, scoreAverage = 0, isWeak = true
  const snapNo = snaps.find(s => s.courseKnowledgeItemId === "ck-no-practice");
  assert.ok(snapNo);
  assert.strictEqual(snapNo.attemptCount, 0, "ck-no-practice tiene 0 intentos.");
  assert.strictEqual(snapNo.completedCount, 0, "ck-no-practice tiene 0 completados.");
  assert.strictEqual(snapNo.scoreAverage, 0, "ck-no-practice tiene promedio 0.");
  assert.strictEqual(snapNo.isWeak, true, "ck-no-practice es débil (sin práctica).");

  console.log("[OK] Prueba B: projectPracticeToMastery pasó con éxito.");

  // --- Prueba C: validación de courseId no coincidente ---
  const invalidOutcomes: StudyActivityOutcome[] = [
    {
      ...outcomes[0],
      courseId: "course-different-999"
    }
  ];
  let didThrowCourseId = false;
  try {
    projectPracticeToMastery(mockCourseKnowledge, invalidOutcomes);
  } catch (e: any) {
    didThrowCourseId = true;
    assert.ok(e.message.includes("Coincidencia de courseId inválida"), "Lanza excepción si el courseId no coincide.");
  }
  assert.ok(didThrowCourseId, "Prueba C de courseId no coincidente pasó con éxito.");
  console.log("[OK] Prueba C: Validación de coincidencia de courseId pasó con éxito.");

  // --- Prueba E: Validación de status inválido ---
  let didThrowStatus = false;
  try {
    projectPracticeToMastery(mockCourseKnowledge, [{
      ...outcomes[0],
      status: "invalid" as any
    }]);
  } catch (e: any) {
    didThrowStatus = true;
    assert.ok(e.message.includes("El campo 'status' de valor 'invalid' es inválido."), "Lanza excepción si el status es inválido.");
  }
  assert.ok(didThrowStatus, "Prueba E de status inválido pasó con éxito.");
  console.log("[OK] Prueba E: Validación de status inválido pasó con éxito.");

  // --- Prueba F: Validación de campos string obligatorios vacíos ---
  const stringFieldsToTest: (keyof StudyActivityOutcome)[] = [
    "idempotencyKey", 
    "courseId", 
    "lessonId", 
    "packageId", 
    "sessionId", 
    "activityId", 
    "occurredAt"
  ];
  stringFieldsToTest.forEach((field) => {
    let didThrowField = false;
    try {
      projectPracticeToMastery(mockCourseKnowledge, [{
        ...outcomes[0],
        [field]: ""
      }]);
    } catch (e: any) {
      didThrowField = true;
      assert.ok(e.message.includes(`El campo '${field}' debe ser un string no vacío.`), `Lanza excepción si '${field}' está vacío.`);
    }
    assert.ok(didThrowField, `Debería fallar al estar vacío el campo '${field}'.`);
  });
  console.log("[OK] Prueba F: Validación de campos string obligatorios vacíos pasó con éxito.");

  // --- Prueba G: Validación de kind inválido ---
  let didThrowKind = false;
  try {
    projectPracticeToMastery(mockCourseKnowledge, [{
      ...outcomes[0],
      kind: "invalid-kind" as any
    }]);
  } catch (e: any) {
    didThrowKind = true;
    assert.ok(e.message.includes("El campo 'kind' de valor 'invalid-kind' es inválido."), "Lanza excepción si el kind es inválido.");
  }
  assert.ok(didThrowKind, "Prueba G de kind inválido pasó con éxito.");
  console.log("[OK] Prueba G: Validación de kind inválido pasó con éxito.");

  // --- Prueba H: Validación de lessonKnowledgeItemIds ausente, vacía o con ID vacío ---
  let didThrowIdsEmpty = false;
  try {
    projectPracticeToMastery(mockCourseKnowledge, [{
      ...outcomes[0],
      lessonKnowledgeItemIds: []
    }]);
  } catch (e: any) {
    didThrowIdsEmpty = true;
    assert.ok(e.message.includes("El campo 'lessonKnowledgeItemIds' debe ser un arreglo no vacío."));
  }
  assert.ok(didThrowIdsEmpty, "Falla si lessonKnowledgeItemIds es un arreglo vacío.");

  let didThrowIdsNull = false;
  try {
    projectPracticeToMastery(mockCourseKnowledge, [{
      ...outcomes[0],
      lessonKnowledgeItemIds: null as any
    }]);
  } catch (e: any) {
    didThrowIdsNull = true;
    assert.ok(e.message.includes("El campo 'lessonKnowledgeItemIds' debe ser un arreglo no vacío."));
  }
  assert.ok(didThrowIdsNull, "Falla si lessonKnowledgeItemIds es nulo.");

  let didThrowIdsSubEmpty = false;
  try {
    projectPracticeToMastery(mockCourseKnowledge, [{
      ...outcomes[0],
      lessonKnowledgeItemIds: ["lk-comp-research", ""]
    }]);
  } catch (e: any) {
    didThrowIdsSubEmpty = true;
    assert.ok(e.message.includes("El arreglo 'lessonKnowledgeItemIds' contiene elementos vacíos o inválidos."));
  }
  assert.ok(didThrowIdsSubEmpty, "Falla si un elemento de lessonKnowledgeItemIds está vacío.");
  console.log("[OK] Prueba H: Validación de lessonKnowledgeItemIds pasó con éxito.");

  // --- Prueba I: Validación de scores inválidos (NaN, Infinity, -Infinity, string, null) ---
  const invalidScores = [NaN, Infinity, -Infinity, "0.5" as any, null as any];
  invalidScores.forEach((score) => {
    let didThrowScore = false;
    try {
      projectPracticeToMastery(mockCourseKnowledge, [{
        ...outcomes[0],
        score
      }]);
    } catch (e: any) {
      didThrowScore = true;
      assert.ok(e.message.includes("El campo 'score' con valor"), `Lanza excepción por score: ${score}`);
    }
    assert.ok(didThrowScore, `Debería fallar al procesar score: ${score}`);
  });
  console.log("[OK] Prueba I: Validación de scores inválidos pasó con éxito.");

  // --- Prueba J: Validación de scores válidos en 0 y 1 ---
  const validProjection0 = projectPracticeToMastery(mockCourseKnowledge, [{
    ...outcomes[0],
    score: 0
  }]);
  const snap0 = validProjection0.snapshots.find(s => s.courseKnowledgeItemId === "ck-1");
  assert.strictEqual(snap0?.scoreAverage, 0, "Score de 0 es procesado con promedio 0.");

  const validProjection1 = projectPracticeToMastery(mockCourseKnowledge, [{
    ...outcomes[0],
    score: 1
  }]);
  const snap1_test = validProjection1.snapshots.find(s => s.courseKnowledgeItemId === "ck-1");
  assert.strictEqual(snap1_test?.scoreAverage, 1, "Score de 1 es procesado con promedio 1.");
  console.log("[OK] Prueba J: Validación de scores válidos 0 y 1 pasó con éxito.");

  // --- Prueba D: orden de salida estable ---
  // Cambiar el orden de entrada de outcomes y verificar que el resultado de ignoredDuplicateOutcomeKeys, orphanedLessonKnowledgeItemIds y snapshots es exactamente igual.
  const reversedOutcomes = [...outcomes].reverse();
  const projection2 = projectPracticeToMastery(mockCourseKnowledge, reversedOutcomes);
  assert.deepStrictEqual(projection.ignoredDuplicateOutcomeKeys, projection2.ignoredDuplicateOutcomeKeys, "ignoredDuplicateOutcomeKeys tiene orden estable.");
  assert.deepStrictEqual(projection.orphanedLessonKnowledgeItemIds, projection2.orphanedLessonKnowledgeItemIds, "orphanedLessonKnowledgeItemIds tiene orden estable.");
  assert.deepStrictEqual(projection.snapshots, projection2.snapshots, "snapshots de maestría tiene orden estable.");
  console.log("[OK] Prueba D: Orden de salida estable y reproducible pasó con éxito.");

  // --- Prueba K: Atribución estricta por Lección y Concepto (Pareja única) ---
  const mockCourseKnowledgeK: CourseKnowledge = {
    courseId: "course-marketing-101",
    updatedAt: "2026-08-14T12:00:00Z",
    items: [
      {
        id: "ck-global-A",
        courseId: "course-marketing-101",
        type: "concept",
        title: "Global A",
        explanation: "GA",
        importance: "high",
        scope: "general",
        evidence: [{ lessonId: "les-A", lessonKnowledgeItemId: "ki-shared-id", sourceRefs: [] }]
      },
      {
        id: "ck-global-B",
        courseId: "course-marketing-101",
        type: "concept",
        title: "Global B",
        explanation: "GB",
        importance: "high",
        scope: "general",
        evidence: [{ lessonId: "les-B", lessonKnowledgeItemId: "ki-shared-id", sourceRefs: [] }]
      }
    ]
  };

  const outcomeK1: StudyActivityOutcome = {
    idempotencyKey: "key-k1",
    courseId: "course-marketing-101",
    lessonId: "les-A",
    packageId: "pkg-A",
    sessionId: "sess-A",
    activityId: "act-A",
    kind: "quiz",
    lessonKnowledgeItemIds: ["ki-shared-id"],
    status: "completed",
    score: 0.9,
    occurredAt: "2026-08-14T13:00:00Z"
  };

  const projectionK1 = projectPracticeToMastery(mockCourseKnowledgeK, [outcomeK1]);
  const snapGlobalA = projectionK1.snapshots.find(s => s.courseKnowledgeItemId === "ck-global-A");
  const snapGlobalB = projectionK1.snapshots.find(s => s.courseKnowledgeItemId === "ck-global-B");

  assert.strictEqual(snapGlobalA?.attemptCount, 1, "Global A (en les-A) debe incrementarse a 1.");
  assert.strictEqual(snapGlobalB?.attemptCount, 0, "Global B (en les-B) no debe incrementarse ante outcome de les-A.");

  // Comprobar pareja huérfana ausente
  const outcomeKOrphan: StudyActivityOutcome = {
    idempotencyKey: "key-k-orphan",
    courseId: "course-marketing-101",
    lessonId: "les-C", // les-C no tiene este concepto mapeado
    packageId: "pkg-C",
    sessionId: "sess-C",
    activityId: "act-C",
    kind: "quiz",
    lessonKnowledgeItemIds: ["ki-shared-id"],
    status: "completed",
    score: 0.8,
    occurredAt: "2026-08-14T13:05:00Z"
  };

  const projectionKOrphan = projectPracticeToMastery(mockCourseKnowledgeK, [outcomeKOrphan]);
  assert.deepStrictEqual(projectionKOrphan.orphanedLessonKnowledgeItemIds, ["ki-shared-id"], "Pareja ausente (les-C, ki-shared-id) se devuelve como huérfano.");
  const snapGlobalA_orphan = projectionKOrphan.snapshots.find(s => s.courseKnowledgeItemId === "ck-global-A");
  const snapGlobalB_orphan = projectionKOrphan.snapshots.find(s => s.courseKnowledgeItemId === "ck-global-B");
  assert.strictEqual(snapGlobalA_orphan?.attemptCount, 0, "Ningún snapshot debe incrementarse para pareja huérfana.");
  assert.strictEqual(snapGlobalB_orphan?.attemptCount, 0, "Ningún snapshot debe incrementarse para pareja huérfana.");

  console.log("[OK] Prueba K: Atribución estricta por Pareja Lección/Concepto pasó con éxito.");

  console.log("\n=== TODAS LAS PRUEBAS DE DOMINIO DE LA FASE 8 PASARON CON ÉXITO ===");
}

runFase8Tests();
