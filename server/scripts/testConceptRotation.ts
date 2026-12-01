import assert from "node:assert/strict";
import type {
  CourseKnowledge,
  StudyActivity,
  StudyActivityOutcome,
  StudyPackage,
  StudyPackageDeliveryState
} from "../../src/types";
import { selectRotatingStudySessionActivities } from "../study/conceptRotationDomain";
import { projectPracticeToMastery } from "../study/masteryDomain";
import { reconstructCourseSRS } from "../study/srsDomain";

const now = "2026-08-23T12:00:00.000Z";
const concepts = Array.from({ length: 10 }, (_, index) => `lesson-k-${index + 1}`);

const makeActivity = (kind: StudyActivity["kind"], conceptId: string, index: number): StudyActivity => {
  const base = {
    id: `${kind}-${conceptId}-${index}`,
    kind,
    tool: (kind === "flashcard" ? "flashcards" : kind === "quiz" ? "quiz" : "arcade") as StudyActivity["tool"],
    knowledgeItemIds: [conceptId],
    difficulty: "medium" as const
  };
  if (kind === "flashcard") return { ...base, kind, front: `¿Qué es ${conceptId}?`, back: `Explicación de ${conceptId}` } as StudyActivity;
  if (kind === "quiz") return { ...base, kind, question: `Pregunta ${conceptId}`, options: ["A", "B", "C", "D"], correctIndex: 0, explanation: "Porque sí", topic: "Prueba" } as StudyActivity;
  if (kind === "match") return { ...base, kind, term: conceptId, definition: `Definición de ${conceptId}` } as StudyActivity;
  if (kind === "speed") return { ...base, kind, statement: `Afirmación de ${conceptId}`, isTrue: true, explanation: "Explicación" } as StudyActivity;
  return { ...base, kind, sentenceWithBlank: `${conceptId} [BLANK]`, targetWord: conceptId, distractors: ["otra"], fullSentence: `${conceptId} es la respuesta` } as StudyActivity;
};

const activities = concepts.flatMap((conceptId, index) => [
  makeActivity("flashcard", conceptId, index),
  makeActivity("quiz", conceptId, index),
  makeActivity("match", conceptId, index),
  makeActivity("speed", conceptId, index),
  makeActivity("cloze", conceptId, index)
]);

const studyPackage = {
  id: "package-rotation-test",
  courseId: "course-rotation-test",
  lessonId: "lesson-rotation-test",
  generatorVersion: "test",
  provider: "openrouter",
  model: "test",
  sourceKnowledgeFingerprint: "test",
  status: "ready",
  guideEntries: concepts.map((id, index) => ({
    knowledgeItemId: id,
    title: id,
    explanation: `Explicación ${id}`,
    type: "concept",
    importance: index < 2 ? "critical" : "medium",
    scope: "general",
    sourceRefs: []
  })),
  activities,
  coverage: {
    totalKnowledgeItemIds: concepts,
    guideCoveredKnowledgeItemIds: concepts,
    practiceCoveredKnowledgeItemIds: concepts,
    practiceUncoveredKnowledgeItemIds: [],
    importantUncoveredKnowledgeItemIds: [],
    byKnowledgeItem: {},
    byTool: { flashcards: [], quiz: [], arcadeMatch: [], arcadeSpeed: [], arcadeCloze: [] }
  },
  generatedAt: now,
  updatedAt: now
} as unknown as StudyPackage;

const emptyDelivery = (): StudyPackageDeliveryState => ({
  packageId: studyPackage.id,
  lessonId: studyPackage.lessonId,
  sequence: 1,
  deliveredActivityIds: [],
  activityExposureCount: {},
  knowledgeExposureCount: {},
  updatedAt: now
});

const first = selectRotatingStudySessionActivities({ studyPackage, deliveryState: emptyDelivery() });
assert.equal(first.activeKnowledgeItemIds.length, 8, "La ventana inicial es de 8 conceptos.");
assert.equal(first.selectedActivities.filter(activity => activity.kind === "flashcard").length, 8, "Cada concepto inicial recibe su flashcard.");
assert.equal(first.selectedActivities.filter(activity => activity.kind === "quiz").length, 5, "La primera ronda conserva una cuota de Quiz.");
assert.equal(first.selectedActivities.filter(activity => activity.kind === "match").length, 4, "La primera ronda Arcade contiene cuatro parejas completas.");
assert.equal(first.selectedActivities.filter(activity => activity.kind === "speed").length, 4, "La primera ronda Arcade contiene cuatro desafíos de Velocidad.");
assert.equal(first.selectedActivities.filter(activity => activity.kind === "cloze").length, 4, "La primera ronda Arcade contiene cuatro desafíos de Matriz.");
assert.equal(first.selectedActivities.length, 25, "La sesión normal contiene 8 flashcards, 5 Quiz y 12 Arcade.");

