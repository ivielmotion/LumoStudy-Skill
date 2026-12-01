import type { SupabaseClient } from "@supabase/supabase-js";
import type { KnowledgeItem, KnowledgeRelation, CourseKnowledge } from "../../src/types";

type PendingKnowledge = { lessonId: string; items: KnowledgeItem[] };
type LessonReference = { lessonId: string; id: string };

export async function validateCourseKnowledgeReferences(
  db: SupabaseClient,
  courseKnowledge: CourseKnowledge,
  relations: KnowledgeRelation[],
  pending?: PendingKnowledge
) {
  const { courseId, items } = courseKnowledge;
  if (!Array.isArray(items) || !Array.isArray(relations) || (pending && !Array.isArray(pending.items))) {
    throw new Error("Datos inválidos: conocimiento y relaciones deben ser arrays.");
  }

  const lessons = new Set<string>();
  const knowledge = new Map<string, LessonReference>();
  const fragments = new Map<string, LessonReference>();
  const reference = (lessonId: string, id: string): LessonReference => ({ lessonId, id });
  const key = ({ lessonId, id }: LessonReference) => JSON.stringify([lessonId, id]);
  const pendingIds = new Set<string>();
  const courseKnowledgeIds = new Set<string>();
  const addFragment = (lessonId: string, id: unknown) => {
    if (typeof id !== "string" || !id.trim()) throw new Error("Datos inválidos: referencia de origen incompleta.");
    const value = reference(lessonId, id);
    fragments.set(key(value), value);
  };
  const addKnowledge = (lessonId: string, id: string) => {
    lessons.add(lessonId);
    if (pending?.lessonId === lessonId && pendingIds.has(id)) return;
    const value = reference(lessonId, id);
    knowledge.set(key(value), value);
  };

  for (const item of pending?.items ?? []) {
    if (!item || typeof item.id !== "string" || !item.id.trim()) {
      throw new Error("Datos inválidos: cada concepto local debe tener un id.");
    }
    pendingIds.add(item.id);
    if (item.sourceRefs !== undefined && !Array.isArray(item.sourceRefs)) {
      throw new Error("Datos inválidos: las referencias de cada concepto local deben ser un array.");
    }
    for (const fragment of item.sourceRefs ?? []) addFragment(pending!.lessonId, fragment);
  }
  for (const item of items) {
    if (!item || typeof item.id !== "string" || !item.id.trim()) {
      throw new Error("Datos inválidos: cada concepto curricular debe tener un id.");
    }
    if (item.courseId !== courseId) throw new Error("Acceso denegado: concepto curricular de otro curso.");
    courseKnowledgeIds.add(item.id);
    if (!Array.isArray(item.evidence)) throw new Error("Datos inválidos: las evidencias deben ser un array.");
    for (const evidence of item.evidence) {
      if (!evidence || typeof evidence.lessonId !== "string" || typeof evidence.lessonKnowledgeItemId !== "string") {
        throw new Error("Datos inválidos: la evidencia del concepto no tiene una referencia completa.");
      }
      addKnowledge(evidence.lessonId, evidence.lessonKnowledgeItemId);
      if (!Array.isArray(evidence.sourceRefs)) {
        throw new Error("Datos inválidos: las referencias de cada evidencia deben ser un array.");
      }
      for (const fragment of evidence.sourceRefs) addFragment(evidence.lessonId, fragment);
    }
  }
  for (const relation of relations) {
    if (relation.courseId !== courseId) throw new Error("Acceso denegado: relación de conocimiento de otro curso.");
    if (!courseKnowledgeIds.has(relation.sourceItemId) || !courseKnowledgeIds.has(relation.targetItemId)) {
      throw new Error("Acceso denegado: la relación referencia un concepto curricular inexistente.");
    }
    const origin = relation.originLessonId;
    const item = relation.originKnowledgeItemId;
    const hasOrigin = typeof origin === "string" && origin.length > 0;
    const hasItem = typeof item === "string" && item.length > 0;
    if (hasOrigin !== hasItem) throw new Error("Datos inválidos: la relación debe tener origen completo o ninguno.");
    if (hasOrigin && hasItem) addKnowledge(origin, item);
  }

  async function loadRows(table: string, fields: string, ids: Iterable<string>, scoped = true) {
    const uniqueIds = [...new Set(ids)];
    const rows: Array<{ id: string; lesson_id: string; material_id: string }> = [];
    for (let index = 0; index < uniqueIds.length; index += 60) {
      const selected = db.from(table).select(fields).in("id", uniqueIds.slice(index, index + 60));
      const { data, error } = await (scoped ? selected.eq("course_id", courseId) : selected);
      if (error) throw new Error(`Supabase no pudo comprobar las referencias de ${table}.`, { cause: error });
      rows.push(...(data as unknown as typeof rows));
    }
    return rows;
  }

  const [lessonRows, knowledgeRows, fragmentRows] = await Promise.all([
    loadRows("lessons", "id", lessons),
    loadRows("lesson_knowledge_items", "id,lesson_id", [...knowledge.values()].map(item => item.id)),
    loadRows("source_fragments", "id,lesson_id,material_id", [...fragments.values()].map(item => item.id), false)
  ]);
  const authorizedLessons = new Set(lessonRows.map(row => row.id));
  if ([...lessons].some(id => !authorizedLessons.has(id))) {
    throw new Error("Acceso denegado: la lección de una evidencia no pertenece al curso.");
  }
  const authorizedKnowledge = new Set(knowledgeRows.map(row => key(reference(row.lesson_id, row.id))));
  if ([...knowledge.keys()].some(id => !authorizedKnowledge.has(id))) {
    throw new Error("Acceso denegado: el concepto local no pertenece a la lección.");
  }
  const materialRows = await loadRows("source_materials", "id,lesson_id", fragmentRows.map(row => row.material_id));
  const authorizedMaterials = new Set(materialRows.map(row => key(reference(row.lesson_id, row.id))));
  const authorizedFragments = new Set(fragmentRows
    .filter(row => authorizedMaterials.has(key(reference(row.lesson_id, row.material_id))))
    .map(row => key(reference(row.lesson_id, row.id))));
  if ([...fragments.keys()].some(id => !authorizedFragments.has(id))) {
    throw new Error("Acceso denegado: la referencia no pertenece a la lección y al curso.");
  }
}
