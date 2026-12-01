import {
  CourseUnit,
  Lesson,
  CourseKnowledge,
  CourseKnowledgeItem,
  ReviewPackage,
  ReviewSession,
  ProcessedDocument,
  KeyConcept,
  Flashcard,
  QuizQuestion,
  MatchPair,
  SpeedQuestion,
  ClozeItem
} from "./types";

function isSupportKnowledgeType(type: CourseKnowledgeItem["type"]): boolean {
  return type === "example" || type === "case_study";
}

/** Adaptación cliente sin importar módulos del servidor al navegador. */
function getCourseKnowledgeItemsForUnit(
  unitLessons: Lesson[],
  courseKnowledge?: CourseKnowledge,
  options: { includeSupport?: boolean } = {}
): CourseKnowledgeItem[] {
  const lessonIds = new Set(unitLessons.map(lesson => lesson.id));
  const includeSupport = options.includeSupport === true;
  const keepItem = (item: CourseKnowledgeItem) => includeSupport || !isSupportKnowledgeType(item.type);

  if (courseKnowledge?.items?.length) {
    const matched = courseKnowledge.items.filter(item =>
      keepItem(item) && item.evidence?.some(evidence => lessonIds.has(evidence.lessonId))
    );
    if (matched.length > 0) return matched;
  }

  const extractedItems: CourseKnowledgeItem[] = [];
  const itemByTitle = new Map<string, CourseKnowledgeItem>();
  for (const lesson of unitLessons) {
    for (const rawItem of lesson.knowledgeItems || []) {
      if (!includeSupport && isSupportKnowledgeType(rawItem.type)) continue;
      const title = rawItem.title?.trim();
      if (!title) continue;
      const normalizedTitle = title.toLowerCase();
      const existing = itemByTitle.get(normalizedTitle);
      if (existing) {
        if (!existing.evidence.some(evidence => evidence.lessonId === lesson.id)) {
          existing.evidence.push({
            lessonId: lesson.id,
            lessonKnowledgeItemId: rawItem.id,
            sourceRefs: rawItem.sourceRefs || [],
            sourceQuote: rawItem.sourceQuote || ""
          });
        }
        continue;
      }

      const newItem: CourseKnowledgeItem = {
        id: rawItem.id || `cki-${lesson.id}-${extractedItems.length + 1}`,
        courseId: courseKnowledge?.courseId || "course-default",
        title,
        explanation: rawItem.explanation || "",
        importance: rawItem.importance,
        type: rawItem.type,
        scope: rawItem.scope || "domain_specific",
        evidence: [{
          lessonId: lesson.id,
          lessonKnowledgeItemId: rawItem.id,
          sourceRefs: rawItem.sourceRefs || [],
          sourceQuote: rawItem.sourceQuote || ""
        }]
      };
      itemByTitle.set(normalizedTitle, newItem);
      extractedItems.push(newItem);
    }
  }
  return extractedItems;
}

function mapImportance(importance: "critical" | "high" | "medium" | "low"): "alta" | "media" | "normal" {
  switch (importance) {
    case "critical":
    case "high":
      return "alta";
    case "medium":
      return "media";
    case "low":
    default:
      return "normal";
  }
}

function mapDifficulty(difficulty: "easy" | "medium" | "hard"): "fácil" | "medio" | "difícil" {
  switch (difficulty) {
    case "easy":
      return "fácil";
    case "medium":
      return "medio";
    case "hard":
    default:
      return "difícil";
  }
}

/**
 * Extrae y mapea los conceptos clave de la unidad con lecciones de origen, deduplicación y orden de importancia.
 */