const goodOutcomes: StudyActivityOutcome[] = ["lesson-k-1", "lesson-k-2"].map((conceptId, index) => ({
  idempotencyKey: `quiz-good-${conceptId}`,
  courseId: studyPackage.courseId,
  lessonId: studyPackage.lessonId,
  packageId: studyPackage.id,
  sessionId: "session-1",
  activityId: `quiz-${conceptId}-${index}`,
  kind: "quiz",
  lessonKnowledgeItemIds: [conceptId],
  status: "completed",
  score: 1,
  occurredAt: now
}));

const secondDelivery = emptyDelivery();
secondDelivery.sequence = 2;
const second = selectRotatingStudySessionActivities({
  studyPackage,
  deliveryState: secondDelivery,
  outcomes: goodOutcomes
});
assert.equal(second.activeKnowledgeItemIds.length, 8, "La ventana sigue teniendo 8 lugares.");
const secondKind = second.selectedActivities.find(
  activity => activity.knowledgeItemIds.includes("lesson-k-1") &&
    ["match", "speed", "cloze"].includes(activity.kind)
)?.kind;
assert.ok(
  secondKind === "match" || secondKind === "speed" || secondKind === "cloze",
  "Después de un buen resultado en Quiz, el mismo concepto rota a otro formato Arcade."
);

const twoFormatsOutcomes: StudyActivityOutcome[] = [
  ...goodOutcomes,
  ...["lesson-k-1", "lesson-k-2"].map((conceptId, index) => ({
    idempotencyKey: `match-good-${conceptId}`,
    courseId: studyPackage.courseId,
    lessonId: studyPackage.lessonId,
    packageId: studyPackage.id,
    sessionId: "session-2",
    activityId: `match-${conceptId}-${index}`,
    kind: "match" as const,
    lessonKnowledgeItemIds: [conceptId],
    status: "completed" as const,
    score: 1,
    occurredAt: "2026-08-23T12:01:00.000Z"
  }))
];
const thirdDelivery = emptyDelivery();
thirdDelivery.sequence = 3;
const third = selectRotatingStudySessionActivities({
  studyPackage,
  deliveryState: thirdDelivery,
  outcomes: twoFormatsOutcomes
});
assert(third.activeKnowledgeItemIds.includes("lesson-k-9"), "Al consolidar dos formatos, entra el siguiente concepto pendiente.");
assert.equal(
  third.selectedActivities.find(activity => activity.knowledgeItemIds.includes("lesson-k-1") && activity.kind !== "flashcard")?.kind,
  undefined,
  "Un concepto consolidado deja espacio para el siguiente bloque en lugar de repetirse en la misma sesión."
);

const courseKnowledge: CourseKnowledge = {
  courseId: studyPackage.courseId,
  updatedAt: now,
  items: concepts.slice(0, 2).map((id, index) => ({
    id: `course-${index + 1}`,
    courseId: studyPackage.courseId,
    type: "concept",
    title: id,
    explanation: `Explicación ${id}`,
    importance: "medium",
    scope: "general",
    evidence: [{ lessonId: studyPackage.lessonId, lessonKnowledgeItemId: id, sourceRefs: [] }]
  }))
};

const mastery = projectPracticeToMastery(courseKnowledge, [
  { ...goodOutcomes[0], idempotencyKey: "formative-k1", kind: "flashcard", activityId: "flashcard-lesson-k-1-0", score: 1 },
  goodOutcomes[0]
]);
assert.equal(mastery.snapshots[0].attemptCount, 1, "La flashcard no crea un intento de dominio.");
assert.equal(mastery.snapshots[0].completedCount, 1, "La comprobación evaluativa sí crea el resultado de dominio.");

const srs = reconstructCourseSRS(
  studyPackage.courseId,
  "default-profile",
  [
    { ...goodOutcomes[0], idempotencyKey: "formative-k1", kind: "flashcard", activityId: "flashcard-lesson-k-1-0", score: 1 },
    goodOutcomes[0]
  ],
  courseKnowledge,
  new Date(now)
);
assert.equal(srs.states.length, 1, "La flashcard no crea un estado SRS adicional.");
assert.equal(srs.states[0].lastOutcomeKey, goodOutcomes[0].idempotencyKey, "El SRS queda alimentado por el resultado evaluativo.");

console.log("[OK] Rotación, ventana de 8, separación Flashcards/SRS y liberación progresiva verificadas.");
