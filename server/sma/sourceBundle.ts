import crypto from "crypto";
import {
  Course,
  CourseKnowledge,
  CourseKnowledgeItem,
  CourseUnit,
  KnowledgeRelation,
  Lesson,
  SourceFragment,
  SourceMaterial
} from "../../src/types";
import { ICourseRepository } from "../persistence/courseRepository";

export const SMA_GENERATOR_VERSION = "2.0.0-master-methods";
// La generación del examen usa casos abiertos del SMA y no la variante MIL.
export const SMA_EXAM_GENERATOR_VERSION = "7.0.0-lab-copy-controlled-repair";
export const SMA_EVALUATOR_VERSION = "2.4.0-coverage-consistent-score";

export interface SmaSourceBundle {
  course: Course;
  unit: CourseUnit;
  lessons: Lesson[];
  materials: SourceMaterial[];
  fragments: SourceFragment[];
  courseKnowledge?: CourseKnowledge;
  guidanceKnowledgeItems: CourseKnowledgeItem[];
  relations: KnowledgeRelation[];
  sourceFingerprint: string;
  lessonAliases: Map<string, string>;
  fragmentAliases: Map<string, string>;
  knowledgeAliases: Map<string, string>;
  relationAliases: Map<string, string>;
}

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonicalStringify(record[key])}`).join(",")}}`;
}

function makeAliases<T extends { id: string }>(items: T[], prefix: string): Map<string, string> {
  return new Map(items.map((item, index) => [item.id, `${prefix}${String(index + 1).padStart(3, "0")}`]));
}

export async function loadSmaSourceBundle(
  repo: ICourseRepository,
  courseId: string,
  unitId: string
): Promise<SmaSourceBundle> {
  const [course, units, lessons, courseKnowledge, relations] = await Promise.all([
    repo.getCourse(courseId),
    repo.getUnits(courseId),
    repo.getLessons(courseId, unitId),
    repo.getCourseKnowledge(courseId),
    repo.getKnowledgeRelations(courseId)
  ]);

  const unit = units.find(candidate => candidate.id === unitId);
  if (!course) throw new Error("Curso no encontrado.");
  if (!unit) throw new Error("Unidad no encontrada.");
  if (lessons.length === 0) throw new Error("La unidad no tiene lecciones para evaluar.");

  const lessonMaterials = await Promise.all(lessons.map(async lesson => {
    const [materials, fragments] = await Promise.all([
      repo.getMaterialsForLesson(courseId, lesson.id),
      repo.getFragmentsForLesson(courseId, lesson.id)
    ]);
    return { materials, fragments };
  }));

  const materials = lessonMaterials.flatMap(value => value.materials);
  const fragments = lessonMaterials.flatMap(value => value.fragments);
  const readyMaterials = materials.filter(material => !material.status || material.status === "ready");
  if (materials.length === 0 || readyMaterials.length !== materials.length) {
    throw new Error("Todas las lecciones de la unidad deben tener material listo para preparar el examen.");
  }
  if (fragments.length === 0) {
    throw new Error("La unidad no tiene fragmentos originales para preparar el caso.");
  }

  const orderedLessons = [...lessons].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const orderedMaterials = [...materials].sort((a, b) => a.lessonId.localeCompare(b.lessonId) || a.id.localeCompare(b.id));
  const orderedFragments = [...fragments].sort((a, b) =>
    a.lessonId.localeCompare(b.lessonId) || a.order - b.order || a.id.localeCompare(b.id)
  );
  const lessonIds = new Set(orderedLessons.map(lesson => lesson.id));
  const guidanceKnowledgeItems = (courseKnowledge?.items || [])
    .filter(item => item.evidence.some(evidence => lessonIds.has(evidence.lessonId)))
    .sort((a, b) => a.id.localeCompare(b.id));
  const knowledgeIds = new Set(guidanceKnowledgeItems.map(item => item.id));
  const unitRelations = relations
    .filter(relation => knowledgeIds.has(relation.sourceItemId) && knowledgeIds.has(relation.targetItemId))
    .sort((a, b) => a.id.localeCompare(b.id));

  const sourceFingerprint = crypto.createHash("sha256").update(canonicalStringify({
    generatorVersion: SMA_GENERATOR_VERSION,
    courseId,
    unitId,
    lessons: orderedLessons.map(lesson => ({ id: lesson.id, title: lesson.title, order: lesson.order, summary: lesson.summary })),
    materials: orderedMaterials.map(material => ({
      id: material.id,
      lessonId: material.lessonId,
      contentHash: material.contentHash,
      textContent: material.textContent
    })),
    fragments: orderedFragments,
    guidanceKnowledgeItems,
    relations: unitRelations
  })).digest("hex");

  return {
    course,
    unit,
    lessons: orderedLessons,
    materials: orderedMaterials,
    fragments: orderedFragments,
    courseKnowledge,
    guidanceKnowledgeItems,
    relations: unitRelations,
    sourceFingerprint,
    lessonAliases: makeAliases(orderedLessons, "L"),
    fragmentAliases: makeAliases(orderedFragments, "F"),
    knowledgeAliases: makeAliases(guidanceKnowledgeItems, "K"),
    relationAliases: makeAliases(unitRelations, "R")
  };
}
