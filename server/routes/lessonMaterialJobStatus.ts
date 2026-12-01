import type { Response } from "express";
import { getCourseRepository } from "../persistence/persistenceGateway";
import { getMaterialJobStatus } from "../persistence/lessonMaterialJobRepository";
import { findLesson } from "./courseStudySupport";

const messages: Record<string, string> = {
  fragments: "No se pudieron preparar los fragmentos del TXT.",
  analysis: "Se detuvo el análisis. Puedes retomarlo desde los bloques guardados.",
  knowledge: "No se pudo guardar el conocimiento. El análisis realizado se conserva.",
  activities: "El conocimiento está guardado. Puedes reintentar la preparación de las actividades."
};

export async function sendMaterialJobStatus(lessonId: string, materialId: string, res: Response) {
  res.set("Cache-Control", "no-store");
  const job = await getMaterialJobStatus(lessonId, materialId);
  if (!job) return res.status(404).json({ error: "No se encontró el procesamiento del material." });
  if (job.state === "queued" || job.state === "running") {
    return res.status(202).json({ materialId, state: job.state });
  }
  if (job.state === "error") {
    return res.status(422).json({
      error: messages[job.stage ?? ""] ?? "No se pudo completar el procesamiento del material.",
      materialId, stage: job.stage, retryable: true
    });
  }
  const resolved = await findLesson(lessonId);
  if (!resolved) return res.status(404).json({ error: "Lección no encontrada." });
  const { lesson, courseId } = resolved;
  const repository = getCourseRepository();
  const [materials, studyPackage] = await Promise.all([
    repository.getMaterialsForLesson(courseId, lessonId), repository.getStudyPackage(courseId, lessonId)
  ]);
  const material = materials.find(item => item.id === materialId);
  if (!material || studyPackage?.status !== "ready") {
    return res.status(409).json({ materialId, error: "Las actividades guardadas ya no están disponibles." });
  }
  const { id, title, fileName, uploadedAt } = material;
  return res.json({ success: true, material: { id, title, fileName, uploadedAt }, lesson, studyPackage, stage: "complete" });
}
