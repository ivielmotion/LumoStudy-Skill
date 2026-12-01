import type { SourceFragment } from "../../src/types";
import { AIProviderRequestError } from "./aiProviderRuntime";
import type { LessonAnalysisCheckpoint } from "./lessonAnalysisCheckpoint";
import type { AIProvider, KnowledgeItem } from "./lessonAnalyzer";
import {
  buildOmissionAuditPayload,
  lessonOmissionAuditSchema,
  lessonOmissionAuditSystemInstruction,
  validateOmissionAudit,
  type OmissionAuditResult,
  type SourceMaterialAuditMetadata
} from "./lessonOmissionAudit";

interface CoverageContext {
  sourceMaterials: SourceMaterialAuditMetadata[];
  currentItems: KnowledgeItem[];
  provider: AIProvider;
  signal?: AbortSignal;
  checkpoint?: LessonAnalysisCheckpoint;
}

export function auditLessonCoverageBatch(
  fragments: SourceFragment[],
  step: string,
  context: CoverageContext
): Promise<OmissionAuditResult> {
  const audit = async () => {
    const { sourceMaterials, currentItems, provider, signal } = context;
    const fragmentIds = new Set(fragments.map(fragment => fragment.id));
    const expectedIds = currentItems
      .filter(item => item.sourceRefs?.some(ref => fragmentIds.has(ref)))
      .map(item => item.id);
    const payload = buildOmissionAuditPayload(sourceMaterials, fragments, currentItems);
    let lastErrors: string[] = [];

    for (const attempt of [1, 2]) {
      signal?.throwIfAborted();
      try {
        console.log("[LessonAnalyzer] Auditoría de cobertura", { attempt, fragments: fragments.length });
        const response = await provider.analyze(
          payload, lessonOmissionAuditSystemInstruction, lessonOmissionAuditSchema, signal
        );
        const result = JSON.parse(response) as OmissionAuditResult;
        lastErrors = validateOmissionAudit(result, [...fragmentIds], expectedIds);
        if (!lastErrors.length) return result;
      } catch (error) {
        if (signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
        if (error instanceof AIProviderRequestError) {
          if (!error.outputTruncated || fragments.length < 2) throw error;
          const midpoint = Math.ceil(fragments.length / 2);
          const left = await auditLessonCoverageBatch(fragments.slice(0, midpoint), `${step}:left`, context);
          const right = await auditLessonCoverageBatch(fragments.slice(midpoint), `${step}:right`, context);
          const supported = new Set([...left.supportedKnowledgeItemIds, ...right.supportedKnowledgeItemIds]);
          const unsupported = new Set([...left.unsupportedKnowledgeItemIds, ...right.unsupportedKnowledgeItemIds]);
          return {
            omissions: [...left.omissions, ...right.omissions],
            supportedKnowledgeItemIds: [...supported],
            unsupportedKnowledgeItemIds: [...unsupported].filter(id => !supported.has(id))
          };
        }
        lastErrors = [error instanceof Error ? error.message : String(error)];
      }
      console.warn("[LessonAnalyzer] Auditoría de cobertura inválida:", lastErrors.join(" | "));
    }

    throw new Error(`La auditoría de cobertura falló tras 2 intentos: ${lastErrors.join(" | ")}`);
  };
  return context.checkpoint
    ? context.checkpoint.run(step, [fragments, context.currentItems], audit)
    : audit();
}
