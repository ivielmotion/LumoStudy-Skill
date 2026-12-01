import type { CourseUnit, Lesson } from "../../src/types";
import { listActiveMaterialJobs } from "../persistence/lessonMaterialJobRepository";

export async function annotateLessonMaterialJobs(units: Array<CourseUnit & { lessons: Lesson[] }>) {
  const materials = units.flatMap(unit => unit.lessons.flatMap(lesson => lesson.materials ?? []));
  if (!materials.length) return;
  const jobs = await listActiveMaterialJobs(materials.map(material => material.id));
  const byMaterial = new Map(jobs.map(job => [job.material_id, job.state]));
  for (const material of materials) {
    const status = byMaterial.get(material.id);
    if (status) material.processingJob = status;
  }
}
