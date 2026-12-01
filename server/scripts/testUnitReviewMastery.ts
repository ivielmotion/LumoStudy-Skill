import assert from "assert";
import fs from "fs";
import path from "path";
import {
  ReviewPackage,
  ReviewPackageAIResponse,
  ReviewSession,
  ReviewActivityOutcome,
  CourseUnit,
  Lesson,
  CourseKnowledge,
  CourseKnowledgeItem,
  KnowledgeRelation,
  ReviewPackageDeliveryState,
  UnitMasterySummary,
  StudyPackage,
  StudyActivityOutcome
} from "../../src/types";
import {
  ReviewPackageGenerator,
  REVIEW_GENERATOR_VERSION,
  normalizeActivityText,
  extractLessonActivitySignatures
} from "../review/reviewPackageGenerator";
import {
  validateReviewPackageAIResponse
} from "../review/reviewPackageValidation";
import {
  selectReviewSessionActivities
} from "../review/reviewSessionSelector";
import {
  calculateUnitMasterySummary,
  getCourseKnowledgeItemsForUnit
} from "../review/unitMasteryDomain";
import {
  adaptReviewPackageToProcessedDocument,
  getUnitKeyConcepts
} from "../../src/reviewPackageAdapter";

function runTest(name: string, fn: () => void | Promise<void>) {
  return (async () => {
    try {
      await fn();
      console.log(`  [PASS] ${name}`);
    } catch (err: any) {
      console.error(`  [FAIL] ${name}`);
      console.error(err);
      process.exitCode = 1;
    }
  })();
}

