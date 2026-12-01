import assert from "node:assert/strict";
import {
  CourseKnowledge,
  KnowledgeRelation,
  StudyActivityOutcome
} from "../../src/types";
import {
  buildSRSSummary,
  mapOutcomeToCourseKnowledgeItemIds,
  reconstructCourseSRS
} from "../study/srsDomain";
import { projectPracticeToMastery } from "../study/masteryDomain";
import { applyCourseKnowledgeConsolidation } from "../knowledge/courseKnowledgeEngine";

const courseId = "course-support-test";
const lessonId = "lesson-support-test";
const concept = {
  id: "cki-concept",
  courseId,
  type: "concept" as const,
  title: "Concepto principal",
  explanation: "La explicación principal.",
  importance: "high" as const,
  scope: "general" as const,
  evidence: [{ lessonId, lessonKnowledgeItemId: "ki-concept", sourceRefs: ["fragment-1"] }]
};
const example = {
  id: "cki-example",
  courseId,
  type: "example" as const,
  title: "Caso de apoyo",
  explanation: "Una situación que muestra el concepto.",
  importance: "low" as const,
  scope: "case_specific" as const,
  evidence: [{ lessonId, lessonKnowledgeItemId: "ki-example", sourceRefs: ["fragment-2"] }]
};
const courseKnowledge: CourseKnowledge = {
  courseId,
  updatedAt: "2026-08-22T00:00:00.000Z",
  items: [concept, example]
};
const illustrates: KnowledgeRelation = {
  id: "relation-example-concept",
  courseId,
  sourceItemId: example.id,
  targetItemId: concept.id,
  relationType: "illustrates",
  description: "El caso de apoyo ilustra el concepto principal.",
  originLessonId: lessonId,
  originKnowledgeItemId: "ki-example"
};
const outcome: StudyActivityOutcome = {
  idempotencyKey: "outcome-example-1",
  courseId,
  lessonId,
  packageId: "package-1",
  sessionId: "session-1",
  activityId: "activity-1",
  kind: "quiz",
  lessonKnowledgeItemIds: ["ki-example"],
  status: "completed",
  score: 1,
  occurredAt: "2026-08-22T10:00:00.000Z"
};

assert.deepEqual(
  mapOutcomeToCourseKnowledgeItemIds(outcome, courseKnowledge, [illustrates]),
  [concept.id],
  "Un resultado del ejemplo se atribuye al concepto principal relacionado."
);
assert.deepEqual(
  mapOutcomeToCourseKnowledgeItemIds(outcome, courseKnowledge, []),
  [],
  "Un ejemplo sin relación no crea tarjeta ni progreso SRS propio."
);

const reconstructed = reconstructCourseSRS(
  courseId,
  "default-profile",
  [outcome],
  courseKnowledge,
  new Date("2026-08-22T10:00:00.000Z"),
  [illustrates]
);
assert.equal(reconstructed.states.length, 1);
assert.equal(reconstructed.states[0].courseKnowledgeItemId, concept.id);
assert.equal(reconstructed.summary.totalConcepts, 1);
assert.equal(reconstructed.summary.items.some(item => item.courseKnowledgeItemId === example.id), false);

const summaryWithLegacySupportState = buildSRSSummary(
  courseId,
  "default-profile",
  [
    {
      ...reconstructed.states[0],
      courseKnowledgeItemId: example.id
    },
    reconstructed.states[0]
  ],
  courseKnowledge,
  new Date("2026-08-22T10:00:00.000Z")
);
assert.equal(summaryWithLegacySupportState.totalConcepts, 1);
assert.equal(summaryWithLegacySupportState.items.some(item => item.courseKnowledgeItemId === example.id), false);

const mastery = projectPracticeToMastery(courseKnowledge, [outcome], [illustrates]);
assert.equal(mastery.snapshots.length, 1);
assert.equal(mastery.snapshots[0].courseKnowledgeItemId, concept.id);

const consolidated = applyCourseKnowledgeConsolidation(
  courseId,
  lessonId,
  [
    {
      id: "ki-concept",
      type: "concept",
      title: concept.title,
      explanation: concept.explanation,
      importance: concept.importance,
      scope: concept.scope,
      sourceRefs: ["fragment-1"]
    },
    {
      id: "ki-example",
      type: "example",
      title: example.title,
      explanation: example.explanation,
      importance: example.importance,
      scope: example.scope,
      sourceRefs: ["fragment-2"],
      exampleOfKnowledgeItemIds: ["ki-concept"]
    }
  ],
  { courseId, updatedAt: "2026-08-22T00:00:00.000Z", items: [] },
  [],
  {
    decisions: [
      { incomingItemId: "ki-concept", action: "new", duplicateOfItemId: "", relations: [] },
      { incomingItemId: "ki-example", action: "new", duplicateOfItemId: "", relations: [] }
    ]
  }
);
assert.equal(consolidated.relations.filter(relation => relation.relationType === "illustrates").length, 1);

console.log("[OK] Ejemplos/casos quedan como apoyo, transfieren su resultado al concepto relacionado y nunca crean tarjetas SRS propias.");