export function getUnitKeyConcepts(
  unitLessons: Lesson[],
  courseKnowledge?: CourseKnowledge,
  relations: import("./types").KnowledgeRelation[] = []
): KeyConcept[] {
  const unitCourseItems = getCourseKnowledgeItemsForUnit(unitLessons, courseKnowledge, { includeSupport: true });
  const lessonTitleMap = new Map<string, string>();
  unitLessons.forEach((l, idx) => {
    lessonTitleMap.set(l.id, l.title || `Lección ${idx + 1}`);
  });

  const supportByTarget = new Map<string, KeyConcept["supportingItems"]>();
  relations
    .filter(relation => relation.relationType === "illustrates")
    .forEach(relation => {
      const support = unitCourseItems.find(item => item.id === relation.sourceItemId);
      const target = unitCourseItems.find(item => item.id === relation.targetItemId);
      if (!support || !target || !isSupportKnowledgeType(support.type) || isSupportKnowledgeType(target.type)) return;
      const current = supportByTarget.get(target.id) || [];
      current.push({ id: support.id, term: support.title, definition: support.explanation, category: support.type });
      supportByTarget.set(target.id, current);
    });

  const concepts: KeyConcept[] = unitCourseItems.map(item => {
    const isSupport = isSupportKnowledgeType(item.type);
    const sourceLessonIds = (item.evidence || []).map(ev => ev.lessonId);
    const uniqueLessonIds = Array.from(new Set(sourceLessonIds));
    const sourceLessonTitles = uniqueLessonIds
      .map(id => lessonTitleMap.get(id))
      .filter((title): title is string => Boolean(title));

    return {
      id: `concept-${item.id}`,
      term: item.title,
      definition: item.explanation,
      importance: mapImportance(item.importance),
      category: item.type || 'Concepto',
      knowledgeItemIds: [item.id],
      isSupport,
      supportTargetKnowledgeItemIds: isSupport
        ? relations.filter(relation => relation.relationType === "illustrates" && relation.sourceItemId === item.id).map(relation => relation.targetItemId)
        : undefined,
      supportingItems: !isSupport ? supportByTarget.get(item.id) : undefined,
      sourceLessonIds: uniqueLessonIds.length > 0 ? uniqueLessonIds : undefined,
      sourceLessonTitles: sourceLessonTitles.length > 0 ? sourceLessonTitles : undefined,
      sourceQuote: item.evidence?.[0]?.sourceQuote || undefined
    };
  });

  const importanceWeight = { alta: 3, media: 2, normal: 1 };
  return concepts.sort((a, b) => {
    const weightDiff = (importanceWeight[b.importance] || 0) - (importanceWeight[a.importance] || 0);
    if (weightDiff !== 0) return weightDiff;
    return a.term.localeCompare(b.term);
  });
}

/**
 * Adaptador para convertir Unit + ReviewPackage + ReviewSession en un ProcessedDocument compatible con la UI
 */