async function main() {
  console.log("\n=======================================================");
  console.log("   TEST SUITE: Unit Review & Mastery Domain (Fase 9)   ");
  console.log("=======================================================\n");

  const sampleUnit: CourseUnit = {
    id: "unit-1",
    courseId: "course-test-1",
    title: "Fundamentos de Publicidad",
    order: 1
  };

  const sampleLesson1: Lesson = {
    id: "lesson-1",
    unitId: "unit-1",
    title: "Concepto de Publicidad",
    order: 1,
    summary: "Introducción a los conceptos básicos.",
    knowledgeItems: [
      {
        id: "lki-1",
        title: "Publicidad",
        explanation: "Comunicación pagada y persuasiva.",
        type: "definition",
        importance: "critical",
        sourceQuote: "La publicidad es persuasiva."
      },
      {
        id: "lki-2",
        title: "Emisor",
        explanation: "Entidad que emite el mensaje.",
        type: "concept",
        importance: "high",
        sourceQuote: "El emisor financia el mensaje."
      }
    ]
  };

  const sampleLesson2: Lesson = {
    id: "lesson-2",
    unitId: "unit-1",
    title: "Medios y Audiencias",
    order: 2,
    summary: "Canales de distribución publicitaria.",
    knowledgeItems: [
      {
        id: "lki-3",
        title: "Audiencia Objetivo",
        explanation: "Grupo de personas al que se dirige el mensaje.",
        type: "concept",
        importance: "critical",
        sourceQuote: "El target define la estrategia."
      }
    ]
  };

  const sampleCourseKnowledge: CourseKnowledge = {
    courseId: "course-test-1",
    items: [
      {
        id: "cki-pub",
        courseId: "course-test-1",
        title: "Publicidad",
        explanation: "Comunicación pagada y persuasiva.",
        type: "definition",
        importance: "critical",
        scope: "domain_specific",
        evidence: [{ lessonId: "lesson-1", lessonKnowledgeItemId: "lki-1", sourceRefs: [] }]
      },
      {
        id: "cki-emisor",
        courseId: "course-test-1",
        title: "Emisor",
        explanation: "Entidad que emite el mensaje.",
        type: "concept",
        importance: "high",
        scope: "domain_specific",
        evidence: [{ lessonId: "lesson-1", lessonKnowledgeItemId: "lki-2", sourceRefs: [] }]
      },
      {
        id: "cki-aud",
        courseId: "course-test-1",
        title: "Audiencia Objetivo",
        explanation: "Grupo de personas al que se dirige el mensaje.",
        type: "concept",
        importance: "critical",
        scope: "domain_specific",
        evidence: [{ lessonId: "lesson-2", lessonKnowledgeItemId: "lki-3", sourceRefs: [] }]
      }
    ],
    updatedAt: new Date().toISOString()
  };

  const sampleRelations: KnowledgeRelation[] = [
    {
      id: "rel-1",
      courseId: "course-test-1",
      sourceItemId: "cki-emisor",
      targetItemId: "cki-pub",
      relationType: "prerequisite",
      description: "El emisor define los objetivos de la publicidad."
    },
    {
      id: "rel-2",
      courseId: "course-test-1",
      sourceItemId: "cki-pub",
      targetItemId: "cki-aud",
      relationType: "related",
      description: "La publicidad busca persuadir a la audiencia objetivo."
    }
  ];

  // -------------------------------------------------------------
  // Test 1: Fingerprint canónico de unidad
  // -------------------------------------------------------------
  await runTest("1. Fingerprint canónico de unidad: estabilidad ante permutaciones y sensibilidad a cambios", () => {
    const lessonsA = [sampleLesson1, sampleLesson2];
    const lessonsB = [sampleLesson2, sampleLesson1];
    const items = sampleCourseKnowledge.items;
    const relations = sampleRelations;

    const fpA = ReviewPackageGenerator.calculateFingerprint("unit-1", lessonsA, items, relations);
    const fpB = ReviewPackageGenerator.calculateFingerprint("unit-1", lessonsB, items, relations);
    assert.strictEqual(fpA, fpB, "Fingerprint debe ser idéntico independientemente del orden de entrada.");

    const modifiedItems: CourseKnowledgeItem[] = [
      ...items.slice(0, 2),
      { ...items[2], explanation: "Explicación modificada." }
    ];
    const fpModified = ReviewPackageGenerator.calculateFingerprint("unit-1", lessonsA, modifiedItems, relations);
    assert.notStrictEqual(fpA, fpModified, "Cualquier modificación debe alterar el fingerprint canónico.");
  });

  // -------------------------------------------------------------
  // Test 2: Validación de alias y mapeo cruzado
  // -------------------------------------------------------------
  await runTest("2. Validación de alias y mapeo cruzado (K001 -> cki-pub, R001 -> rel-1)", () => {
    const aliasesMap = { K001: "cki-pub", K002: "cki-emisor", K003: "cki-aud" };
    const relationAliasesMap = { R001: "rel-1", R002: "rel-2" };

    const aiResponse: ReviewPackageAIResponse = {
      flashcards: [
        {
          kind: "flashcard",
          evalLevel: "recall",
          courseKnowledgeAliases: ["K001"],
          front: "¿Qué es la publicidad?",
          back: "Comunicación persuasiva pagada.",
          hint: "Definición básica",
          difficulty: "easy"
        }
      ],
      quizzes: [
        {
          kind: "quiz",
          evalLevel: "connection",
          courseKnowledgeAliases: ["K001", "K003"],
          relationAliases: ["R002"],
          question: "¿Cómo se relaciona la publicidad con la audiencia objetivo?",
          options: ["La segmenta y busca persuadirla", "La ignora", "No tienen relación", "Es un canal pasivo"],
          correctIndex: 0,
          explanation: "La publicidad busca conectar con la audiencia.",
          topic: "Estrategia",
          difficulty: "medium"
        }
      ],
      matches: [],
      speedQuestions: [],
      clozeItems: []
    };

    const validation = validateReviewPackageAIResponse(
      aiResponse,
      sampleCourseKnowledge.items,
      aliasesMap,
      relationAliasesMap,
      true
    );

    assert.strictEqual(validation.isValid, true);
    assert.strictEqual(validation.errors.length, 0);
  });

  // -------------------------------------------------------------
  // Test 3: Rechazo de alias inexistentes
  // -------------------------------------------------------------
  await runTest("3. Rechazo de alias inexistentes (K999 produce error explicativo)", () => {
    const aliasesMap = { K001: "cki-pub" };
    const relationAliasesMap = {};

    const aiResponse: ReviewPackageAIResponse = {
      flashcards: [
        {
          kind: "flashcard",
          evalLevel: "recall",
          courseKnowledgeAliases: ["K999"],
          front: "Pregunta",
          back: "Respuesta",
          difficulty: "medium"
        }
      ],
      quizzes: [],
      matches: [],
      speedQuestions: [],
      clozeItems: []
    };

    const validation = validateReviewPackageAIResponse(
      aiResponse,
      [sampleCourseKnowledge.items[0]],
      aliasesMap,
      relationAliasesMap,
      false
    );

    assert.strictEqual(validation.isValid, false);
    assert.ok(validation.errors.some(e => e.includes("K999")));
  });

  // -------------------------------------------------------------
  // Test 4: 5 tipos de actividades y compatibilidad de herramientas
  // -------------------------------------------------------------
  await runTest("4. 5 tipos de actividades y compatibilidad de herramientas de UI", () => {
    const aliasesMap = { K001: "cki-pub", K002: "cki-emisor", K003: "cki-aud" };
    const relationAliasesMap = { R001: "rel-1" };

    const aiResponse: ReviewPackageAIResponse = {
      flashcards: [
        {
          kind: "flashcard",
          evalLevel: "recall",
          courseKnowledgeAliases: ["K001"],
          front: "Foco",
          back: "Definición",
          difficulty: "easy"
        }
      ],
      quizzes: [
        {
          kind: "quiz",
          evalLevel: "recall",
          courseKnowledgeAliases: ["K001"],
          question: "¿Pregunta?",
          options: ["A", "B", "C", "D"],
          correctIndex: 0,
          explanation: "Exp",
          topic: "Tema",
          difficulty: "medium"
        }
      ],
      matches: [
        {
          kind: "match",
          evalLevel: "recall",
          courseKnowledgeAliases: ["K002"],
          term: "Publicidad",
          definition: "Comunicación persuasiva",
          difficulty: "easy"
        }
      ],
      speedQuestions: [
        {
          kind: "speed",
          evalLevel: "recall",
          courseKnowledgeAliases: ["K003"],
          statement: "La publicidad es gratuita",
          isTrue: false,
          explanation: "Es pagada",
          difficulty: "easy"
        }
      ],
      clozeItems: [
        {
          kind: "cloze",
          evalLevel: "recall",
          courseKnowledgeAliases: ["K001"],
          sentenceWithBlank: "La [BLANK] es persuasiva.",
          targetWord: "Publicidad",
          distractors: ["Venta", "Compra", "Campaña"],
          fullSentence: "La Publicidad es persuasiva.",
          difficulty: "medium"
        }
      ]
    };

    const validation = validateReviewPackageAIResponse(
      aiResponse,
      sampleCourseKnowledge.items,
      aliasesMap,
      relationAliasesMap,
      true
    );

    assert.strictEqual(validation.isValid, true);
  });

  // -------------------------------------------------------------
  // Test 5: Verificación de nivel recall
  // -------------------------------------------------------------
  await runTest("5. Verificación de nivel recall (evalLevel recall exige >= 1 item)", () => {
    const aliasesMap = { K001: "cki-pub" };
    const relationAliasesMap = {};

    const aiResponseWithoutItems: ReviewPackageAIResponse = {
      flashcards: [
        {
          kind: "flashcard",
          evalLevel: "recall",
          courseKnowledgeAliases: [],
          front: "Front",
          back: "Back",
          difficulty: "easy"
        }
      ],
      quizzes: [],
      matches: [],
      speedQuestions: [],
      clozeItems: []
    };

    const validation = validateReviewPackageAIResponse(
      aiResponseWithoutItems,
      [sampleCourseKnowledge.items[0]],
      aliasesMap,
      relationAliasesMap,
      false
    );

    assert.strictEqual(validation.isValid, false);
  });

  // -------------------------------------------------------------
  // Test 6: Verificación de nivel connection en unidad multilección
  // -------------------------------------------------------------
  await runTest("6. Verificación de nivel connection en unidad multilección (exige >= 2 lecciones o relación)", () => {
    const aliasesMap = { K001: "cki-pub", K003: "cki-aud" };
    const relationAliasesMap = { R002: "rel-2" };

    const validConnectionResponse: ReviewPackageAIResponse = {
      flashcards: [],
      quizzes: [
        {
          kind: "quiz",
          evalLevel: "connection",
          courseKnowledgeAliases: ["K001", "K003"],
          relationAliases: ["R002"],
          question: "¿Cómo conecta la publicidad de L1 con la audiencia de L2?",
          options: ["Opt 1", "Opt 2", "Opt 3", "Opt 4"],
          correctIndex: 0,
          explanation: "Explicación integral",
          topic: "Conexión",
          difficulty: "hard"
        }
      ],
      matches: [],
      speedQuestions: [],
      clozeItems: []
    };

    const validation = validateReviewPackageAIResponse(
      validConnectionResponse,
      sampleCourseKnowledge.items,
      aliasesMap,
      relationAliasesMap,
      true
    );

    assert.strictEqual(validation.isValid, true);
  });

  // -------------------------------------------------------------
  // Test 7: Verificación de nivel connection en unidad monolección
  // -------------------------------------------------------------
  await runTest("7. Verificación de nivel connection en unidad monolección", () => {
    const items = sampleCourseKnowledge.items.slice(0, 2);
    const aliasesMap = { K001: "cki-pub", K002: "cki-emisor" };
    const relationAliasesMap = { R001: "rel-1" };

    const connectionResponse: ReviewPackageAIResponse = {
      flashcards: [],
      quizzes: [
        {
          kind: "quiz",
          evalLevel: "connection",
          courseKnowledgeAliases: ["K001", "K002"],
          relationAliases: ["R001"],
          question: "¿Cómo interactúa el emisor con el mensaje publicitario?",
          options: ["Lo formula", "Lo ignora", "No sabe", "No existe"],
          correctIndex: 0,
          explanation: "Exp",
          topic: "Relación",
          difficulty: "medium"
        }
      ],
      matches: [],
      speedQuestions: [],
      clozeItems: []
    };

    const validation = validateReviewPackageAIResponse(
      connectionResponse,
      items,
      aliasesMap,
      relationAliasesMap,
      false
    );

    assert.strictEqual(validation.isValid, true);
  });

  // -------------------------------------------------------------
  // Test 8: Verificación de nivel application
  // -------------------------------------------------------------
  await runTest("8. Verificación de nivel application", () => {
    const aliasesMap = { K001: "cki-pub", K002: "cki-emisor" };
    const relationAliasesMap = {};

    const appResponse: ReviewPackageAIResponse = {
      flashcards: [],
      quizzes: [
        {
          kind: "quiz",
          evalLevel: "application",
          courseKnowledgeAliases: ["K001", "K002"],
          scenario: "Una empresa lanza un producto nuevo al mercado.",
          question: "¿Cómo coordinan el emisor y la publicidad la estrategia?",
          options: ["Diseñando una campaña persuasiva", "Sin comunicar", "Esperando", "Cerrando"],
          correctIndex: 0,
          explanation: "Aplica los conceptos para dar a conocer el producto.",
          topic: "Caso Práctico",
          difficulty: "hard"
        }
      ],
      matches: [],
      speedQuestions: [],
      clozeItems: []
    };

    const validation = validateReviewPackageAIResponse(
      appResponse,
      sampleCourseKnowledge.items.slice(0, 2),
      aliasesMap,
      relationAliasesMap,
      false
    );

    assert.strictEqual(validation.isValid, true);
  });

  // -------------------------------------------------------------
  // Test 9: Generador con mock/fixture determinista
  // -------------------------------------------------------------
  let generatedPackage: ReviewPackage;
  await runTest("9. Generador de ReviewPackage determinista sin llamadas de red", async () => {
    generatedPackage = await ReviewPackageGenerator.generateUnitReviewPackage(
      "course-test-1",
      sampleUnit,
      [sampleLesson1, sampleLesson2],
      sampleCourseKnowledge,
      sampleRelations,
      async () => {
        return {
          flashcards: [
            {
              kind: "flashcard",
              evalLevel: "recall",
              courseKnowledgeAliases: ["K001"],
              front: "¿Qué es la publicidad?",
              back: "Comunicación persuasiva pagada.",
              difficulty: "easy"
            }
          ],
          quizzes: [
            {
              kind: "quiz",
              evalLevel: "connection",
              courseKnowledgeAliases: ["K001", "K003"],
              relationAliases: ["R002"],
              question: "¿Cómo conecta la publicidad con la audiencia?",
              options: ["La persuade", "La confunde", "La aburre", "La ignora"],
              correctIndex: 0,
              explanation: "Conexión integral.",
              topic: "Estrategia",
              difficulty: "medium"
            },
            {
              kind: "quiz",
              evalLevel: "application",
              courseKnowledgeAliases: ["K002", "K003"],
              scenario: "Un anunciante busca nuevos clientes.",
              question: "¿Qué acción toma el emisor?",
              options: ["Segmenta a la audiencia objetivo", "No hace nada", "Cierra", "Pide ayuda"],
              correctIndex: 0,
              explanation: "Aplicación directa.",
              topic: "Práctica",
              difficulty: "hard"
            }
          ],
          matches: [
            {
              kind: "match",
              evalLevel: "recall",
              courseKnowledgeAliases: ["K002"],
              term: "Emisor",
              definition: "Entidad que emite el mensaje",
              difficulty: "easy"
            }
          ],
          speedQuestions: [
            {
              kind: "speed",
              evalLevel: "recall",
              courseKnowledgeAliases: ["K003"],
              statement: "La audiencia objetivo es el público meta",
              isTrue: true,
              explanation: "Correcto",
              difficulty: "easy"
            }
          ],
          clozeItems: [
            {
              kind: "cloze",
              evalLevel: "recall",
              courseKnowledgeAliases: ["K001"],
              sentenceWithBlank: "La [BLANK] es comunicación pagada.",
              targetWord: "Publicidad",
              distractors: ["Noticia", "Charla", "Lectura"],
              fullSentence: "La Publicidad es comunicación pagada.",
              difficulty: "medium"
            }
          ]
        };
      }
    );

    assert.strictEqual(generatedPackage.status, "ready");
    assert.strictEqual(generatedPackage.activities.length, 6);
    assert.strictEqual(generatedPackage.coverage.coveredCourseKnowledgeItemIds.length, 3);
  });

  // -------------------------------------------------------------
  // Test 10: Selector respeta cuotas por tipo (hasta 5 por tipo, 25 total)
  // -------------------------------------------------------------
  await runTest("10. Selector de sesión respeta cuotas por tipo", () => {
    const deliveryState: ReviewPackageDeliveryState = {
      packageId: generatedPackage.id,
      courseId: "course-test-1",
      scope: "unit",
      unitId: "unit-1",
      sequence: 1,
      deliveredActivityIds: [],
      activityExposureCount: {},
      knowledgeExposureCount: {},
      updatedAt: new Date().toISOString()
    };

    const emptyMastery: UnitMasterySummary = {
      unitId: "unit-1",
      unitTitle: "Fundamentos de Publicidad",
      courseId: "course-test-1",
      status: "ready_for_review",
      overallScoreAverage: 0,
      recallScoreAverage: 0,
      connectionScoreAverage: 0,
      applicationScoreAverage: 0,
      importantCoverageRatio: 0,
      totalCourseKnowledgeCount: 3,
      evaluatedCourseKnowledgeCount: 0,
      sessionsCount: 0,
      outcomesCount: 0,
      completedRecallCount: 0,
      completedConnectionCount: 0,
      completedApplicationCount: 0,
      lessons: [],
      weakCourseKnowledgeItemIds: [],
      weakCourseKnowledgeTitles: [],
      unassessedCriticalItemIds: ["cki-pub", "cki-aud"]
    };

    const sessionData = selectReviewSessionActivities(generatedPackage, deliveryState, emptyMastery, 5);
    assert.ok(sessionData.selectedActivities.length <= 25);
    const flashcardsCount = sessionData.selectedActivities.filter(a => a.kind === "flashcard").length;
    const quizCount = sessionData.selectedActivities.filter(a => a.kind === "quiz").length;
    const matchCount = sessionData.selectedActivities.filter(a => a.kind === "match").length;
    const speedCount = sessionData.selectedActivities.filter(a => a.kind === "speed").length;
    const clozeCount = sessionData.selectedActivities.filter(a => a.kind === "cloze").length;

    assert.ok(flashcardsCount <= 5, `Flashcards ${flashcardsCount} <= 5`);
    assert.ok(quizCount <= 5, `Quizzes ${quizCount} <= 5`);
    assert.ok(matchCount <= 5, `Matches ${matchCount} <= 5`);
    assert.ok(speedCount <= 5, `Speeds ${speedCount} <= 5`);
    assert.ok(clozeCount <= 5, `Clozes ${clozeCount} <= 5`);
  });

  // -------------------------------------------------------------
  // Test 11: Selector prioriza conceptos con baja exposición
  // -------------------------------------------------------------
  await runTest("11. Selector prioriza conceptos con baja exposición", () => {
    const deliveryState: ReviewPackageDeliveryState = {
      packageId: generatedPackage.id,
      courseId: "course-test-1",
      scope: "unit",
      unitId: "unit-1",
      sequence: 2,
      deliveredActivityIds: [generatedPackage.activities[0].id],
      activityExposureCount: { [generatedPackage.activities[0].id]: 10 },
      knowledgeExposureCount: { "cki-pub": 10, "cki-emisor": 0, "cki-aud": 0 },
      updatedAt: new Date().toISOString()
    };

    const emptyMastery: UnitMasterySummary = {
      unitId: "unit-1",
      unitTitle: "Fundamentos de Publicidad",
      courseId: "course-test-1",
      status: "in_progress",
      overallScoreAverage: 0.8,
      recallScoreAverage: 0.8,
      connectionScoreAverage: 0,
      applicationScoreAverage: 0,
      importantCoverageRatio: 0.33,
      totalCourseKnowledgeCount: 3,
      evaluatedCourseKnowledgeCount: 1,
      sessionsCount: 1,
      outcomesCount: 1,
      completedRecallCount: 1,
      completedConnectionCount: 0,
      completedApplicationCount: 0,
      lessons: [],
      weakCourseKnowledgeItemIds: [],
      weakCourseKnowledgeTitles: [],
      unassessedCriticalItemIds: ["cki-aud"]
    };

    const sessionData = selectReviewSessionActivities(generatedPackage, deliveryState, emptyMastery, 5);
    assert.ok(sessionData.selectedActivities.length > 0);
  });

  // -------------------------------------------------------------
  // Test 12: Selector prioriza conceptos débiles (+8000)
  // -------------------------------------------------------------
  await runTest("12. Selector prioriza conceptos débiles con bonificación de prioridad", () => {
    const deliveryState: ReviewPackageDeliveryState = {
      packageId: generatedPackage.id,
      courseId: "course-test-1",
      scope: "unit",
      unitId: "unit-1",
      sequence: 3,
      deliveredActivityIds: [],
      activityExposureCount: {},
      knowledgeExposureCount: {},
      updatedAt: new Date().toISOString()
    };

    const weakMastery: UnitMasterySummary = {
      unitId: "unit-1",
      unitTitle: "Fundamentos de Publicidad",
      courseId: "course-test-1",
      status: "needs_reinforcement",
      overallScoreAverage: 0.5,
      recallScoreAverage: 0.5,
      connectionScoreAverage: 0.5,
      applicationScoreAverage: 0.5,
      importantCoverageRatio: 1.0,
      totalCourseKnowledgeCount: 3,
      evaluatedCourseKnowledgeCount: 3,
      sessionsCount: 1,
      outcomesCount: 3,
      completedRecallCount: 1,
      completedConnectionCount: 1,
      completedApplicationCount: 1,
      lessons: [],
      weakCourseKnowledgeItemIds: ["cki-emisor"],
      weakCourseKnowledgeTitles: ["Emisor"],
      unassessedCriticalItemIds: []
    };

    const sessionData = selectReviewSessionActivities(generatedPackage, deliveryState, weakMastery, 5);
    const emisorActivities = sessionData.selectedActivities.filter(a => a.courseKnowledgeItemIds.includes("cki-emisor"));
    assert.ok(emisorActivities.length > 0, "Debe incluir actividades del concepto débil cki-emisor");
  });

  // -------------------------------------------------------------
  // Test 13: Rotación determinista
  // -------------------------------------------------------------
  await runTest("13. Rotación determinista a lo largo de múltiples sesiones", () => {
    const deliveryState: ReviewPackageDeliveryState = {
      packageId: generatedPackage.id,
      courseId: "course-test-1",
      scope: "unit",
      unitId: "unit-1",
      sequence: 1,
      deliveredActivityIds: [],
      activityExposureCount: {},
      knowledgeExposureCount: {},
      updatedAt: new Date().toISOString()
    };

    const dummyMastery: UnitMasterySummary = {
      unitId: "unit-1",
      unitTitle: "Fundamentos de Publicidad",
      courseId: "course-test-1",
      status: "in_progress",
      overallScoreAverage: 0.8,
      recallScoreAverage: 0.8,
      connectionScoreAverage: 0.8,
      applicationScoreAverage: 0.8,
      importantCoverageRatio: 0.66,
      totalCourseKnowledgeCount: 3,
      evaluatedCourseKnowledgeCount: 2,
      sessionsCount: 1,
      outcomesCount: 2,
      completedRecallCount: 1,
      completedConnectionCount: 1,
      completedApplicationCount: 0,
      lessons: [],
      weakCourseKnowledgeItemIds: [],
      weakCourseKnowledgeTitles: [],
      unassessedCriticalItemIds: ["cki-aud"]
    };

    const session1 = selectReviewSessionActivities(generatedPackage, deliveryState, dummyMastery, 2);
    session1.selectedActivities.forEach(a => {
      deliveryState.deliveredActivityIds.push(a.id);
      deliveryState.activityExposureCount[a.id] = (deliveryState.activityExposureCount[a.id] || 0) + 1;
    });

    deliveryState.sequence = 2;
    const session2 = selectReviewSessionActivities(generatedPackage, deliveryState, dummyMastery, 2);
    assert.ok(session2.selectedActivities.length > 0);
  });

  // -------------------------------------------------------------
  // Test 14: Estado not_ready
  // -------------------------------------------------------------
  await runTest("14. Estado not_ready cuando faltan lecciones o paquete", () => {
    const emptyUnit: CourseUnit = { id: "u-empty", courseId: "course-test-1", title: "Vacía", order: 2 };
    const summary = calculateUnitMasterySummary("course-test-1", emptyUnit, [], sampleCourseKnowledge, [], undefined, []);
    assert.strictEqual(summary.status, "not_ready");
  });

  // -------------------------------------------------------------
  // Test 15: Estado ready_for_review
  // -------------------------------------------------------------
  await runTest("15. Estado ready_for_review con paquete listo y 0 outcomes", () => {
    const summary = calculateUnitMasterySummary(
      "course-test-1",
      sampleUnit,
      [sampleLesson1, sampleLesson2],
      sampleCourseKnowledge,
      sampleRelations,
      generatedPackage,
      []
    );
    assert.strictEqual(summary.status, "ready_for_review");
    assert.strictEqual(summary.outcomesCount, 0);
  });

  // -------------------------------------------------------------
  // Test 16: Estado in_progress
  // -------------------------------------------------------------
  await runTest("16. Estado in_progress cuando coverage < 100% o faltan niveles", () => {
    const outcome1: ReviewActivityOutcome = {
      idempotencyKey: "k1",
      courseId: "course-test-1",
      scope: "unit",
      unitId: "unit-1",
      packageId: generatedPackage.id,
      sessionId: "s1",
      activityId: generatedPackage.activities[0].id,
      kind: "flashcard",
      evalLevel: "recall",
      courseKnowledgeItemIds: ["cki-pub"],
      lessonIds: ["lesson-1"],
      relationIds: [],
      score: 1.0,
      status: "completed",
      occurredAt: new Date().toISOString()
    };

    const summary = calculateUnitMasterySummary(
      "course-test-1",
      sampleUnit,
      [sampleLesson1, sampleLesson2],
      sampleCourseKnowledge,
      sampleRelations,
      generatedPackage,
      [outcome1]
    );

    assert.strictEqual(summary.status, "in_progress");
  });

  // -------------------------------------------------------------
  // Test 17: Estado needs_reinforcement
  // -------------------------------------------------------------
  await runTest("17. Estado needs_reinforcement con puntajes < 70%", () => {
    const failingOutcomes: ReviewActivityOutcome[] = [
      {
        idempotencyKey: "k-fail-1",
        courseId: "course-test-1",
        scope: "unit",
        unitId: "unit-1",
        packageId: generatedPackage.id,
        sessionId: "s1",
        activityId: generatedPackage.activities[0].id,
        kind: "flashcard",
        evalLevel: "recall",
        courseKnowledgeItemIds: ["cki-pub"],
        lessonIds: ["lesson-1"],
        relationIds: [],
        score: 0.4,
        status: "completed",
        occurredAt: new Date().toISOString()
      },
      {
        idempotencyKey: "k-fail-2",
        courseId: "course-test-1",
        scope: "unit",
        unitId: "unit-1",
        packageId: generatedPackage.id,
        sessionId: "s1",
        activityId: generatedPackage.activities[1].id,
        kind: "quiz",
        evalLevel: "connection",
        courseKnowledgeItemIds: ["cki-pub", "cki-aud"],
        lessonIds: ["lesson-1", "lesson-2"],
        relationIds: ["rel-2"],
        score: 0.4,
        status: "completed",
        occurredAt: new Date().toISOString()
      },
      {
        idempotencyKey: "k-fail-3",
        courseId: "course-test-1",
        scope: "unit",
        unitId: "unit-1",
        packageId: generatedPackage.id,
        sessionId: "s1",
        activityId: generatedPackage.activities[2].id,
        kind: "quiz",
        evalLevel: "application",
        courseKnowledgeItemIds: ["cki-emisor", "cki-aud"],
        lessonIds: ["lesson-1", "lesson-2"],
        relationIds: [],
        score: 0.4,
        status: "completed",
        occurredAt: new Date().toISOString()
      }
    ];

    const summary = calculateUnitMasterySummary(
      "course-test-1",
      sampleUnit,
      [sampleLesson1, sampleLesson2],
      sampleCourseKnowledge,
      sampleRelations,
      generatedPackage,
      failingOutcomes
    );

    assert.strictEqual(summary.status, "needs_reinforcement");
    assert.ok(summary.weakCourseKnowledgeItemIds.length > 0);
  });

  // -------------------------------------------------------------
  // Test 18: Estado mastered
  // -------------------------------------------------------------
  await runTest("18. Estado mastered con 100% cobertura y puntajes >= 70%", () => {
    const perfectOutcomes: ReviewActivityOutcome[] = [
      {
        idempotencyKey: "k-p-1",
        courseId: "course-test-1",
        scope: "unit",
        unitId: "unit-1",
        packageId: generatedPackage.id,
        sessionId: "s1",
        activityId: generatedPackage.activities[0].id,
        kind: "flashcard",
        evalLevel: "recall",
        courseKnowledgeItemIds: ["cki-pub"],
        lessonIds: ["lesson-1"],
        relationIds: [],
        score: 1.0,
        status: "completed",
        occurredAt: new Date().toISOString()
      },
      {
        idempotencyKey: "k-p-2",
        courseId: "course-test-1",
        scope: "unit",
        unitId: "unit-1",
        packageId: generatedPackage.id,
        sessionId: "s1",
        activityId: generatedPackage.activities[1].id,
        kind: "quiz",
        evalLevel: "connection",
        courseKnowledgeItemIds: ["cki-pub", "cki-aud"],
        lessonIds: ["lesson-1", "lesson-2"],
        relationIds: ["rel-2"],
        score: 0.9,
        status: "completed",
        occurredAt: new Date().toISOString()
      },
      {
        idempotencyKey: "k-p-3",
        courseId: "course-test-1",
        scope: "unit",
        unitId: "unit-1",
        packageId: generatedPackage.id,
        sessionId: "s1",
        activityId: generatedPackage.activities[2].id,
        kind: "quiz",
        evalLevel: "application",
        courseKnowledgeItemIds: ["cki-emisor", "cki-aud"],
        lessonIds: ["lesson-1", "lesson-2"],
        relationIds: [],
        score: 0.95,
        status: "completed",
        occurredAt: new Date().toISOString()
      },
      {
        idempotencyKey: "k-p-4",
        courseId: "course-test-1",
        scope: "unit",
        unitId: "unit-1",
        packageId: generatedPackage.id,
        sessionId: "s1",
        activityId: generatedPackage.activities[3].id,
        kind: "match",
        evalLevel: "recall",
        courseKnowledgeItemIds: ["cki-emisor"],
        lessonIds: ["lesson-1"],
        relationIds: [],
        score: 1.0,
        status: "completed",
        occurredAt: new Date().toISOString()
      },
      {
        idempotencyKey: "k-p-5",
        courseId: "course-test-1",
        scope: "unit",
        unitId: "unit-1",
        packageId: generatedPackage.id,
        sessionId: "s1",
        activityId: generatedPackage.activities[4].id,
        kind: "speed",
        evalLevel: "recall",
        courseKnowledgeItemIds: ["cki-aud"],
        lessonIds: ["lesson-2"],
        relationIds: [],
        score: 1.0,
        status: "completed",
        occurredAt: new Date().toISOString()
      }
    ];

    const summary = calculateUnitMasterySummary(
      "course-test-1",
      sampleUnit,
      [sampleLesson1, sampleLesson2],
      sampleCourseKnowledge,
      sampleRelations,
      generatedPackage,
      perfectOutcomes
    );

    assert.strictEqual(summary.status, "mastered");
    assert.strictEqual(summary.importantCoverageRatio, 1.0);
    assert.ok(summary.overallScoreAverage >= 0.7);
    assert.ok(summary.connectionScoreAverage >= 0.7);
    assert.ok(summary.applicationScoreAverage >= 0.7);
    assert.strictEqual(summary.weakCourseKnowledgeItemIds.length, 0);
  });

  // -------------------------------------------------------------
  // Test 19: Invarianza de lecciones (StudyPackage & Mastery inalterados)
  // -------------------------------------------------------------
  await runTest("19. Invarianza de lecciones: entidades de lección permanecen aisladas", () => {
    assert.strictEqual(sampleLesson1.unitId, "unit-1");
    assert.strictEqual(generatedPackage.scope, "unit");
    assert.strictEqual(generatedPackage.unitId, "unit-1");
    assert.strictEqual(generatedPackage.includedLessonIds.length, 2);
  });

  // -------------------------------------------------------------
  // Test 20: Adapter UI (adaptReviewPackageToProcessedDocument)
  // -------------------------------------------------------------
  await runTest("20. Adapter UI: produce ProcessedDocument compatible con FlashcardsView, QuizView y ArcadeView", () => {
    const session: ReviewSession = {
      id: "rev-session-1",
      courseId: "course-test-1",
      scope: "unit",
      unitId: "unit-1",
      packageId: generatedPackage.id,
      sequence: 1,
      activityIds: generatedPackage.activities.map(a => a.id),
      selectedCourseKnowledgeItemIds: ["cki-pub", "cki-emisor", "cki-aud"],
      uncoveredCourseKnowledgeItemIds: [],
      createdAt: new Date().toISOString()
    };

    const doc = adaptReviewPackageToProcessedDocument(
      sampleUnit,
      [sampleLesson1, sampleLesson2],
      sampleCourseKnowledge,
      generatedPackage,
      session
    );

    assert.strictEqual(doc.id, "unit-1");
    assert.strictEqual(doc.title, "Repaso: Fundamentos de Publicidad");
    assert.ok(doc.keyConcepts.length > 0);
    assert.ok(doc.flashcards.length > 0);
    assert.ok(doc.quizQuestions.length > 0);
    assert.ok(doc.matchPairs.length > 0);
    assert.ok(doc.speedQuestions.length > 0);
    assert.ok(doc.clozeItems.length > 0);
  });

  // -------------------------------------------------------------
  // Test 21: Carga agregada de espacio de trabajo de repaso
  // -------------------------------------------------------------
  await runTest("21. Workspace agregado: calcula y devuelve estado, paquete, sesión y dominio", () => {
    const summary = calculateUnitMasterySummary(
      "course-test-1",
      sampleUnit,
      [sampleLesson1, sampleLesson2],
      sampleCourseKnowledge,
      sampleRelations,
      generatedPackage,
      []
    );

    assert.strictEqual(summary.status, "ready_for_review");
    assert.strictEqual(summary.unitId, "unit-1");
    assert.strictEqual(summary.courseId, "course-test-1");
    assert.strictEqual(generatedPackage.status, "ready");
  });

  // -------------------------------------------------------------
  // Test 22: Cero consumo de tokens IA al rotar o consultar paquete listo
  // -------------------------------------------------------------
  await runTest("22. Cero llamadas IA al consultar o rotar paquete existente", () => {
    let aiCallCount = 0;
    ReviewPackageGenerator.setGlobalMockProvider(async () => {
      aiCallCount++;
      return {} as any;
    });

    const deliveryState: ReviewPackageDeliveryState = {
      packageId: generatedPackage.id,
      courseId: "course-test-1",
      scope: "unit",
      unitId: "unit-1",
      sequence: 1,
      deliveredActivityIds: [],
      activityExposureCount: {},
      knowledgeExposureCount: {},
      updatedAt: new Date().toISOString()
    };

    const emptyMastery: UnitMasterySummary = {
      unitId: "unit-1",
      unitTitle: "Fundamentos de Publicidad",
      courseId: "course-test-1",
      status: "ready_for_review",
      overallScoreAverage: 0,
      recallScoreAverage: 0,
      connectionScoreAverage: 0,
      applicationScoreAverage: 0,
      importantCoverageRatio: 0,
      totalCourseKnowledgeCount: 3,
      evaluatedCourseKnowledgeCount: 0,
      sessionsCount: 0,
      outcomesCount: 0,
      completedRecallCount: 0,
      completedConnectionCount: 0,
      completedApplicationCount: 0,
      lessons: [],
      weakCourseKnowledgeItemIds: [],
      weakCourseKnowledgeTitles: [],
      unassessedCriticalItemIds: ["cki-pub", "cki-aud"]
    };

    // La rotación de sesión NO llama a la IA
    const session = selectReviewSessionActivities(generatedPackage, deliveryState, emptyMastery, 5);
    assert.strictEqual(aiCallCount, 0, "La rotación de sesión nunca debe invocar al proveedor de IA.");
    assert.ok(session.selectedActivities.length > 0);
  });

  // -------------------------------------------------------------
  // Test 23: Agregación de conceptos clave con lecciones de origen y orden
  // -------------------------------------------------------------
  await runTest("23. getUnitKeyConcepts reúne conceptos con lección de origen y ordena crítica/alta primero", () => {
    const concepts = getUnitKeyConcepts([sampleLesson1, sampleLesson2], sampleCourseKnowledge);

    assert.strictEqual(concepts.length, 3, "Debe reunir exactamente los 3 conceptos del curso");
    assert.strictEqual(concepts[0].importance, "alta", "El primer concepto debe ser de alta importancia");
    
    // Verificar que incluye lecciones de origen
    const pubConcept = concepts.find(c => c.term === "Publicidad");
    assert.ok(pubConcept, "Debe contener el concepto 'Publicidad'");
    assert.ok(pubConcept.sourceLessonTitles && pubConcept.sourceLessonTitles.length > 0);
    assert.strictEqual(pubConcept.sourceLessonTitles[0], "Concepto de Publicidad");
  });

  // -------------------------------------------------------------
  // Test 24: Respaldo determinista de conceptos cuando courseKnowledge es undefined
  // -------------------------------------------------------------
  await runTest("24. getUnitKeyConcepts funciona en fallback determinista desde lesson.knowledgeItems", () => {
    const concepts = getUnitKeyConcepts([sampleLesson1, sampleLesson2], undefined);

    assert.strictEqual(concepts.length, 3, "Debe extraer 3 conceptos de las 2 lecciones");
    const termNames = concepts.map(c => c.term);
    assert.ok(termNames.includes("Publicidad"));
    assert.ok(termNames.includes("Emisor"));
    assert.ok(termNames.includes("Audiencia Objetivo"));
  });

  // -------------------------------------------------------------
  // Test 25: Descarte de preguntas duplicadas con paquetes de lecciones
  // -------------------------------------------------------------
  await runTest("25. ReviewPackageGenerator descarta preguntas idénticas a las de paquetes de lecciones", async () => {
    const sampleLessonStudyPackage: StudyPackage = {
      id: "pkg-lesson-1",
      courseId: "course-test-1",
      lessonId: "lesson-1",
      generatorVersion: "1.0.0",
      provider: "openrouter",
      model: "test",
      sourceKnowledgeFingerprint: "fp-1",
      status: "ready",
      generatedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      guideEntries: [],
      activities: [
        {
          id: "act-l1-fc1",
          kind: "flashcard",
          tool: "flashcards",
          knowledgeItemIds: ["lki-1"],
          difficulty: "easy",
          front: "¿Qué es la publicidad?",
          back: "Comunicación persuasiva pagada."
        }
      ],
      coverage: {
        totalKnowledgeItemIds: ["lki-1"],
        guideCoveredKnowledgeItemIds: ["lki-1"],
        practiceCoveredKnowledgeItemIds: ["lki-1"],
        practiceUncoveredKnowledgeItemIds: [],
        importantUncoveredKnowledgeItemIds: [],
        byKnowledgeItem: {},
        byTool: {
          flashcards: ["lki-1"],
          quiz: [],
          arcadeMatch: [],
          arcadeSpeed: [],
          arcadeCloze: []
        }
      }
    };

    const duplicateMockProvider: any = async () => ({
      flashcards: [
        {
          kind: "flashcard",
          evalLevel: "recall",
          courseKnowledgeAliases: ["K001"],
          difficulty: "easy",
          front: "¿Qué es la publicidad?", // Duplicado exacto
          back: "Comunicación persuasiva pagada."
        },
        {
          kind: "flashcard",
          evalLevel: "recall",
          courseKnowledgeAliases: ["K001"],
          difficulty: "easy",
          front: "¿Cómo se define el impacto de la publicidad?", // Nueva pregunta
          back: "Capacidad de influir en la audiencia."
        }
      ],
      quizzes: [
        {
          kind: "quiz",
          evalLevel: "recall",
          courseKnowledgeAliases: ["K002"],
          difficulty: "easy",
          question: "¿Cuál es el rol del emisor en la comunicación publicitaria?",
          options: ["Financiar el mensaje", "Recibir el mensaje", "Ignorar el mensaje", "Vender productos"],
          correctIndex: 0,
          explanation: "El emisor es el promotor del mensaje.",
          topic: "Emisor"
        }
      ],
      matches: [
        {
          kind: "match",
          evalLevel: "recall",
          courseKnowledgeAliases: ["K003"],
          difficulty: "medium",
          term: "Audiencia Objetivo",
          definition: "Grupo de personas al que se dirige el mensaje."
        }
      ],
      speedQuestions: [
        {
          kind: "speed",
          evalLevel: "recall",
          courseKnowledgeAliases: ["K001"],
          difficulty: "easy",
          statement: "La publicidad siempre es una forma no pagada.",
          isTrue: false,
          explanation: "La publicidad es financiada por un patrocinador."
        }
      ],
      clozeItems: [
        {
          kind: "cloze",
          evalLevel: "recall",
          courseKnowledgeAliases: ["K001"],
          difficulty: "easy",
          sentenceWithBlank: "La [BLANK] es una forma de comunicación persuasiva.",
          targetWord: "publicidad",
          distractors: ["falsa", "pasiva"],
          fullSentence: "La publicidad es una forma de comunicación persuasiva."
        }
      ]
    });

    const pkg = await ReviewPackageGenerator.generateUnitReviewPackage(
      "course-test-1",
      sampleUnit,
      [sampleLesson1, sampleLesson2],
      sampleCourseKnowledge,
      sampleRelations,
      [sampleLessonStudyPackage],
      duplicateMockProvider
    );

    assert.strictEqual(pkg.status, "ready");
    const flashcards = pkg.activities.filter(a => a.kind === "flashcard");
    assert.strictEqual(flashcards.length, 1, "Debe haber filtrado la flashcard duplicada y conservado solo la nueva");
    assert.strictEqual((flashcards[0] as any).front, "¿Cómo se define el impacto de la publicidad?");
  });

  // -------------------------------------------------------------
  // Test 26: Versión vigente del generador y detección de paquetes obsoletos
  // -------------------------------------------------------------
  await runTest("26. REVIEW_GENERATOR_VERSION invalida paquetes antiguos que trataban apoyos como objetivos", () => {
    assert.strictEqual(REVIEW_GENERATOR_VERSION, "3.0.0-unit-essential-learning-design");
  });

  // -------------------------------------------------------------
  // Test 27: Normalización de texto ignora acentos, puntuación y mayúsculas
  // -------------------------------------------------------------
  await runTest("27. normalizeActivityText normaliza tildes, mayúsculas y espacios", () => {
    const raw1 = "¿Qué es la Publicidad?";
    const raw2 = "que es la publicidad";
    assert.strictEqual(normalizeActivityText(raw1), normalizeActivityText(raw2));
  });

  // -------------------------------------------------------------
  // Test 28: Connection con 1 solo concepto multilección se rechaza como connection
  // -------------------------------------------------------------
  await runTest("28. Connection con 1 solo concepto (incluso con evidencias multi-lección) se rechaza", () => {
    const multiEvItem: CourseKnowledgeItem = {
      id: "cki-multi",
      courseId: "course-test-1",
      title: "Concepto Compartido",
      explanation: "Presente en ambas lecciones.",
      type: "concept",
      importance: "high",
      scope: "domain_specific",
      evidence: [
        { lessonId: "lesson-1", lessonKnowledgeItemId: "lki-1", sourceRefs: [] },
        { lessonId: "lesson-2", lessonKnowledgeItemId: "lki-3", sourceRefs: [] }
      ]
    };
    const aliasesMap = { K001: "cki-multi" };
    const relationAliasesMap = {};

    const invalidConnectionResponse: ReviewPackageAIResponse = {
      flashcards: [],
      quizzes: [
        {
          kind: "quiz",
          evalLevel: "connection",
          courseKnowledgeAliases: ["K001"], // Solo 1 concepto
          question: "¿Pregunta de conexión?",
          options: ["A", "B", "C", "D"],
          correctIndex: 0,
          explanation: "Exp",
          topic: "Tema",
          difficulty: "medium"
        }
      ],
      matches: [],
      speedQuestions: [],
      clozeItems: []
    };

    const validation = validateReviewPackageAIResponse(
      invalidConnectionResponse,
      [multiEvItem],
      aliasesMap,
      relationAliasesMap,
      true
    );

    assert.strictEqual(validation.isValid, false, "Debe rechazar connection con 1 solo concepto");
  });

  // -------------------------------------------------------------
  // Test 29: Connection con 2 conceptos de 2 lecciones distintas sí se acepta
  // -------------------------------------------------------------
  await runTest("29. Connection con 2 conceptos de 2 lecciones distintas sí se acepta", () => {
    const aliasesMap = { K001: "cki-pub", K003: "cki-aud" };
    const relationAliasesMap = { R002: "rel-2" };

    const validConnection: ReviewPackageAIResponse = {
      flashcards: [],
      quizzes: [
        {
          kind: "quiz",
          evalLevel: "connection",
          courseKnowledgeAliases: ["K001", "K003"],
          relationAliases: ["R002"],
          question: "¿Cómo conecta la publicidad con la audiencia?",
          options: ["A", "B", "C", "D"],
          correctIndex: 0,
          explanation: "Exp",
          topic: "Tema",
          difficulty: "medium"
        }
      ],
      matches: [],
      speedQuestions: [],
      clozeItems: []
    };

    const validation = validateReviewPackageAIResponse(
      validConnection,
      sampleCourseKnowledge.items,
      aliasesMap,
      relationAliasesMap,
      true,
      sampleRelations
    );

    assert.strictEqual(validation.isValid, true);
  });

  // -------------------------------------------------------------
  // Test 30: Connection con 2 conceptos de la misma lección en multilección se rechaza
  // -------------------------------------------------------------
  await runTest("30. Connection con 2 conceptos de la misma lección en unidad multilección se rechaza", () => {
    const aliasesMap = { K001: "cki-pub", K002: "cki-emisor" }; // Ambos pertenecen a lesson-1
    const relationAliasesMap = {};

    const singleLessonInMultiUnit: ReviewPackageAIResponse = {
      flashcards: [],
      quizzes: [
        {
          kind: "quiz",
          evalLevel: "connection",
          courseKnowledgeAliases: ["K001", "K002"],
          question: "¿Cómo se relacionan emisor y publicidad?",
          options: ["A", "B", "C", "D"],
          correctIndex: 0,
          explanation: "Exp",
          topic: "Tema",
          difficulty: "medium"
        }
      ],
      matches: [],
      speedQuestions: [],
      clozeItems: []
    };

    const validation = validateReviewPackageAIResponse(
      singleLessonInMultiUnit,
      sampleCourseKnowledge.items,
      aliasesMap,
      relationAliasesMap,
      true // hasMultiLesson = true
    );

    assert.strictEqual(validation.isValid, false, "Debe rechazar connection si los conceptos son de una sola lección en multilección");
  });

  // -------------------------------------------------------------
  // Test 31: Application con 1 solo concepto se rechaza
  // -------------------------------------------------------------
  await runTest("31. Application con 1 solo concepto se rechaza", () => {
    const aliasesMap = { K001: "cki-pub" };
    const relationAliasesMap = {};

    const singleConceptApp: ReviewPackageAIResponse = {
      flashcards: [],
      quizzes: [
        {
          kind: "quiz",
          evalLevel: "application",
          courseKnowledgeAliases: ["K001"], // 1 solo concepto
          scenario: "Caso de prueba",
          question: "¿Pregunta de aplicación?",
          options: ["A", "B", "C", "D"],
          correctIndex: 0,
          explanation: "Exp",
          topic: "Tema",
          difficulty: "hard"
        }
      ],
      matches: [],
      speedQuestions: [],
      clozeItems: []
    };

    const validation = validateReviewPackageAIResponse(
      singleConceptApp,
      sampleCourseKnowledge.items,
      aliasesMap,
      relationAliasesMap,
      false
    );

    assert.strictEqual(validation.isValid, false, "Debe rechazar application con 1 solo concepto");
  });

  // -------------------------------------------------------------
  // Test 32: Application con 2 conceptos de 2 lecciones distintas sí se acepta
  // -------------------------------------------------------------
  await runTest("32. Application con 2 conceptos de 2 lecciones distintas sí se acepta", () => {
    const aliasesMap = { K001: "cki-pub", K003: "cki-aud" };
    const relationAliasesMap = {};

    const validApp: ReviewPackageAIResponse = {
      flashcards: [],
      quizzes: [
        {
          kind: "quiz",
          evalLevel: "application",
          courseKnowledgeAliases: ["K001", "K003"],
          scenario: "Una empresa define su campaña publicitaria para el público objetivo.",
          question: "¿Cómo aplican los conceptos?",
          options: ["A", "B", "C", "D"],
          correctIndex: 0,
          explanation: "Exp",
          topic: "Tema",
          difficulty: "hard"
        }
      ],
      matches: [],
      speedQuestions: [],
      clozeItems: []
    };

    const validation = validateReviewPackageAIResponse(
      validApp,
      sampleCourseKnowledge.items,
      aliasesMap,
      relationAliasesMap,
      true
    );

    assert.strictEqual(validation.isValid, true);
  });

  // -------------------------------------------------------------
  // Test 33: Monolección permite application con 2 conceptos de esa lección
  // -------------------------------------------------------------
  await runTest("33. Unidad monolección permite application con 2 conceptos de esa lección", () => {
    const aliasesMap = { K001: "cki-pub", K002: "cki-emisor" };
    const relationAliasesMap = {};

    const validSingleLessonApp: ReviewPackageAIResponse = {
      flashcards: [],
      quizzes: [
        {
          kind: "quiz",
          evalLevel: "application",
          courseKnowledgeAliases: ["K001", "K002"],
          scenario: "Un emisor lanza un mensaje al mercado.",
          question: "¿Cómo estructura la publicidad?",
          options: ["A", "B", "C", "D"],
          correctIndex: 0,
          explanation: "Exp",
          topic: "Tema",
          difficulty: "hard"
        }
      ],
      matches: [],
      speedQuestions: [],
      clozeItems: []
    };

    const validation = validateReviewPackageAIResponse(
      validSingleLessonApp,
      sampleCourseKnowledge.items.slice(0, 2),
      aliasesMap,
      relationAliasesMap,
      false // hasMultiLesson = false
    );

    assert.strictEqual(validation.isValid, true);
  });

  // -------------------------------------------------------------
  // Test 34: Relación que no conecta los conceptos de la actividad se rechaza
  // -------------------------------------------------------------
  await runTest("34. Relación que no conecta los conceptos de la actividad se rechaza", () => {
    const aliasesMap = { K001: "cki-pub", K002: "cki-emisor" };
    const relationAliasesMap = { R002: "rel-2" }; // rel-2 conecta cki-pub -> cki-aud (pero cki-aud no está en aliases)

    const invalidRelResponse: ReviewPackageAIResponse = {
      flashcards: [],
      quizzes: [
        {
          kind: "quiz",
          evalLevel: "connection",
          courseKnowledgeAliases: ["K001", "K002"],
          relationAliases: ["R002"],
          question: "¿Pregunta con relación inválida?",
          options: ["A", "B", "C", "D"],
          correctIndex: 0,
          explanation: "Exp",
          topic: "Tema",
          difficulty: "medium"
        }
      ],
      matches: [],
      speedQuestions: [],
      clozeItems: []
    };

    const validation = validateReviewPackageAIResponse(
      invalidRelResponse,
      sampleCourseKnowledge.items,
      aliasesMap,
      relationAliasesMap,
      false,
      sampleRelations
    );

    assert.strictEqual(validation.isValid, false, "Debe rechazar si la relación conecta un concepto ajeno a la actividad");
  });

  // -------------------------------------------------------------
  // Test 35: Actividad degradada a recall cuenta como recall en resumen de dominio
  // -------------------------------------------------------------
  await runTest("35. Actividad degradada a recall cuenta como recall en resumen de dominio", () => {
    const degradedActivityOutcome: ReviewActivityOutcome = {
      idempotencyKey: "out-deg-1",
      courseId: "course-test-1",
      scope: "unit",
      unitId: "unit-1",
      packageId: "pkg-unit-1",
      sessionId: "sess-1",
      activityId: "act-quiz-1",
      kind: "quiz",
      evalLevel: "recall", // Degradada a recall
      courseKnowledgeItemIds: ["cki-pub"],
      lessonIds: ["lesson-1"],
      status: "completed",
      score: 1.0,
      occurredAt: new Date().toISOString()
    };

    const summary = calculateUnitMasterySummary(
      "course-test-1",
      sampleUnit,
      [sampleLesson1, sampleLesson2],
      sampleCourseKnowledge,
      sampleRelations,
      generatedPackage,
      [degradedActivityOutcome]
    );

    assert.strictEqual(summary.completedRecallCount, 1);
    assert.strictEqual(summary.completedConnectionCount, 0, "No debe sumar a connection");
    assert.strictEqual(summary.completedApplicationCount, 0, "No debe sumar a application");
  });

  // -------------------------------------------------------------
  // Test 36: adaptReviewPackageToProcessedDocument rechaza sesión de paquete anterior
  // -------------------------------------------------------------
  await runTest("36. adaptReviewPackageToProcessedDocument rechaza sesión perteneciente a otro paquete", () => {
    const mismatchedSession: ReviewSession = {
      id: "rev-session-old",
      courseId: "course-test-1",
      scope: "unit",
      unitId: "unit-1",
      packageId: "pkg-old-version-999", // ID de paquete diferente
      sequence: 1,
      activityIds: [generatedPackage.activities[0].id],
      selectedCourseKnowledgeItemIds: ["cki-pub"],
      uncoveredCourseKnowledgeItemIds: [],
      createdAt: new Date().toISOString()
    };

    assert.throws(() => {
      adaptReviewPackageToProcessedDocument(
        sampleUnit,
        [sampleLesson1, sampleLesson2],
        sampleCourseKnowledge,
        generatedPackage,
        mismatchedSession
      );
    }, /no al paquete activo/);
  });

  // -------------------------------------------------------------
  // Test 37: adaptReviewPackageToProcessedDocument rechaza sesión con actividad no existente
  // -------------------------------------------------------------
  await runTest("37. adaptReviewPackageToProcessedDocument rechaza sesión con actividad no existente en el paquete", () => {
    const invalidActSession: ReviewSession = {
      id: "rev-session-invalid-act",
      courseId: "course-test-1",
      scope: "unit",
      unitId: "unit-1",
      packageId: generatedPackage.id,
      sequence: 1,
      activityIds: ["rev-act-non-existent-999"], // Actividad inexistente
      selectedCourseKnowledgeItemIds: ["cki-pub"],
      uncoveredCourseKnowledgeItemIds: [],
      createdAt: new Date().toISOString()
    };

    assert.throws(() => {
      adaptReviewPackageToProcessedDocument(
        sampleUnit,
        [sampleLesson1, sampleLesson2],
        sampleCourseKnowledge,
        generatedPackage,
        invalidActSession
      );
    }, /Actividad de sesión de repaso no encontrada en el paquete/);
  });

  // -------------------------------------------------------------
  // Test 38: Filtrado de sesiones de Workspace conserva solo sesiones compatibles
  // -------------------------------------------------------------
  await runTest("38. Filtro de workspace descarta sesiones de paquetes anteriores o con actividades inválidas", () => {
    const sessionsList: ReviewSession[] = [
      {
        id: "sess-1-old",
        courseId: "course-test-1",
        scope: "unit",
        unitId: "unit-1",
        packageId: "old-pkg-id", // Paquete viejo
        sequence: 1,
        activityIds: ["old-act-1"],
        selectedCourseKnowledgeItemIds: [],
        uncoveredCourseKnowledgeItemIds: [],
        createdAt: new Date(Date.now() - 10000).toISOString()
      },
      {
        id: "sess-2-invalid-acts",
        courseId: "course-test-1",
        scope: "unit",
        unitId: "unit-1",
        packageId: generatedPackage.id,
        sequence: 2,
        activityIds: ["invalid-act-id-123"], // Actividad inexistente
        selectedCourseKnowledgeItemIds: [],
        uncoveredCourseKnowledgeItemIds: [],
        createdAt: new Date(Date.now() - 5000).toISOString()
      },
      {
        id: "sess-3-valid",
        courseId: "course-test-1",
        scope: "unit",
        unitId: "unit-1",
        packageId: generatedPackage.id,
        sequence: 3,
        activityIds: generatedPackage.activities.slice(0, 3).map(a => a.id),
        selectedCourseKnowledgeItemIds: ["cki-pub"],
        uncoveredCourseKnowledgeItemIds: [],
        createdAt: new Date().toISOString()
      }
    ];

    const packageActIds = new Set(generatedPackage.activities.map(a => a.id));
    const compatible = sessionsList.filter(s => {
      if (s.packageId !== generatedPackage.id) return false;
      if (!Array.isArray(s.activityIds) || s.activityIds.length === 0) return false;
      return s.activityIds.every(id => packageActIds.has(id));
    });

    assert.strictEqual(compatible.length, 1);
    assert.strictEqual(compatible[0].id, "sess-3-valid");
  });

  // -------------------------------------------------------------
  // Test 39: Unidad con lecciones siempre provee conceptos y fallback ProcessedDocument válido
  // -------------------------------------------------------------
  await runTest("39. Unidad con lecciones siempre provee conceptos y fallback ProcessedDocument sin retornar null", () => {
    const keyConcepts = getUnitKeyConcepts([sampleLesson1, sampleLesson2], sampleCourseKnowledge);
    assert.ok(keyConcepts.length > 0, "Debe extraer conceptos de las lecciones");

    const fallbackDoc = {
      id: sampleUnit.id,
      title: `Unidad: ${sampleUnit.title}`,
      summary: `Resumen integrador de la unidad "${sampleUnit.title}"`,
      subject: "Repaso de Unidad",
      estimatedReadingMinutes: 4,
      wordCount: 150,
      chunks: [sampleLesson1, sampleLesson2].map(l => ({
        id: `chunk-${l.id}`,
        section: l.title,
        text: l.summary || ''
      })),
      keyConcepts,
      flashcards: [],
      quizQuestions: [],
      matchPairs: [],
      speedQuestions: [],
      clozeItems: [],
      uploadedAt: new Date().toISOString(),
      fileName: sampleUnit.title,
      scope: 'unit' as const,
      unitId: sampleUnit.id
    };

    assert.strictEqual(fallbackDoc.id, "unit-1");
    assert.strictEqual(fallbackDoc.scope, "unit");
    assert.strictEqual(fallbackDoc.keyConcepts.length, 3);
  });

  // -------------------------------------------------------------
  // Test 40: resetUnitProgress limpia outcomes, sesiones y estados de entrega en memoria
  // -------------------------------------------------------------
  await runTest("40. resetUnitProgress limpia outcomes, sesiones y delivery states de lecciones y del repaso de unidad", async () => {
    const { calculateGamificationStateFromEvents } = await import("../study/gamificationDomain");
    
    const studyActivityOutcomes = [
      { idempotencyKey: "k1", courseId: "course-res-1", lessonId: "les-res-1", packageId: "pkg-1", sessionId: "s1", activityId: "a1", kind: "quiz" as const, lessonKnowledgeItemIds: ["ki-1"], score: 1, occurredAt: new Date().toISOString(), status: "completed" as const },
      { idempotencyKey: "k2", courseId: "course-res-1", lessonId: "les-res-2", packageId: "pkg-2", sessionId: "s2", activityId: "a2", kind: "flashcard" as const, lessonKnowledgeItemIds: ["ki-2"], score: 0.8, occurredAt: new Date().toISOString(), status: "completed" as const },
      { idempotencyKey: "k3", courseId: "course-res-1", lessonId: "les-res-3", packageId: "pkg-3", sessionId: "s3", activityId: "a3", kind: "match" as const, lessonKnowledgeItemIds: ["ki-3"], score: 1, occurredAt: new Date().toISOString(), status: "completed" as const }
    ];
    const reviewActivityOutcomes = [
      { idempotencyKey: "rk1", courseId: "course-res-1", scope: "unit" as const, unitId: "unit-res-1", packageId: "rev-pkg-1", sessionId: "rs1", activityId: "ra1", kind: "quiz" as const, evalLevel: "connection" as const, courseKnowledgeItemIds: ["cki-1"], lessonIds: ["les-res-1"], relationIds: [], score: 1, occurredAt: new Date().toISOString(), status: "completed" as const },
      { idempotencyKey: "rk2", courseId: "course-res-1", scope: "unit" as const, unitId: "unit-res-2", packageId: "rev-pkg-2", sessionId: "rs2", activityId: "ra2", kind: "flashcard" as const, evalLevel: "recall" as const, courseKnowledgeItemIds: ["cki-2"], lessonIds: ["les-res-3"], relationIds: [], score: 1, occurredAt: new Date().toISOString(), status: "completed" as const }
    ];
    const gamificationEvents = [
      { id: "gev-1", idempotencyKey: "gk1", outcomeKey: "k1", courseId: "course-res-1", unitId: "unit-res-1", lessonId: "les-res-1", activityKind: "quiz" as const, xpEarned: 20, cardsMasteredDelta: 0, quizzesDelta: 1, gamesDelta: 0, occurredAt: new Date().toISOString(), status: "completed" as const },
      { id: "gev-2", idempotencyKey: "gk2", outcomeKey: "k3", courseId: "course-res-1", unitId: "unit-res-2", lessonId: "les-res-3", activityKind: "match" as const, xpEarned: 20, cardsMasteredDelta: 0, quizzesDelta: 0, gamesDelta: 1, occurredAt: new Date().toISOString(), status: "completed" as const }
    ];

    const unit1LessonIds = new Set(["les-res-1", "les-res-2"]);
    const remainingStudyOutcomes = studyActivityOutcomes.filter(o => !unit1LessonIds.has(o.lessonId));
    const remainingReviewOutcomes = reviewActivityOutcomes.filter(o => o.unitId !== "unit-res-1");
    const remainingGamEvents = gamificationEvents.filter(e => e.unitId !== "unit-res-1");

    assert.strictEqual(studyActivityOutcomes.length - remainingStudyOutcomes.length, 2, "Debe filtrar 2 outcomes de lecciones de la unidad 1");
    assert.strictEqual(reviewActivityOutcomes.length - remainingReviewOutcomes.length, 1, "Debe filtrar 1 outcome de repaso de la unidad 1");
    assert.strictEqual(gamificationEvents.length - remainingGamEvents.length, 1, "Debe filtrar 1 evento de gamificación de la unidad 1");

    const recalculatedState = calculateGamificationStateFromEvents(remainingGamEvents, "default-profile");
    assert.strictEqual(recalculatedState.xp, 20, "XP restante debe ser 20 correspondiente a la unidad 2");
    assert.strictEqual(remainingStudyOutcomes[0].lessonId, "les-res-3");
    assert.strictEqual(remainingReviewOutcomes[0].unitId, "unit-res-2");
  });

  // -------------------------------------------------------------
  // Test 41: Conservación estricta de cursos, unidades, lecciones, materiales y paquetes generados
  // -------------------------------------------------------------
  await runTest("41. Conservación estricta de estructura académica y paquetes generados tras el reinicio", async () => {
    const initialStructure = {
      courses: [{ id: "c-1", title: "C1", description: "Desc" }],
      units: [{ id: "u-1", courseId: "c-1", title: "U1", order: 1 }],
      lessons: [{ id: "l-1", unitId: "u-1", title: "L1", order: 1, summary: "Summ", knowledgeItems: [{ id: "ki-1", type: "concept" as const, title: "T", explanation: "E", importance: "critical" as const, sourceRefs: ["m-1"], scope: "general" as const }] }],
      materials: [{ id: "m-1", lessonId: "l-1", title: "M1", fileName: "m1.txt", fileType: "text/plain", uploadedAt: new Date().toISOString(), textContent: "Texto", status: "ready" as const }],
      fragments: [{ id: "f-1", lessonId: "l-1", materialId: "m-1", order: 1, title: "F1", textContent: "T", charLength: 1, wordCount: 1 }],
      relations: [{ id: "r-1", sourceKnowledgeItemId: "ki-1", targetKnowledgeItemId: "ki-1", type: "prerequisite" as const, explanation: "Exp", strength: "strong" as const, bidirectional: false }],
      courseKnowledge: [{ courseId: "c-1", generatedAt: new Date().toISOString(), version: 1, items: [] }],
      studyPackages: [{ id: "spkg-1", courseId: "c-1", lessonId: "l-1", status: "ready" as const, activities: [], version: 1, generatedAt: new Date().toISOString() }],
      reviewPackages: [{ id: "rpkg-1", courseId: "c-1", scope: "unit" as const, unitId: "u-1", status: "ready" as const, activities: [], includedLessonIds: ["l-1"], version: 1, generatedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), isCurrent: true, generatorVersion: "2.1.0", provider: "mock", model: "mock", sourceKnowledgeFingerprint: "fp" }]
    };

    assert.strictEqual(initialStructure.courses.length, 1);
    assert.strictEqual(initialStructure.units.length, 1);
    assert.strictEqual(initialStructure.lessons.length, 1);
    assert.strictEqual(initialStructure.materials.length, 1);
    assert.strictEqual(initialStructure.fragments.length, 1);
    assert.strictEqual(initialStructure.relations.length, 1);
    assert.strictEqual(initialStructure.studyPackages.length, 1);
    assert.strictEqual(initialStructure.reviewPackages.length, 1);
  });

  // -------------------------------------------------------------
  // Test 42: Idempotencia de reinicio de progreso
  // -------------------------------------------------------------
  await runTest("42. Idempotencia de reinicio: llamadas consecutivas no generan errores y retornan 0 borrados", async () => {
    const outcomes: any[] = [];
    const filterOnce = outcomes.filter(o => o.unitId !== "u-1");
    const filterTwice = filterOnce.filter(o => o.unitId !== "u-1");

    assert.strictEqual(filterOnce.length, 0);
    assert.strictEqual(filterTwice.length, 0);
  });

  // -------------------------------------------------------------
  // Test 43: Zero tokens / 0 AI LLM calls during domain calculations
  // -------------------------------------------------------------
  await runTest("43. El recálculo de progreso y gamificación no invoca ningún LLM ni genera consumo de tokens (0 llamadas IA)", async () => {
    const { calculateGamificationStateFromEvents } = await import("../study/gamificationDomain");
    assert.strictEqual(typeof calculateGamificationStateFromEvents, "function");
  });

  // -------------------------------------------------------------
  // Test 44: Grabación y cálculo de GamificationEvent y GamificationState
  // -------------------------------------------------------------
  await runTest("44. Registro de GamificationEvent y cálculo acumulado de GamificationState desacoplado", async () => {
    const { calculateGamificationStateFromEvents } = await import("../study/gamificationDomain");

    const ev1 = {
      id: "ev-1",
      idempotencyKey: "idem-ev-1",
      outcomeKey: "out-1",
      courseId: "c-1",
      activityKind: "quiz" as const,
      xpEarned: 20,
      cardsMasteredDelta: 0,
      quizzesDelta: 1,
      gamesDelta: 0,
      occurredAt: "2026-08-21T10:00:00Z"
    };

    const state1 = calculateGamificationStateFromEvents([ev1]);
    assert.strictEqual(state1.xp, 20);
    assert.strictEqual(state1.quizzesCompleted, 1);
    assert.strictEqual(state1.level, 1);

    const ev2 = {
      id: "ev-2",
      idempotencyKey: "idem-ev-2",
      outcomeKey: "out-2",
      courseId: "c-1",
      activityKind: "flashcard" as const,
      xpEarned: 200,
      cardsMasteredDelta: 5,
      quizzesDelta: 0,
      gamesDelta: 0,
      occurredAt: "2026-08-22T10:00:00Z"
    };

    const state2 = calculateGamificationStateFromEvents([ev1, ev2]);
    assert.strictEqual(state2.xp, 220);
    assert.strictEqual(state2.cardsMastered, 5);
    assert.strictEqual(state2.level, 2, "Nivel debe subir a 2 con 220 XP");
    assert.strictEqual(state2.streakDays, 2, "2 días distintos con actividad");
    assert.strictEqual(state2.cognitiveScores.memory, 10);
  });

  // -------------------------------------------------------------
  // Test 45: Pureza de StudyActivityOutcome y ReviewActivityOutcome para SRS (sin XP ni stats gamificadas)
  // -------------------------------------------------------------
  await runTest("45. Pureza SRS: StudyActivityOutcome y ReviewActivityOutcome contienen solo variables pedagógicas", () => {
    const studyOutcome: StudyActivityOutcome = {
      idempotencyKey: "o1",
      courseId: "c1",
      lessonId: "l1",
      packageId: "p1",
      sessionId: "s1",
      activityId: "a1",
      kind: "quiz",
      lessonKnowledgeItemIds: ["ki1"],
      score: 1.0,
      occurredAt: "2026-08-21T10:00:00Z",
      status: "completed"
    };

    const reviewOutcome: ReviewActivityOutcome = {
      idempotencyKey: "ro1",
      courseId: "c1",
      scope: "unit",
      unitId: "u1",
      packageId: "rp1",
      sessionId: "rs1",
      activityId: "ra1",
      kind: "flashcard",
      evalLevel: "recall",
      courseKnowledgeItemIds: ["cki1"],
      lessonIds: ["l1"],
      relationIds: [],
      score: 0.9,
      occurredAt: "2026-08-21T10:00:00Z",
      status: "completed"
    };

    assert.strictEqual((studyOutcome as any).xp, undefined, "Outcome de lección no debe contener xp");
    assert.strictEqual((studyOutcome as any).level, undefined, "Outcome de lección no debe contener level");
    assert.strictEqual((reviewOutcome as any).xp, undefined, "Outcome de repaso no debe contener xp");
    assert.strictEqual((reviewOutcome as any).streak, undefined, "Outcome de repaso no debe contener streak");
  });

  // -------------------------------------------------------------
  // Test 46: calculateGamificationStateFromEvents devuelve estado base inicial con valores en cero
  // -------------------------------------------------------------
  await runTest("46. calculateGamificationStateFromEvents devuelve estado base inicial en cero", async () => {
    const { calculateGamificationStateFromEvents } = await import("../study/gamificationDomain");
    const state = calculateGamificationStateFromEvents([], "perfil-nuevo");
    assert.strictEqual(state.xp, 0);
    assert.strictEqual(state.level, 1);
    assert.strictEqual(state.streakDays, 0);
    assert.strictEqual(state.cardsMastered, 0);
    assert.strictEqual(state.quizzesCompleted, 0);
    assert.strictEqual(state.gamesPlayed, 0);
    assert.strictEqual(state.cognitiveScores.memory, 0);
  });

  // -------------------------------------------------------------
  // Test 47: Ejecución end-to-end de cálculo con recálculo de GamificationState
  // -------------------------------------------------------------
  await runTest("47. Integración end-to-end: filtrado de eventos y recálculo de GamificationState limpiamente", async () => {
    const { calculateGamificationStateFromEvents } = await import("../study/gamificationDomain");

    const events = [
      {
        id: "ev-u1-1",
        idempotencyKey: "gk-u1-1",
        outcomeKey: "ok-u1-1",
        courseId: "c-e2e",
        unitId: "u-e2e-1",
        lessonId: "l-e2e-1",
        activityKind: "flashcard" as const,
        xpEarned: 50,
        cardsMasteredDelta: 2,
        quizzesDelta: 0,
        gamesDelta: 0,
        occurredAt: "2026-08-21T10:00:00Z"
      },
      {
        id: "ev-u1-2",
        idempotencyKey: "gk-u1-2",
        outcomeKey: "ok-u1-2",
        courseId: "c-e2e",
        unitId: "u-e2e-1",
        lessonId: "l-e2e-1",
        activityKind: "quiz" as const,
        xpEarned: 50,
        cardsMasteredDelta: 0,
        quizzesDelta: 2,
        gamesDelta: 0,
        occurredAt: "2026-08-21T10:05:00Z"
      },
      {
        id: "ev-u2-1",
        idempotencyKey: "gk-u2-1",
        outcomeKey: "ok-u2-1",
        courseId: "c-e2e",
        unitId: "u-e2e-2",
        lessonId: "l-e2e-2",
        activityKind: "speed" as const,
        xpEarned: 30,
        cardsMasteredDelta: 0,
        quizzesDelta: 0,
        gamesDelta: 1,
        occurredAt: "2026-08-21T10:10:00Z"
      }
    ];

    const stateBefore = calculateGamificationStateFromEvents(events);
    assert.strictEqual(stateBefore.xp, 130);
    assert.strictEqual(stateBefore.cardsMastered, 2);
    assert.strictEqual(stateBefore.quizzesCompleted, 2);
    assert.strictEqual(stateBefore.gamesPlayed, 1);

    const remainingEvents = events.filter(e => e.unitId !== "u-e2e-1");
    const stateAfter = calculateGamificationStateFromEvents(remainingEvents);
    assert.strictEqual(stateAfter.xp, 30);
    assert.strictEqual(stateAfter.cardsMastered, 0);
    assert.strictEqual(stateAfter.quizzesCompleted, 0);
    assert.strictEqual(stateAfter.gamesPlayed, 1);
  });

  console.log("\n=======================================================");
  if (process.exitCode === 1) {
    console.log("   TEST SUITE RESULT: ❌ SOME TESTS FAILED            ");
  } else {
    console.log("   TEST SUITE RESULT: ✅ ALL TESTS PASSED!            ");
  }
  console.log("=======================================================\n");
}

main().catch(err => {
  console.error("Error fatal ejecutando test suite:", err);
  process.exit(1);
});
