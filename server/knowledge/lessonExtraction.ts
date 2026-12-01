import type { SourceFragment } from "../../src/types";
import { AIProviderRequestError } from "./aiProviderRuntime";
import { annotateFragments } from "./lessonDocumentPipeline";
import type { LessonAnalysisCheckpoint } from "./lessonAnalysisCheckpoint";

export class LessonExtractionOutputError extends Error {}

const maxSplits = 2;
const maxAttempts = 2;

export async function extractWithSmallerGroups<T>(
  fragments: SourceFragment[],
  extract: (text: string, fragmentCount: number, attempt: number) => Promise<T>,
  signal?: AbortSignal,
  checkpoint?: LessonAnalysisCheckpoint
): Promise<T[]> {
  async function extractGroup(group: SourceFragment[], depth: number): Promise<T[]> {
    const text = annotateFragments(group);
    const extractOrSplit = async (): Promise<{ value: T } | { split: true }> => {
      for (let attempt = 1; ; attempt += 1) {
        signal?.throwIfAborted();
        try {
          console.info("[LessonAnalyzer] Extracción de grupo", { fragments: group.length, attempt });
          return { value: await extract(text, group.length, attempt) };
        } catch (error) {
          signal?.throwIfAborted();
          if (error instanceof Error && error.name === "AbortError") throw error;

          const providerError = error instanceof AIProviderRequestError ? error : undefined;
          const outputRejected = error instanceof LessonExtractionOutputError || providerError?.invalidOutput === true;
          if (outputRejected && group.length > 1 && depth < maxSplits) return { split: true };

          const providerRejected = providerError?.status !== undefined &&
            providerError.status < 500 && providerError.status !== 429;
          if (attempt === maxAttempts || providerRejected) throw error;
        }
      }
    };

    const step = `extract:${group[0].id}:${group.length}`;
    const outcome = checkpoint ? await checkpoint.run(step, text, extractOrSplit) : await extractOrSplit();
    if ("value" in outcome) return [outcome.value];
    const middle = Math.ceil(group.length / 2);
    console.warn("[LessonAnalyzer] Dividiendo grupo para recuperar la extracción", { fragments: group.length });
    const first = await extractGroup(group.slice(0, middle), depth + 1);
    const second = await extractGroup(group.slice(middle), depth + 1);
    return [...first, ...second];
  }

  return extractGroup(fragments, 0);
}