export function adaptReviewPackageToProcessedDocument(
  unit: CourseUnit,
  unitLessons: Lesson[],
  courseKnowledge: CourseKnowledge | undefined,
  reviewPackage: ReviewPackage,
  session: ReviewSession
): ProcessedDocument {
  if (session.packageId && session.packageId !== reviewPackage.id) {
    throw new Error(`La sesión '${session.id}' pertenece al paquete '${session.packageId}', no al paquete activo '${reviewPackage.id}'.`);
  }

  const reviewedItemIds = new Set(reviewPackage.coverage.totalCourseKnowledgeItemIds || []);
  const reviewedCourseKnowledge = courseKnowledge
    ? { ...courseKnowledge, items: courseKnowledge.items.filter(item => reviewedItemIds.has(item.id)) }
    : undefined;
  const keyConcepts = getUnitKeyConcepts(unitLessons, reviewedCourseKnowledge);
  const unitCourseItems = getCourseKnowledgeItemsForUnit(unitLessons, reviewedCourseKnowledge);

  const typeMap: Record<string, string> = {};
  unitCourseItems.forEach(item => {
    typeMap[item.id] = item.type;
  });

  const activityMap = new Map(reviewPackage.activities.map(act => [act.id, act]));

  const flashcards: Flashcard[] = [];
  const quizQuestions: QuizQuestion[] = [];
  const matchPairs: MatchPair[] = [];
  const speedQuestions: SpeedQuestion[] = [];
  const clozeItems: ClozeItem[] = [];

  session.activityIds.forEach(id => {
    const act = activityMap.get(id);
    if (!act) {
      throw new Error(`Actividad de sesión de repaso no encontrada en el paquete: ${id}`);
    }

    switch (act.kind) {
      case "flashcard":
        flashcards.push({
          id: act.id,
          front: act.front,
          back: act.back,
          hint: act.hint,
          mnemonic: act.mnemonic,
          category: act.courseKnowledgeItemIds.length > 0 ? (typeMap[act.courseKnowledgeItemIds[0]] || "General") : "General",
          difficulty: mapDifficulty(act.difficulty),
          knowledgeItemIds: act.courseKnowledgeItemIds
        });
        break;

      case "quiz":
        quizQuestions.push({
          id: act.id,
          question: act.question,
          options: act.options,
          correctIndex: act.correctIndex,
          explanation: act.explanation,
          topic: act.topic || "Repaso de Unidad",
          knowledgeItemIds: act.courseKnowledgeItemIds
        });
        break;

      case "match":
        matchPairs.push({
          id: act.id,
          term: act.term,
          definition: act.definition,
          knowledgeItemIds: act.courseKnowledgeItemIds
        });
        break;

      case "speed":
        speedQuestions.push({
          id: act.id,
          statement: act.statement,
          isTrue: act.isTrue,
          explanation: act.explanation,
          knowledgeItemIds: act.courseKnowledgeItemIds
        });
        break;

      case "cloze":
        clozeItems.push({
          id: act.id,
          sentenceWithBlank: act.sentenceWithBlank,
          targetWord: act.targetWord,
          distractors: act.distractors,
          fullSentence: act.fullSentence,
          knowledgeItemIds: act.courseKnowledgeItemIds
        });
        break;
    }
  });

  const allFlashcardsCount = reviewPackage.activities.filter(a => a.kind === "flashcard").length;
  const allQuizzesCount = reviewPackage.activities.filter(a => a.kind === "quiz").length;
  const allArcadeCount = reviewPackage.activities.filter(a => ["match", "speed", "cloze"].includes(a.kind)).length;

  const totalWords = unitLessons.reduce((acc, l) => {
    const materialWords = (l.materials || []).reduce(
      (total, material) => total + (material.wordCount || 0),
      0
    );
    return acc + (materialWords || (l.summary ? l.summary.split(/\s+/).length : 0));
  }, 0);
  const estimatedReadingMinutes = Math.max(1, Math.ceil(totalWords / 200));

  return {
    id: unit.id,
    title: `Repaso: ${unit.title}`,
    summary: `Repaso integrador de la unidad "${unit.title}", integrando conocimientos de ${unitLessons.length} lecciones.`,
    subject: "Repaso de Unidad",
    estimatedReadingMinutes,
    wordCount: totalWords,
    chunks: unitLessons.map(l => ({
      id: `chunk-lesson-${l.id}`,
      section: l.title,
      text: l.summary || ""
    })),
    keyConcepts,
    flashcards,
    quizQuestions,
    matchPairs,
    speedQuestions,
    clozeItems,
    uploadedAt: reviewPackage.generatedAt,
    fileName: `Repaso - ${unit.title}`,
    scope: 'unit',
    unitId: unit.id,
    packageId: reviewPackage.id,
    sessionId: session.id,
    courseId: unit.courseId,
    bankStats: {
      totalFlashcards: allFlashcardsCount,
      totalQuizzes: allQuizzesCount,
      totalArcade: allArcadeCount,
      totalActivities: reviewPackage.activities.length
    },
    sessionStats: {
      sessionFlashcards: flashcards.length,
      sessionQuizzes: quizQuestions.length,
      sessionArcade: matchPairs.length + speedQuestions.length + clozeItems.length,
      sessionActivities: session.activityIds.length,
      sequence: session.sequence
    }
  };
}
