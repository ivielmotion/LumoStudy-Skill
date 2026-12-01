import "dotenv/config";
import { getCourseRepository } from "../persistence/persistenceGateway";
import { getAIProvider } from "../knowledge/lessonAnalyzer";
import { buildLessonSupportTargetMap } from "../knowledge/knowledgeRoles";
import { generateStudyLearningDesign } from "../study/studyLearningDesign";

async function run() {
  const courseId = process.argv[2];
  const lessonId = process.argv[3];
  if (!courseId || !lessonId) {
    throw new Error("Uso: tsx evaluateStudyLearningDesignReal.ts <courseId> <lessonId>");
  }

  const repo = getCourseRepository();
  const [lesson, courseKnowledge, relations] = await Promise.all([
    repo.getLesson(courseId, lessonId),
    repo.getCourseKnowledge(courseId),
    repo.getKnowledgeRelations(courseId)
  ]);
  if (!lesson) throw new Error("Lección no encontrada.");
  const contextItems = (courseKnowledge?.items || []).filter(item =>
    item.evidence.some(evidence => evidence.lessonId === lessonId)
  );
  const contextIds = new Set(contextItems.map(item => item.id));
  const contextRelations = relations.filter(relation =>
    relation.originLessonId === lessonId ||
    contextIds.has(relation.sourceItemId) ||
    contextIds.has(relation.targetItemId)
  );
  const supportTargets = buildLessonSupportTargetMap(
    lessonId,
    lesson.knowledgeItems || [],
    contextItems,
    contextRelations
  );
  const result = await generateStudyLearningDesign(
    getAIProvider(),
    lesson.knowledgeItems || [],
    supportTargets
  );
  if (!result.design) {
    throw new Error(result.errors.join(" | "));
  }

  const itemById = new Map((lesson.knowledgeItems || []).map(item => [item.id, item]));
  const groups = new Map<string, { title: string; order: number; essential: string[]; components: string[]; support: string[] }>();
  for (const item of lesson.knowledgeItems || []) {
    const assignment = result.design.groupByKnowledgeItemId[item.id];
    const group = groups.get(assignment.id) || {
      title: assignment.title,
      order: assignment.order,
      essential: [],
      components: [],
      support: []
    };
    group[result.design.roleByKnowledgeItemId[item.id] === "essential"
      ? "essential"
      : result.design.roleByKnowledgeItemId[item.id] === "component"
      ? "components"
      : "support"].push(item.title);
    groups.set(assignment.id, group);
  }

  console.log(JSON.stringify({
    total: lesson.knowledgeItems?.length || 0,
    essential: result.design.essentialKnowledgeItemIds.length,
    components: result.design.componentKnowledgeItemIds.length,
    support: result.design.supportKnowledgeItemIds.length,
    essentialTitles: result.design.essentialKnowledgeItemIds.map(id => itemById.get(id)?.title),
    groups: Array.from(groups.values()).sort((a, b) => a.order - b.order)
  }, null, 2));
}

run().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

