import type { CourseKnowledgeItem, KnowledgeItem } from "../../src/types";
import { AIProviderRequestError } from "./aiProviderRuntime";
import type {
  CourseKnowledgeAIProvider, CourseKnowledgeDecision, CourseKnowledgeConsolidationResult
} from "./courseKnowledgeEngine";
import type { LessonAnalysisCheckpoint } from "./lessonAnalysisCheckpoint";

interface DecisionOptions {
  provider: CourseKnowledgeAIProvider;
  signal?: AbortSignal;
  checkpoint?: LessonAnalysisCheckpoint;
  instruction: string;
  schema: object;
  validate(batch: KnowledgeItem[], result: CourseKnowledgeConsolidationResult): string[];
}

const batchSize = 8;

export async function resolveCourseKnowledgeDecisions(
  incoming: KnowledgeItem[],
  existing: CourseKnowledgeItem[],
  options: DecisionOptions
): Promise<CourseKnowledgeDecision[]> {
  const { provider, signal, checkpoint, instruction, schema, validate } = options;
  const aliasToId = new Map<string, string>();
  const existingItems = existing.map((item, index) => {
    const id = `K${String(index + 1).padStart(3, "0")}`;
    aliasToId.set(id, item.id);
    return { id, type: item.type, title: item.title, explanation: item.explanation, scope: item.scope };
  });

  function resolve(batch: KnowledgeItem[], step: string): Promise<CourseKnowledgeDecision[]> {
    const compute = async (): Promise<CourseKnowledgeDecision[]> => {
      const payload = {
        existingCourseKnowledgeItems: existingItems,
        incomingKnowledgeItems: batch.map(({ id, type, title, explanation, scope }) => ({
          id, type, title, explanation, scope
        }))
      };
      let lastErrors: string[] = [];
      for (const attempt of [1, 2]) {
        signal?.throwIfAborted();
        try {
          const request = lastErrors.length ? { ...payload, validationErrorsToCorrect: lastErrors.slice(0, 4) } : payload;
          console.log("[CourseKnowledgeEngine] Revisando conceptos del curso", { attempt, items: batch.length });
          const response = await provider.analyze(
            `TAREA: CONSOLIDACIÓN INCREMENTAL DE COURSEKNOWLEDGE\n\n${JSON.stringify(request)}`,
            instruction, schema, signal
          );
          const parsed = JSON.parse(response) as CourseKnowledgeConsolidationResult;
          if (!Array.isArray(parsed?.decisions)) {
            lastErrors = ["Se esperaba un arreglo decisions."];
            continue;
          }
          const decisions = parsed.decisions.map(decision => !decision || typeof decision !== "object" ? decision : ({
            ...decision,
            duplicateOfItemId: decision.action === "duplicate"
              ? aliasToId.get(decision.duplicateOfItemId) ?? ""
              : decision.duplicateOfItemId,
            relations: Array.isArray(decision.relations)
              ? decision.relations.map(relation => !relation || typeof relation !== "object" ? relation : ({
                ...relation, targetItemId: aliasToId.get(relation.targetItemId) ?? ""
              }))
              : decision.relations
          }));
          lastErrors = validate(batch, { decisions });
          if (!lastErrors.length) return decisions;
        } catch (error) {
          if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
          if (error instanceof AIProviderRequestError && !error.invalidOutput && !error.outputTruncated) throw error;
          lastErrors = [error instanceof Error ? error.message : String(error)];
          if (error instanceof AIProviderRequestError && error.outputTruncated) break;
        }
      }
      if (batch.length === 1) {
        throw new Error(`No se pudo validar el concepto del curso: ${lastErrors.join(" | ")}`);
      }
      const midpoint = Math.ceil(batch.length / 2);
      const left = await resolve(batch.slice(0, midpoint), `${step}:left`);
      const right = await resolve(batch.slice(midpoint), `${step}:right`);
      return [...left, ...right];
    };
    return checkpoint ? checkpoint.run(step, [existing, batch], compute) : compute();
  }

  const decisions: CourseKnowledgeDecision[] = [];
  for (let start = 0; start < incoming.length; start += batchSize) {
    const batch = incoming.slice(start, start + batchSize);
    decisions.push(...await resolve(batch, `course-knowledge:${start}`));
  }
  return decisions;
}
