import assert from "node:assert/strict";
import type { Lesson, SourceFragment, SourceMaterial, StudyPackage } from "../../src/types";
import { LessonMaterialProcessingError, processSavedLessonMaterial } from "../study/lessonMaterialProcessing";

const lesson: Lesson = { id: "lesson", unitId: "unit", title: "Luz y calor", order: 1, summary: "", knowledgeItems: [] };
const material: SourceMaterial = {
  id: "material", lessonId: lesson.id, title: "fuente.txt", fileName: "fuente.txt", fileType: "text/plain",
  textContent: "El suelo húmedo se calienta al recibir la luz directa.", uploadedAt: "2026-11-30T00:00:00Z", status: "error"
};
const base = { courseId: "course", lesson, material, retry: true, signal: new AbortController().signal };
const fragment = (materialId: string): SourceFragment =>
  ({ id: materialId + "-fragment", lessonId: lesson.id, materialId, text: material.textContent, order: 0 });
const readyPackage = { id: "package", lessonId: lesson.id, status: "ready" } as StudyPackage;

function fixture({ missingFragments = false, failAt }: { missingFragments?: boolean; failAt?: "fragments" | "activities" } = {}) {
  const steps: string[] = [];
  const services: NonNullable<Parameters<typeof processSavedLessonMaterial>[1]> = {
    courseRepo: () => ({
      getMaterialsForLesson: async () => [
        material,
        { ...material, id: "unrelated-error" },
        { ...material, id: "usable", status: "ready" }
      ],
      getFragmentsForLesson: async () => [
        ...(missingFragments ? [] : [fragment(material.id)]), fragment("unrelated-error"), fragment("usable")
      ]
    }),
    writeRepo: () => ({
      saveFragments: async (_course, _lesson, data) => {
        steps.push("save fragments");
        assert.deepEqual(data.map(item => item.materialId), [material.id]);
        if (failAt === "fragments") throw new Error("fallo de guardado");
      },
      updateMaterialStatus: async (_course, _material, status, expected) => {
        steps.push("mark " + status);
        assert.equal(expected, "processing");
      }
    }),
    analyze: async ({ validFragmentIds }) => {
      steps.push("analyze");
      assert.deepEqual(validFragmentIds, [material.id + "-fragment", "usable-fragment"]);
      return { title: lesson.title, subject: "Ciencias", summary: "Resumen.", knowledgeItems: [] };
    },
    consolidate: async () => { steps.push("consolidate"); },
    provider: () => ({ analyze: async () => { throw new Error("La prueba no usa IA."); } }),
    segment: () => { steps.push("segment"); return [fragment(material.id)]; },
    generatePackage: async (_course, _lesson, _cache, reuse) => {
      steps.push("activities");
      assert.equal(reuse, true);
      if (failAt === "activities") throw new Error("fallo de actividades");
      return readyPackage;
    },
    createSession: async () => { throw new Error("El reintento no debe crear una sesión nueva."); },
    getLesson: async () => lesson,
    invalidateCache: () => { steps.push("cache"); return true; }
  };
  return { services, steps };
}

const saved = fixture();
assert.equal((await processSavedLessonMaterial(base, saved.services)).stage, "complete");
assert.deepEqual(saved.steps, ["cache", "analyze", "consolidate", "activities"]);

const deferred = fixture();
assert.equal(
  (await processSavedLessonMaterial({ ...base, deferActivities: async () => true }, deferred.services)).stage,
  "queued-activities"
);
assert.deepEqual(deferred.steps, ["cache", "analyze", "consolidate"]);

const ready = fixture();
await processSavedLessonMaterial({ ...base, material: { ...material, status: "ready" } }, ready.services);
assert.deepEqual(ready.steps, ["activities"]);

const early = fixture({ missingFragments: true, failAt: "fragments" });
await assert.rejects(processSavedLessonMaterial(base, early.services),
  e => e instanceof LessonMaterialProcessingError && e.stage === "fragments" && e.materialId === material.id);
assert.deepEqual(early.steps, ["cache", "segment", "save fragments", "mark error"]);

const late = fixture({ failAt: "activities" });
await assert.rejects(processSavedLessonMaterial(base, late.services),
  e => e instanceof LessonMaterialProcessingError && e.stage === "activities");
assert.deepEqual(late.steps, ["cache", "analyze", "consolidate", "activities"]);

console.log("Reintento: usa fragmentos guardados, limita el análisis, conserva conocimiento confirmado y registra fallos tempranos.");
