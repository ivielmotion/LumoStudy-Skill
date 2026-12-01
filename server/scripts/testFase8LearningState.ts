import assert from "assert";
import { 
  Course, 
  CourseUnit, 
  Lesson, 
  CourseKnowledge, 
  StudyActivityOutcome, 
  StudyPackage, 
  StudySession 
} from "../../src/types";
import { buildCourseLearningState } from "../study/courseLearningState";
import { adaptStudyPackageToProcessedDocument } from "../../src/studyPackageAdapter";

function runLearningStateTests() {
  console.log("=== INICIANDO PRUEBAS DETERMINISTAS DE ESTADO DE APRENDIZAJE (FASE 8 - ETAPA 6) ===");

  const mockCourse: Course = {
    id: "course-1",
    title: "Marketing Digital",
    description: "Curso de marketing",
    createdAt: "2026-08-14T12:00:00Z"
  };

  const mockUnits: CourseUnit[] = [
    { id: "unit-1", courseId: "course-1", title: "U1", order: 1 }
  ];

  const mockLessons: Lesson[] = [
    {
      id: "les-1",
      unitId: "unit-1",
      title: "L1",
      order: 1,
      summary: "Resumen L1",
      knowledgeItems: [
        { id: "ki-1", type: "concept", title: "K1", explanation: "E1", importance: "critical", scope: "general", sourceRefs: [] }
      ]
    }
  ];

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
      }
    ]
  };

  const mockOutcomes: StudyActivityOutcome[] = [
    {
      idempotencyKey: "ok-1",
      courseId: "course-1",
      lessonId: "les-1",
      packageId: "pkg-1",
      sessionId: "sess-1",
      activityId: "act-1",
      kind: "flashcard",
      lessonKnowledgeItemIds: ["ki-1"],
      score: 0.8,
      occurredAt: "2026-08-14T12:30:00Z",
      status: "completed"
    }
  ];

  const mockPackages: StudyPackage[] = [
    {
      id: "pkg-1",
      courseId: "course-1",
      lessonId: "les-1",
      generatorVersion: "v1",
      provider: "openrouter",
      model: "gemini",
      sourceKnowledgeFingerprint: "f-1",
      status: "ready",
      guideEntries: [],
      activities: [
        { id: "act-1", kind: "flashcard", tool: "flashcards", knowledgeItemIds: ["ki-1"], difficulty: "medium", front: "F", back: "B" }
      ],
      coverage: {
        totalKnowledgeItemIds: ["ki-1"],
        guideCoveredKnowledgeItemIds: ["ki-1"],
        practiceCoveredKnowledgeItemIds: ["ki-1"],
        practiceUncoveredKnowledgeItemIds: [],
        importantUncoveredKnowledgeItemIds: [],
        byKnowledgeItem: {},
        byTool: { flashcards: [], quiz: [], arcadeMatch: [], arcadeSpeed: [], arcadeCloze: [] }
      },
      generatedAt: "2026-08-14T12:00:00Z",
      updatedAt: "2026-08-14T12:00:00Z"
    }
  ];

  // --- Prueba A: Consistencia del Estado ---
  const state = buildCourseLearningState({
    course: mockCourse,
    units: mockUnits,
    lessons: mockLessons,
    courseKnowledge: mockCourseKnowledge,
    outcomes: mockOutcomes
  });

  assert.strictEqual(state.courseId, "course-1");
  assert.strictEqual(state.practice.metrics.totalKnowledgeItemCount, 1);
  assert.strictEqual(state.mastery.length, 1);
  console.log("[OK] Consistencia y combinación correcta del estado verificadas.");

  // --- Prueba B: Rechazo de Cursos Incompatibles ---
  assert.throws(() => {
    buildCourseLearningState({
      course: mockCourse,
      units: mockUnits,
      lessons: mockLessons,
      courseKnowledge: { ...mockCourseKnowledge, courseId: "course-foreign" },
      outcomes: mockOutcomes
    });
  }, /courseId/);
  console.log("[OK] Rechazo de consistencia de curso verificado.");

  // --- Prueba C: Inmutabilidad y Determinismo ---
  const origCourse = JSON.stringify(mockCourse);
  const origOutcomes = JSON.stringify(mockOutcomes);
  buildCourseLearningState({
    course: mockCourse,
    units: mockUnits,
    lessons: mockLessons,
    courseKnowledge: mockCourseKnowledge,
    outcomes: mockOutcomes
  });
  assert.strictEqual(JSON.stringify(mockCourse), origCourse);
  assert.strictEqual(JSON.stringify(mockOutcomes), origOutcomes);
  console.log("[OK] Inmutabilidad de las entradas verificada.");

  // --- Prueba E: Adaptador de ProcessedDocument conserva metadatos sin mutación ---
  const session: StudySession = {
    id: "sess-1",
    packageId: "pkg-1",
    sequence: 1,
    activityIds: ["act-1"],
    selectedKnowledgeItemIds: ["ki-1"],
    uncoveredKnowledgeItemIds: [],
    createdAt: "2026-08-14T12:00:00Z"
  };
  const origSession = JSON.stringify(session);

  const doc = adaptStudyPackageToProcessedDocument(mockLessons[0], mockPackages[0], session);
  assert.strictEqual(doc.courseId, "course-1");
  assert.strictEqual(doc.lessonId, "les-1");
  assert.deepStrictEqual(doc.studySession, session);
  assert.strictEqual(JSON.stringify(session), origSession, "La sesión original no debe mutarse");
  console.log("[OK] Adaptador conserva metadatos inmutables de sesión.");

  console.log("\n=== TODAS LAS PRUEBAS DE ESTADO DE APRENDIZAJE PASARON CON ÉXITO ===");
}

runLearningStateTests();
