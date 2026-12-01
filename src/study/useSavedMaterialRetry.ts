import { useRef } from "react";
import { retryLessonMaterial } from "../services/lessonMaterialApi";

export function useSavedMaterialRetry(
  onStart: (lessonId: string) => void,
  onEnd: (lessonId: string) => Promise<void>,
  reportError: (error: unknown, fallback: string) => void
) {
  const pending = useRef(new Set<string>());

  return async (materialId: string, lessonId: string) => {
    if (pending.current.has(lessonId)) return;
    pending.current.add(lessonId);
    onStart(lessonId);
    try {
      await retryLessonMaterial(lessonId, materialId);
    } catch (error) {
      reportError(error, "No se pudo reintentar el material guardado.");
    } finally {
      try {
        await onEnd(lessonId);
      } finally {
        pending.current.delete(lessonId);
      }
    }
  };
}
