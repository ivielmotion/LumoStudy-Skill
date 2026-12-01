import type {
  CourseKnowledgeItem,
  KnowledgeItem,
  KnowledgeRelation
} from "../../src/types";

/**
 * Ejemplos y casos ayudan a comprender, pero no son objetivos de dominio por
 * defecto. El SRS se reserva para conocimientos que el estudiante debe
 * aprender directamente.
 */
export function isSupportKnowledgeType(type: KnowledgeItem["type"]): boolean {
  return type === "example" || type === "case_study";
}

export function isMasteryKnowledgeType(type: KnowledgeItem["type"]): boolean {
  return !isSupportKnowledgeType(type);
}

export function getMasteryKnowledgeItems<T extends { type: KnowledgeItem["type"] }>(
  items: T[]
): T[] {
  return items.filter(item => isMasteryKnowledgeType(item.type));
}

export function getSupportKnowledgeItems<T extends { type: KnowledgeItem["type"] }>(
  items: T[]
): T[] {
  return items.filter(item => isSupportKnowledgeType(item.type));
}

/**
 * Devuelve, para una lección, qué conocimientos principales explica cada
 * ejemplo/caso según las relaciones canónicas ya guardadas en el curso.
 * Las relaciones de otra lección no se usan para evitar mezclar alcances.
 */
export function buildLessonSupportTargetMap(
  lessonId: string,
  lessonKnowledgeItems: KnowledgeItem[],
  courseKnowledgeItems: CourseKnowledgeItem[] = [],
  relations: KnowledgeRelation[] = []
): Map<string, string[]> {
  const localToCourse = new Map<string, string>();
  for (const item of courseKnowledgeItems) {
    for (const evidence of item.evidence || []) {
      if (evidence.lessonId === lessonId) {
        localToCourse.set(evidence.lessonKnowledgeItemId, item.id);
      }
    }
  }

  const courseToLocal = new Map<string, string[]>();
  for (const [localId, courseId] of localToCourse.entries()) {
    const current = courseToLocal.get(courseId) || [];
    current.push(localId);
    courseToLocal.set(courseId, current);
  }

  const supportIds = new Set(
    lessonKnowledgeItems
      .filter(item => isSupportKnowledgeType(item.type))
      .map(item => item.id)
  );
  const result = new Map<string, Set<string>>();

  for (const relation of relations) {
    if (relation.relationType !== "illustrates") continue;
    const localSourceIds = courseToLocal.get(relation.sourceItemId) || [];
    const localTargetIds = courseToLocal.get(relation.targetItemId) || [];
    for (const localSourceId of localSourceIds) {
      if (!supportIds.has(localSourceId)) continue;
      const targets = result.get(localSourceId) || new Set<string>();
      localTargetIds.forEach(targetId => targets.add(targetId));
      result.set(localSourceId, targets);
    }
  }

  return new Map(
    Array.from(result.entries())
      .map(([sourceId, targetIds]) => [sourceId, Array.from(targetIds).sort()] as const)
      .sort(([a], [b]) => a.localeCompare(b))
  );
}

/** Convierte IDs canónicos de apoyo en los objetivos SRS que representan. */
export function resolveSupportCourseKnowledgeIds(
  itemIds: string[],
  courseKnowledgeItems: CourseKnowledgeItem[],
  relations: KnowledgeRelation[] = []
): string[] {
  const itemById = new Map(courseKnowledgeItems.map(item => [item.id, item]));
  const illustratedBy = new Map<string, string[]>();
  for (const relation of relations) {
    if (relation.relationType !== "illustrates") continue;
    const targets = illustratedBy.get(relation.sourceItemId) || [];
    targets.push(relation.targetItemId);
    illustratedBy.set(relation.sourceItemId, targets);
  }

  const resolved = new Set<string>();
  for (const itemId of itemIds) {
    const item = itemById.get(itemId);
    if (!item) continue;
    if (isMasteryKnowledgeType(item.type)) {
      resolved.add(item.id);
      continue;
    }
    for (const targetId of illustratedBy.get(item.id) || []) {
      const target = itemById.get(targetId);
      if (target && isMasteryKnowledgeType(target.type)) {
        resolved.add(target.id);
      }
    }
  }

  return Array.from(resolved).sort();
}
