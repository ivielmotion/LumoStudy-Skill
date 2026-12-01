import type {
  CourseKnowledge,
  CourseKnowledgeItem,
  StudyPackage
} from "../../src/types";
import { isMasteryKnowledgeType } from "../knowledge/knowledgeRoles";
import {
  hasExplicitLearningDesign,
  isEssentialGuideEntry
} from "./studyLearningDesign";

export function getEssentialLessonKnowledgeItemIds(studyPackage?: StudyPackage): Set<string> {
  if (!studyPackage) return new Set<string>();
  return new Set(
    (studyPackage.guideEntries || [])
      .filter(isEssentialGuideEntry)
      .map(entry => entry.knowledgeItemId)
  );
}

export function packageHasExplicitLearningDesign(studyPackage?: StudyPackage): boolean {
  return Boolean(studyPackage && hasExplicitLearningDesign(studyPackage.guideEntries || []));
}

export function isCourseKnowledgeItemEssentialForLessons(
  item: CourseKnowledgeItem,
  packageByLessonId: Map<string, StudyPackage>,
  lessonIds?: Set<string>
): boolean {
  if (!isMasteryKnowledgeType(item.type)) return false;

  const relevantEvidence = (item.evidence || []).filter(evidence =>
    !lessonIds || lessonIds.has(evidence.lessonId)
  );
  if (relevantEvidence.length === 0) return false;

  return relevantEvidence.some(evidence => {
    const studyPackage = packageByLessonId.get(evidence.lessonId);
    if (!studyPackage || !packageHasExplicitLearningDesign(studyPackage)) {
      // Compatibilidad: una lección sin diseño nuevo conserva el comportamiento previo.
      return true;
    }
    return getEssentialLessonKnowledgeItemIds(studyPackage).has(evidence.lessonKnowledgeItemId);
  });
}

export function filterCourseKnowledgeToEssential(
  courseKnowledge: CourseKnowledge,
  studyPackages: StudyPackage[],
  lessonIds?: Set<string>
): CourseKnowledge {
  const packageByLessonId = new Map(
    studyPackages
      .filter(pkg => pkg.status === "ready")
      .map(pkg => [pkg.lessonId, pkg] as const)
  );
  return {
    ...courseKnowledge,
    items: courseKnowledge.items.filter(item =>
      isCourseKnowledgeItemEssentialForLessons(item, packageByLessonId, lessonIds)
    )
  };
}

export function splitCourseKnowledgeForLesson(
  relevantItems: CourseKnowledgeItem[],
  lessonId: string,
  studyPackage?: StudyPackage
): { essential: CourseKnowledgeItem[]; supporting: CourseKnowledgeItem[] } {
  if (!studyPackage || !packageHasExplicitLearningDesign(studyPackage)) {
    return {
      essential: relevantItems.filter(item => isMasteryKnowledgeType(item.type)),
      supporting: relevantItems.filter(item => !isMasteryKnowledgeType(item.type))
    };
  }

  const essentialLocalIds = getEssentialLessonKnowledgeItemIds(studyPackage);
  const essential: CourseKnowledgeItem[] = [];
  const supporting: CourseKnowledgeItem[] = [];
  for (const item of relevantItems) {
    const isEssentialHere = isMasteryKnowledgeType(item.type) && (item.evidence || []).some(evidence =>
      evidence.lessonId === lessonId && essentialLocalIds.has(evidence.lessonKnowledgeItemId)
    );
    (isEssentialHere ? essential : supporting).push(item);
  }
  return { essential, supporting };
}

