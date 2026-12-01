import { useEffect } from "react";
import { checkLessonMaterialPending } from "../services/lessonMaterialApi";
import type { Lesson } from "../types";

export function useBackgroundMaterialRefresh(
  hierarchy: { id: string; units: Array<{ lessons: Lesson[] }> } | null,
  refresh: (lessonId: string) => Promise<void>
) {
  const jobs = (hierarchy?.units ?? []).flatMap(unit => unit.lessons.flatMap(lesson =>
    (lesson.materials ?? []).filter(material =>
      material.processingJob === "queued" || material.processingJob === "running"
    ).map(material => [lesson.id, material.id])));
  const watched = JSON.stringify(jobs);

  useEffect(() => {
    const pending: string[][] = JSON.parse(watched);
    if (!pending.length) return;
    const controller = new AbortController();
    let checking = false;
    const timer = setInterval(async () => {
      if (checking) return;
      checking = true;
      try {
        const done = await Promise.all(pending.map(async ([lesson, material]) =>
          (await checkLessonMaterialPending(lesson, material, controller.signal)) === false ? lesson : undefined));
        const lesson = done.find(Boolean);
        if (lesson && !controller.signal.aborted) await refresh(lesson);
      } catch {
        // The next check can recover from a network interruption.
      } finally {
        checking = false;
      }
    }, 8_000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [hierarchy?.id, watched]);
}
