import { createHash } from "node:crypto";

export interface LessonAnalysisCheckpoint {
  run<T>(step: string, input: unknown, compute: () => Promise<T>): Promise<T>;
}

export type SavedAnalysisSteps = Record<string, { fingerprint: string; value: unknown }>;

function sortCheckpointKeys(_key: string, value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0));
}

export function createLessonAnalysisCheckpoint(
  steps: SavedAnalysisSteps,
  save: (steps: SavedAnalysisSteps) => Promise<void>,
  signal: AbortSignal
): LessonAnalysisCheckpoint {
  return {
    async run<T>(step: string, input: unknown, compute: () => Promise<T>): Promise<T> {
      signal.throwIfAborted();
      // Update the version when the validation contract or saved result shape changes.
      // PostgreSQL JSONB can return object keys in a different order after a restart.
      const fingerprint = createHash("sha256").update(JSON.stringify([1, input], sortCheckpointKeys)).digest("hex");
      if (steps[step]?.fingerprint === fingerprint) return steps[step].value as T;
      const value = await compute();
      signal.throwIfAborted();
      const entry = { fingerprint, value };
      await save({ ...steps, [step]: entry });
      steps[step] = entry;
      return value;
    }
  };
}
