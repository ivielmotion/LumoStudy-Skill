import type { KnowledgeItem, StudyPackageAIResponse } from "../../src/types";
import { AIProviderRequestError } from "../knowledge/aiProviderRuntime";
import type { LessonAnalysisCheckpoint } from "../knowledge/lessonAnalysisCheckpoint";
import type { AIProvider } from "../knowledge/lessonAnalyzer";
import { getActiveModel } from "../knowledge/modelConfig";
import { validateStudyPackageAIResponse } from "./studyPackageValidation";

class InvalidActivityDraft extends Error {}

interface ActivityDraftInput {
  items: KnowledgeItem[];
  aliases: Record<string, string>;
  provider: AIProvider;
  instructions: string;
  schema: object;
  prompt: (items: KnowledgeItem[]) => string;
  parse: (response: string) => StudyPackageAIResponse;
  coverageErrors: (draft: StudyPackageAIResponse, items: KnowledgeItem[]) => string[];
  checkpoint?: LessonAnalysisCheckpoint;
  signal?: AbortSignal;
}

function joinDrafts(left: StudyPackageAIResponse, right: StudyPackageAIResponse): StudyPackageAIResponse {
  return {
    flashcards: [...(left.flashcards ?? []), ...(right.flashcards ?? [])],
    quizzes: [...(left.quizzes ?? []), ...(right.quizzes ?? [])],
    matches: [...(left.matches ?? []), ...(right.matches ?? [])],
    speedQuestions: [...(left.speedQuestions ?? []), ...(right.speedQuestions ?? [])],
    clozeItems: [...(left.clozeItems ?? []), ...(right.clozeItems ?? [])]
  };
}

export async function generateStudyActivityDraft(input: ActivityDraftInput): Promise<StudyPackageAIResponse> {
  const { provider, instructions, schema, prompt, parse, coverageErrors, checkpoint, signal } = input;

  async function generate(items: KnowledgeItem[], depth: number): Promise<StudyPackageAIResponse> {
    const ids = new Set(items.map(item => item.id));
    const aliases = Object.fromEntries(Object.entries(input.aliases).filter(([, id]) => ids.has(id)));
    const text = prompt(items);
    const canSplit = depth < 3 && items.length > 2;

    async function requestDraft() {
      let best: StudyPackageAIResponse | undefined;
      let errors: string[] = [];
      let invalidOutput = false;
      for (let attempt = 0; attempt < 2; attempt++) {
        signal?.throwIfAborted();
        try {
          const request = attempt === 0 ? text : `${text}\n\nCorrige estos errores: ${errors.slice(0, 12).join("\n")}`;
          const raw = await provider.analyze(request, instructions, schema, signal);
          const draft = parse(raw);
          const validation = validateStudyPackageAIResponse(draft, items, aliases);
          if (validation.isValid) {
            best = draft;
            errors = coverageErrors(draft, items);
            if (!errors.length) return draft;
          } else {
            errors = validation.errors;
          }
        } catch (error) {
          signal?.throwIfAborted();
          if (error instanceof AIProviderRequestError && !error.invalidOutput) throw error;
          invalidOutput = error instanceof AIProviderRequestError && error.invalidOutput;
          errors = [error instanceof Error ? error.message : "Respuesta inválida de la IA."];
          if (canSplit && invalidOutput) break;
        }
      }
      if (best) return best;
      throw new InvalidActivityDraft(errors.join(" | "));
    }

    const step = `activities:draft:${Object.keys(aliases).join(",")}`;
    const draftOrSplit = async (): Promise<{ draft: StudyPackageAIResponse } | { split: true }> => {
      try { return { draft: await requestDraft() }; }
      catch (error) {
        if (!(error instanceof InvalidActivityDraft) || !canSplit) throw error;
        return { split: true };
      }
    };
    const outcome = checkpoint
      ? await checkpoint.run(step, [getActiveModel(), text, instructions, schema], draftOrSplit)
      : await draftOrSplit();
    if ("draft" in outcome) return outcome.draft;

    console.warn("[StudyPackage] Dividiendo banco de actividades", { concepts: items.length, depth });
    const middle = Math.ceil(items.length / 2);
    const left = await generate(items.slice(0, middle), depth + 1);
    const right = await generate(items.slice(middle), depth + 1);
    return joinDrafts(left, right);
  }

  if (input.items.length <= 16) return generate(input.items, 0);
  let draft: StudyPackageAIResponse | undefined;
  for (let offset = 0; offset < input.items.length; offset += 8) {
    const part = await generate(input.items.slice(offset, offset + 8), 0);
    draft = draft ? joinDrafts(draft, part) : part;
  }
  return draft!;
}
