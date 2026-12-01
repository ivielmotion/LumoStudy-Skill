import type { TutorStudyContext } from "../../src/types";
import { normalizeForCoverage } from "../knowledge/lessonDocumentPipeline";

function relevantItems<T extends { id: string; title: string; explanation: string }>(items: T[], question: string, limit: number) {
  const words = [...new Set(normalizeForCoverage(question).split(/\s+/).filter(word => word.length >= 4))];
  return items.map((item, index) => {
    const title = new Set(normalizeForCoverage(item.title).split(/\s+/));
    const explanation = new Set(normalizeForCoverage(item.explanation).split(/\s+/));
    return { item, index, score: words.reduce((total, word) => total + (title.has(word) ? 3 : 0) + (explanation.has(word) ? 1 : 0), 0) };
  }).sort((a, b) => b.score - a.score || a.index - b.index).slice(0, limit).map(({ item }) => item);
}

export function compactTutorStudyContext(context: TutorStudyContext, userMessage = "") {
  const knowledgeItems = relevantItems(context.knowledgeItems, userMessage, 8).map(item => ({
    id: item.id, title: item.title.slice(0, 150), explanation: item.explanation.slice(0, 500),
    importance: item.importance, scope: item.scope, isWeak: item.mastery.isWeak
  }));
  const supportingItems = relevantItems(context.supportingItems, userMessage, 3).map(item => ({
    id: item.id, title: item.title.slice(0, 150), explanation: item.explanation.slice(0, 400), scope: item.scope
  }));
  const relevantIds = new Set([...knowledgeItems, ...supportingItems].map(item => item.id));
  const practice = context.practice.lessons.find(lesson => lesson.lessonId === context.lesson.id);
  const pack = context.currentPackage;
  const session = context.currentSession;

  return {
    course: { title: context.course.title.slice(0, 180) },
    unit: { title: context.unit.title.slice(0, 180) },
    lesson: { title: context.lesson.title.slice(0, 180), summary: context.lesson.summary.slice(0, 350) },
    knowledgeItems,
    supportingItems,
    relations: context.relations.filter(relation =>
      relevantIds.has(relation.sourceItemId) && relevantIds.has(relation.targetItemId)
    ).slice(0, 8).map(relation => ({
      id: relation.id, sourceItemId: relation.sourceItemId, targetItemId: relation.targetItemId,
      relationType: relation.relationType, description: relation.description.slice(0, 160)
    })),
    practice: {
      lesson: practice ? { lessonId: practice.lessonId, attemptCount: practice.attemptCount, scoreAverage: practice.scoreAverage } : null,
      weakKnowledgeItemIds: context.practice.metrics.weakCourseKnowledgeItemIds.filter(id => relevantIds.has(id))
    },
    currentPackage: pack ? { activityCount: pack.activities.length } : undefined,
    currentSession: session ? { activityCount: session.activityIds.length } : undefined
  };
}
