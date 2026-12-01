import assert from "assert";
import { 
  Course, 
  CourseUnit, 
  Lesson, 
  CourseKnowledge, 
  KnowledgeRelation, 
  CoursePracticeAggregate, 
  StudyPackage, 
  StudySession, 
  KnowledgeMasterySnapshot 
} from "../../src/types";
import { 
  buildTutorStudyContext, 
  parseTutorStudyContextRequest, 
  validateTutorCitations, 
  isPackageFingerprintValid 
} from "../study/tutorContext";

function runTutorContextTests() {
  console.log("=== INICIANDO PRUEBAS DETERMINISTAS DE CONTEXTO DEL TUTOR (FASE 8 - ETAPA 4) ===");

  // 1. Fixtures de Dominio
  const mockCourse: Course = {
    id: "course-1",
    title: "Marketing Digital",
    description: "Curso de marketing",
    createdAt: "2026-08-14T12:00:00Z"
  };

  const mockUnit: CourseUnit = {
    id: "unit-1",
    courseId: "course-1",
    title: "Unidad 1",
    order: 1
  };

  const mockLesson: Lesson = {
    id: "les-1",
    unitId: "unit-1",
    title: "Lección 1",
    order: 1,
    summary: "Intro L1",
    knowledgeItems: [
      { id: "ki-1", type: "concept", title: "K1", explanation: "E1", importance: "critical", scope: "general", sourceRefs: [] },
      { id: "ki-2", type: "concept", title: "K2", explanation: "E2", importance: "high", scope: "general", sourceRefs: [] }
    ]
  };

  const mockCourseKnowledge: CourseKnowledge = {
    courseId: "course-1",
    updatedAt: "2026-08-14T12:00:00Z",
    items: [
      {
        id: "ck-1",
        courseId: "course-1",
        type: "concept",
        title: "K1",
        explanation: "E1",
        importance: "critical",
        scope: "general",
        evidence: [{ lessonId: "les-1", lessonKnowledgeItemId: "ki-1", sourceRefs: [] }]
      },
      {
        id: "ck-2",
        courseId: "course-1",
        type: "concept",
        title: "K2",
        explanation: "E2",
        importance: "high",
        scope: "general",
        evidence: [{ lessonId: "les-1", lessonKnowledgeItemId: "ki-2", sourceRefs: [] }]
      },
      {
        id: "ck-unrelated", // concepto de otra lección
        courseId: "course-1",
        type: "concept",
        title: "KU",
        explanation: "EU",
        importance: "medium",
        scope: "general",
        evidence: [{ lessonId: "les-2", lessonKnowledgeItemId: "ki-unrelated", sourceRefs: [] }]
      }
    ]
  };

  const mockRelations: KnowledgeRelation[] = [
    { id: "rel-1", courseId: "course-1", sourceItemId: "ck-1", targetItemId: "ck-2", relationType: "prerequisite", description: "R1" },
    { id: "rel-2", courseId: "course-1", sourceItemId: "ck-unrelated", targetItemId: "ck-1", relationType: "prerequisite", description: "R2" },
    { id: "rel-foreign", courseId: "course-foreign", sourceItemId: "ck-1", targetItemId: "ck-2", relationType: "prerequisite", description: "Foreign Rel" }
  ];

  const mockPractice: CoursePracticeAggregate = {
    courseId: "course-1",
    metrics: {
      totalKnowledgeItemCount: 3,
      practicedKnowledgeItemCount: 1,
      attemptCount: 1,
      completedCount: 1,
      evaluatedActivitiesCount: 1,
      outcomesCount: 1,
      scoreAverage: 0.9,
      progressRatio: 0.3333,
      weakCourseKnowledgeItemIds: ["ck-2"]
    },
    units: [],
    lessons: [],
    orphanedLessonKnowledgeItemIds: [],
    ignoredDuplicateOutcomeKeys: []
  };

  const mockSnapshots: KnowledgeMasterySnapshot[] = [
    { courseKnowledgeItemId: "ck-1", attemptCount: 1, completedCount: 1, scoreAverage: 0.9, isWeak: false, lastPracticedAt: "2026-08-14T13:00:00Z" },
    { courseKnowledgeItemId: "ck-2", attemptCount: 0, completedCount: 0, scoreAverage: 0, isWeak: true }
  ];

  const mockPackage: StudyPackage = {
    id: "pkg-1",
    courseId: "course-1",
    lessonId: "les-1",
    generatorVersion: "v1",
    provider: "openrouter",
    model: "gemini",
    sourceKnowledgeFingerprint: "correct-fingerprint",
    status: "ready",
    guideEntries: [],
    activities: [
      { id: "act-b", kind: "quiz", tool: "quiz", knowledgeItemIds: ["ki-2"], difficulty: "medium", question: "Q2", options: [], correctIndex: 0, explanation: "E2", topic: "T2" },
      { id: "act-a", kind: "flashcard", tool: "flashcards", knowledgeItemIds: ["ki-1"], difficulty: "medium", front: "F1", back: "B1" }
    ],
    coverage: {
      totalKnowledgeItemIds: ["ki-1", "ki-2"],
      guideCoveredKnowledgeItemIds: ["ki-2", "ki-1"],
      practiceCoveredKnowledgeItemIds: ["ki-1", "ki-2"],
      practiceUncoveredKnowledgeItemIds: [],
      importantUncoveredKnowledgeItemIds: [],
      byKnowledgeItem: {},
      byTool: { flashcards: [], quiz: [], arcadeMatch: [], arcadeSpeed: [], arcadeCloze: [] }
    },
    generatedAt: "2026-08-14T13:00:00Z",
    updatedAt: "2026-08-14T13:00:00Z"
  };

  const mockSession: StudySession = {
    id: "sess-1",
    packageId: "pkg-1",
    sequence: 1,
    activityIds: ["act-b", "act-a"],
    selectedKnowledgeItemIds: ["ki-1", "ki-2"],
    uncoveredKnowledgeItemIds: [],
    createdAt: "2026-08-14T13:05:00Z"
  };

  // --- Clonar para verificar no mutación ---
  const origCourse = JSON.stringify(mockCourse);
  const origUnit = JSON.stringify(mockUnit);
  const origLesson = JSON.stringify(mockLesson);
  const origKnowledge = JSON.stringify(mockCourseKnowledge);
  const origRelations = JSON.stringify(mockRelations);
  const origPractice = JSON.stringify(mockPractice);
  const origSnapshots = JSON.stringify(mockSnapshots);
  const origPackage = JSON.stringify(mockPackage);
  const origSession = JSON.stringify(mockSession);

  // --- Caso 1: Construcción Válida ---
  const context = buildTutorStudyContext({
    course: mockCourse,
    unit: mockUnit,
    lesson: mockLesson,
    courseKnowledge: mockCourseKnowledge,
    relations: mockRelations,
    practice: mockPractice,
    snapshots: mockSnapshots,
    studyPackage: mockPackage,
    session: mockSession
  });

  // Verificar no mutación
  assert.strictEqual(JSON.stringify(mockCourse), origCourse);
  assert.strictEqual(JSON.stringify(mockUnit), origUnit);
  assert.strictEqual(JSON.stringify(mockLesson), origLesson);
  assert.strictEqual(JSON.stringify(mockCourseKnowledge), origKnowledge);
  assert.strictEqual(JSON.stringify(mockRelations), origRelations);
  assert.strictEqual(JSON.stringify(mockPractice), origPractice);
  assert.strictEqual(JSON.stringify(mockSnapshots), origSnapshots);
  assert.strictEqual(JSON.stringify(mockPackage), origPackage);
  assert.strictEqual(JSON.stringify(mockSession), origSession);
  console.log("[OK] Inmutabilidad de las entradas verificada.");

  // Verificar filtrado de conceptos de lección (debe excluir ck-unrelated)
  assert.strictEqual(context.knowledgeItems.length, 2, "Debe incluir únicamente ck-1 y ck-2.");
  assert.strictEqual(context.knowledgeItems[0].id, "ck-1");
  assert.strictEqual(context.knowledgeItems[1].id, "ck-2");
  assert.strictEqual(context.knowledgeItems[0].mastery.attemptCount, 1);
  assert.strictEqual(context.knowledgeItems[1].mastery.attemptCount, 0);
  console.log("[OK] Conceptos de lección filtrados y combinados con mastery snapshots.");

  // Verificar ordenación lexicográfica de evidencias y IDs del paquete
  assert.deepStrictEqual(context.currentPackage?.guideKnowledgeItemIds, ["ki-1", "ki-2"]);
  assert.strictEqual(context.currentPackage?.activities[0].id, "act-a");
  assert.strictEqual(context.currentPackage?.activities[1].id, "act-b");
  console.log("[OK] Ordenación lexicográfica determinista de guías y actividades.");

  // Verificar relaciones filtradas por courseId (debe excluir rel-foreign)
  assert.strictEqual(context.relations.length, 2, "Debe excluir la relación de otro curso.");
  assert.strictEqual(context.relations[0].id, "rel-1");
  assert.strictEqual(context.relations[1].id, "rel-2");
  console.log("[OK] Relaciones aisladas por courseId.");

  // --- Caso 2: Ordenación lexicográfica de relaciones con origen/destino común ---
  const mockRelationsUnsorted: KnowledgeRelation[] = [
    { id: "rel-c", courseId: "course-1", sourceItemId: "ck-1", targetItemId: "ck-2", relationType: "prerequisite", description: "Z" },
    { id: "rel-b", courseId: "course-1", sourceItemId: "ck-1", targetItemId: "ck-2", relationType: "prerequisite", description: "A" }
  ];
  const sortedContextRel = buildTutorStudyContext({
    course: mockCourse,
    unit: mockUnit,
    lesson: mockLesson,
    courseKnowledge: mockCourseKnowledge,
    relations: mockRelationsUnsorted,
    practice: mockPractice,
    snapshots: mockSnapshots
  }).relations;
  assert.strictEqual(sortedContextRel[0].id, "rel-b", "Debe ordenar por description si id y relaciones son iguales.");
  assert.strictEqual(sortedContextRel[1].id, "rel-c");
  console.log("[OK] Relaciones ordenadas sin ambigüedad.");

  // Los ejemplos/casos ayudan al Tutor, pero no tienen snapshot SRS.
  const supportCourseKnowledge: CourseKnowledge = {
    ...mockCourseKnowledge,
    items: [
      ...mockCourseKnowledge.items,
      {
        id: "ck-example",
        courseId: "course-1",
        type: "case_study",
        title: "Caso de apoyo",
        explanation: "Ejemplo que ayuda a comprender K1.",
        importance: "medium",
        scope: "case_specific",
        evidence: [{ lessonId: "les-1", lessonKnowledgeItemId: "ki-example", sourceRefs: [] }]
      }
    ]
  };
  const supportContext = buildTutorStudyContext({
    course: mockCourse,
    unit: mockUnit,
    lesson: {
      ...mockLesson,
      knowledgeItems: [
        ...mockLesson.knowledgeItems,
        { id: "ki-example", type: "case_study", title: "Caso de apoyo", explanation: "Ejemplo", importance: "medium", scope: "case_specific", sourceRefs: [] }
      ]
    },
    courseKnowledge: supportCourseKnowledge,
    relations: mockRelations,
    practice: mockPractice,
    snapshots: mockSnapshots
  });
  assert.strictEqual(supportContext.knowledgeItems.length, 2, "El caso no debe entrar como objetivo SRS del Tutor.");
  assert.strictEqual(supportContext.supportingItems[0].id, "ck-example", "El caso debe conservarse como apoyo del Tutor.");
  console.log("[OK] Ejemplos sin SRS se conservan como apoyo del Tutor sin exigir snapshot.");

  // --- Caso 3: Rechazo de snapshot faltante ---
  let thMissingSnapshot = false;
  try {
    buildTutorStudyContext({
      course: mockCourse,
      unit: mockUnit,
      lesson: mockLesson,
      courseKnowledge: mockCourseKnowledge,
      relations: mockRelations,
      practice: mockPractice,
      snapshots: [{ courseKnowledgeItemId: "ck-1", attemptCount: 1, completedCount: 1, scoreAverage: 0.9, isWeak: false }] // falta el snapshot de ck-2
    });
  } catch (err: any) {
    thMissingSnapshot = true;
    assert.ok(err.message.includes("Falta el snapshot de maestría obligatorio"));
  }
  assert.ok(thMissingSnapshot, "Debe lanzar error si falta el snapshot del concepto.");
  console.log("[OK] Excepción por snapshot faltante verificada.");

  // --- Caso 4: Rechazo de paquete de otro curso ---
  let thPkgForeignCourse = false;
  try {
    buildTutorStudyContext({
      course: mockCourse,
      unit: mockUnit,
      lesson: mockLesson,
      courseKnowledge: mockCourseKnowledge,
      relations: mockRelations,
      practice: mockPractice,
      snapshots: mockSnapshots,
      studyPackage: { ...mockPackage, courseId: "course-foreign" }
    });
  } catch (err: any) {
    thPkgForeignCourse = true;
    assert.ok(err.message.includes("pertenece a otro curso"));
  }
  assert.ok(thPkgForeignCourse, "Debe lanzar error si el paquete pertenece a otro curso.");
  console.log("[OK] Excepción por paquete con curso extranjero verificada.");

  // --- Caso 5: Validación de fingerprint de paquete ---
  assert.ok(isPackageFingerprintValid(mockPackage, "correct-fingerprint"), "Fingerprint idéntico es válido.");
  assert.ok(!isPackageFingerprintValid(mockPackage, "outdated-fingerprint"), "Fingerprint diferente es inválido (stale).");
  console.log("[OK] Validación de fingerprint de paquete verificada.");

  // --- Caso 6: Parser de Peticiones de Contexto ---
  // Rechazo de null/valores no válidos
  assert.throws(() => parseTutorStudyContextRequest(null), /objeto no nulo/);
  assert.throws(() => parseTutorStudyContextRequest("course-1"), /objeto no nulo/);
  assert.throws(() => parseTutorStudyContextRequest({ courseId: "", lessonId: "les-1" }), /courseId/);
  assert.throws(() => parseTutorStudyContextRequest({ courseId: "course-1", lessonId: "   " }), /lessonId/);
  // Rechazo de sesión malformada
  assert.throws(() => parseTutorStudyContextRequest({ 
    courseId: "course-1", 
    lessonId: "les-1", 
    session: { id: "sess-1", packageId: "pkg-1", sequence: "invalid-seq" } 
  }), /sequence/);
  assert.throws(() => parseTutorStudyContextRequest({ 
    courseId: "course-1", 
    lessonId: "les-1", 
    session: { id: "sess-1", packageId: "pkg-1", sequence: 1, createdAt: "2026", activityIds: [123] } 
  }), /activityIds/);

  // Aceptación de petición válida
  const parsedReq = parseTutorStudyContextRequest({
    courseId: "course-1",
    lessonId: "les-1",
    packageId: "pkg-1",
    session: mockSession
  });
  assert.strictEqual(parsedReq.courseId, "course-1");
  assert.strictEqual(parsedReq.lessonId, "les-1");
  assert.strictEqual(parsedReq.packageId, "pkg-1");
  assert.strictEqual(parsedReq.session?.id, "sess-1");
  console.log("[OK] Parser de TutorStudyContextRequest validado exitosamente.");

  // --- Caso 7: Validador de Citas de IA ---
  const validIds = ["ck-1", "ck-2"];
  // Acepta citations vacías/nulas
  assert.deepStrictEqual(validateTutorCitations(undefined, validIds), []);
  assert.deepStrictEqual(validateTutorCitations(null, validIds), []);
  
  // Acepta cita con ID permitido
  const inputIdsArray = ["ck-1"];
  const validCit = [{ quote: "La publicidad es...", section: "Intro", courseKnowledgeItemIds: inputIdsArray }];
  const valOut = validateTutorCitations(validCit, validIds);
  assert.strictEqual(valOut[0].quote, "La publicidad es...");
  assert.deepStrictEqual(valOut[0].courseKnowledgeItemIds, ["ck-1"]);
  // Verificar que no se comparta la misma referencia física del array
  assert.notStrictEqual(valOut[0].courseKnowledgeItemIds, inputIdsArray, "El array de retorno no debe compartir la referencia física.");

  // Rechaza citas con ID desconocido o inválido
  assert.throws(() => validateTutorCitations("invalid-citations", validIds), /Citations debe ser un array/);
  assert.throws(() => validateTutorCitations([{ quote: "", section: "Intro" }], validIds), /quote/);
  assert.throws(() => validateTutorCitations([{ quote: "A", section: "Intro", courseKnowledgeItemIds: ["ck-unknown"] }], validIds), /no existe/);
  assert.throws(() => validateTutorCitations([{ quote: "A", section: "Intro", courseKnowledgeItemIds: [123] }], validIds), /CourseKnowledgeItem/);
  
  // Rechaza explícitamente courseKnowledgeItemIds: null
  assert.throws(() => validateTutorCitations([{ quote: "A", section: "Intro", courseKnowledgeItemIds: null }], validIds), /debe ser un array/);
  // Rechaza explícitamente courseKnowledgeItemIds con número u objeto
  assert.throws(() => validateTutorCitations([{ quote: "A", section: "Intro", courseKnowledgeItemIds: 42 }], validIds), /debe ser un array/);
  assert.throws(() => validateTutorCitations([{ quote: "A", section: "Intro", courseKnowledgeItemIds: {} }], validIds), /debe ser un array/);
  console.log("[OK] Validador de citas estructuradas y null-safety validado exitosamente.");

  // --- Caso 8: Detección de presencia de propiedad ---
  const bodyEmpty = {};
  const bodyNull = { studyContextRequest: null };
  const hasEmpty = Object.prototype.hasOwnProperty.call(bodyEmpty, "studyContextRequest");
  const hasNull = Object.prototype.hasOwnProperty.call(bodyNull, "studyContextRequest");
  assert.strictEqual(hasEmpty, false, "hasOwnProperty debe ser false para propiedad ausente.");
  assert.strictEqual(hasNull, true, "hasOwnProperty debe ser true para propiedad presente con null.");
  console.log("[OK] Detección de presencia distinguiendo propiedad ausente de null.");

  console.log("\n=== TODAS LAS PRUEBAS DE CONTEXTO DEL TUTOR PASARON CON ÉXITO ===");
}

runTutorContextTests();
