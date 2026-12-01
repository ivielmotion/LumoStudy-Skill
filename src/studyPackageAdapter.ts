import {
  Lesson,
  StudyPackage,
  StudySession,
  ProcessedDocument,
  KeyConcept,
  Flashcard,
  QuizQuestion,
  MatchPair,
  SpeedQuestion,
  ClozeItem
} from "./types";

function isSupportEntryType(type: StudyPackage["guideEntries"][number]["type"]): boolean {
  return type === "example" || type === "case_study";
}

function isEssentialGuideEntry(entry: StudyPackage["guideEntries"][number]): boolean {
  if (entry.learningRole) return entry.learningRole === "essential";
  return entry.isSupport !== true && !isSupportEntryType(entry.type);
}

function hasExplicitLearningDesign(entries: StudyPackage["guideEntries"]): boolean {
  return entries.some(entry => entry.learningRole !== undefined);
}

/**
 * Mapea la importancia del StudyPackage al tipo de importancia de KeyConcept en la UI
 */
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

/**
 * Mapea la dificultad de StudyActivity al tipo de dificultad en Flashcard en la UI
 */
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
 * Adaptador puro para convertir Lesson + StudyPackage + StudySession en un ProcessedDocument compatible con la UI
 */
export function adaptStudyPackageToProcessedDocument(
  lesson: Lesson,
  studyPackage: StudyPackage,
  session: StudySession
): ProcessedDocument {
  // 1. Mapear guideEntries a keyConcepts
  const guideEntries = studyPackage.guideEntries || [];
  const hasLearningDesign = hasExplicitLearningDesign(guideEntries);
  const essentialIds = new Set(guideEntries.filter(isEssentialGuideEntry).map(entry => entry.knowledgeItemId));
  const linkedEntries = new Set<string>();
  const supportByTarget = new Map<string, KeyConcept["supportingItems"]>();
  guideEntries.forEach(entry => {
    const isDependent = hasLearningDesign
      ? !isEssentialGuideEntry(entry)
      : entry.isSupport === true || isSupportEntryType(entry.type);
    if (!isDependent) return;
    const support = {
      id: entry.knowledgeItemId,
      term: entry.title,
      definition: entry.explanation,
      category: entry.type,
      learningRole: entry.learningRole === "component" ? "component" as const : "support" as const
    };
    const targetIds = entry.masteryTargetKnowledgeItemIds || entry.supportTargetKnowledgeItemIds || [];
    targetIds.forEach(targetId => {
      if (hasLearningDesign && !essentialIds.has(targetId)) return;
      const current = supportByTarget.get(targetId) || [];
      current.push(support);
      supportByTarget.set(targetId, current);
      linkedEntries.add(entry.knowledgeItemId);
    });
  });

  const visibleGuideEntries = hasLearningDesign
    ? guideEntries.filter(entry => essentialIds.has(entry.knowledgeItemId) || !linkedEntries.has(entry.knowledgeItemId))
    : guideEntries;
  const keyConcepts: KeyConcept[] = visibleGuideEntries.map(entry => {
    const isSupport = hasLearningDesign
      ? !essentialIds.has(entry.knowledgeItemId)
      : entry.isSupport === true || isSupportEntryType(entry.type);
    return {
      id: `concept-${entry.knowledgeItemId}`,
      term: entry.title,
      definition: entry.explanation,
      importance: mapImportance(entry.importance),
      category: entry.type,
      knowledgeItemIds: [entry.knowledgeItemId],
      isSupport,
      supportTargetKnowledgeItemIds: isSupport ? (entry.supportTargetKnowledgeItemIds || []) : undefined,
      supportingItems: !isSupport ? supportByTarget.get(entry.knowledgeItemId) : undefined
    };
  });

  // Mapear tipos de conocimiento para obtener categorías de flashcards
  const typeMap: Record<string, string> = {};
  guideEntries.forEach(entry => {
    typeMap[entry.knowledgeItemId] = entry.type;
  });

  // 2. Filtrar y ordenar las actividades según la sesión
  const activityMap = new Map(studyPackage.activities.map(act => [act.id, act]));
  
  const flashcards: Flashcard[] = [];
  const quizQuestions: QuizQuestion[] = [];
  const matchPairs: MatchPair[] = [];
  const speedQuestions: SpeedQuestion[] = [];
  const clozeItems: ClozeItem[] = [];

  session.activityIds.forEach(id => {
    const act = activityMap.get(id);
    if (!act) {
      throw new Error(`Actividad de sesión no encontrada en el paquete: ${id}`);
    }

    switch (act.kind) {
      case "flashcard":
        const firstKId = act.knowledgeItemIds[0];
        const category = firstKId ? (typeMap[firstKId] || "General") : "General";
        flashcards.push({
          id: act.id,
          front: act.front,
          back: act.back,
          hint: act.hint,
          mnemonic: act.mnemonic,
          category,
          difficulty: mapDifficulty(act.difficulty),
          knowledgeItemIds: act.knowledgeItemIds
        });
        break;

      case "quiz":
        quizQuestions.push({
          id: act.id,
          question: act.question,
          options: act.options,
          correctIndex: act.correctIndex,
          explanation: act.explanation,
          topic: act.topic,
          knowledgeItemIds: act.knowledgeItemIds
        });
        break;

      case "match":
        matchPairs.push({
          id: act.id,
          term: act.term,
          definition: act.definition,
          knowledgeItemIds: act.knowledgeItemIds
        });
        break;

      case "speed":
        speedQuestions.push({
          id: act.id,
          statement: act.statement,
          isTrue: act.isTrue,
          explanation: act.explanation,
          knowledgeItemIds: act.knowledgeItemIds
        });
        break;

      case "cloze":
        clozeItems.push({
          id: act.id,
          sentenceWithBlank: act.sentenceWithBlank,
          targetWord: act.targetWord,
          distractors: act.distractors,
          fullSentence: act.fullSentence,
          knowledgeItemIds: act.knowledgeItemIds
        });
        break;
    }
  });

  const summary = lesson.summary || "";
  const materialWordCount = (lesson.materials || []).reduce(
    (total, material) => total + (material.wordCount || 0),
    0
  );
  const wordCount = materialWordCount || summary.split(/\s+/).filter(Boolean).length;
  const estimatedReadingMinutes = Math.max(1, Math.ceil(wordCount / 200));

  return {
    id: lesson.id,
    title: lesson.title,
    summary,
    subject: "General",
    estimatedReadingMinutes,
    wordCount,
    chunks: [
      { id: `summary-chunk-${lesson.id}`, section: "Resumen", text: summary }
    ],
    keyConcepts,
    flashcards,
    quizQuestions,
    matchPairs,
    speedQuestions,
    clozeItems,
    uploadedAt: studyPackage.generatedAt,
    fileName: `leccion-${lesson.id}`,
    packageId: studyPackage.id,
    sessionId: session.id,
    courseId: studyPackage.courseId,
    lessonId: lesson.id,
    studySession: { ...session },
    bankStats: {
      totalFlashcards: (studyPackage.activities || []).filter(a => a.kind === "flashcard").length,
      totalQuizzes: (studyPackage.activities || []).filter(a => a.kind === "quiz").length,
      totalArcade: (studyPackage.activities || []).filter(a => ["match", "speed", "cloze"].includes(a.kind)).length,
      totalActivities: (studyPackage.activities || []).length
    },
    sessionStats: {
      sessionFlashcards: flashcards.length,
      sessionQuizzes: quizQuestions.length,
      sessionArcade: matchPairs.length + speedQuestions.length + clozeItems.length,
      sessionActivities: flashcards.length + quizQuestions.length + matchPairs.length + speedQuestions.length + clozeItems.length,
      sequence: session.sequence || 1
    }
  };
}

/**
 * Permite mostrar la guía mientras se guarda la sesión de práctica. La sesión
 * real se solicita en segundo plano y es la única que se usa para responder
 * actividades y guardar progreso.
 */
export function adaptStudyPackageGuideToProcessedDocument(
  lesson: Lesson,
  studyPackage: StudyPackage
): ProcessedDocument {
  const previewSession: StudySession = {
    id: `preview-${studyPackage.id}`,
    packageId: studyPackage.id,
    sequence: 0,
    activityIds: [],
    selectedKnowledgeItemIds: [],
    uncoveredKnowledgeItemIds: studyPackage.coverage.practiceUncoveredKnowledgeItemIds,
    createdAt: studyPackage.generatedAt
  };

  return adaptStudyPackageToProcessedDocument(lesson, studyPackage, previewSession);
}
