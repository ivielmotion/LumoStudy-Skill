import { randomUUID } from "node:crypto";
import { SMA_NEXT_VERSION, type SmaNextView } from "../../src/smaNextTypes";
import type { SmaUnitKnowledgeMaster } from "../../src/smaExamTypes";
import { evaluateSmaNext, planSmaNext, prepareSmaNext, type SmaNextAi, type SmaNextQuestion } from "./engine";

type Evaluation = Awaited<ReturnType<typeof evaluateSmaNext>>;
export interface SmaNextSavedAnswer { questionId: string; submissionId: string; answer: string; evaluation: Evaluation }
export interface SmaNextAttempt {
  id: string;
  engineVersion: typeof SMA_NEXT_VERSION;
  kind: "initial" | "reinforcement";
  parentId?: string;
  sourceFingerprint: string;
  unitTitle: string;
  objectives: SmaNextView["pending"];
  priorCoverage: string[];
  questions: SmaNextQuestion[];
  superseded?: boolean;
  answers: SmaNextSavedAnswer[];
}

export interface SmaNextState {
  version: typeof SMA_NEXT_VERSION;
  master?: SmaUnitKnowledgeMaster;
  attempts: SmaNextAttempt[];
}

export interface SmaNextSource {
  sourceFingerprint: string;
  unitTitle: string;
  fragments: ReadonlyMap<string, string>;
}

export class SmaNextConflict extends Error {}

function coverage(attempt: SmaNextAttempt): string[] {
  return [...new Set([...attempt.priorCoverage, ...attempt.answers.flatMap(answer => answer.evaluation.demonstrated)])];
}

export function smaNextView(attempt: SmaNextAttempt | undefined): SmaNextView | null {
  if (!attempt) return null;
  const current = attempt.questions[attempt.answers.length];
  const last = attempt.answers.at(-1)?.evaluation;
  const demonstrated = new Set(coverage(attempt));
  return {
    id: attempt.id, engineVersion: attempt.engineVersion, kind: attempt.kind, unitTitle: attempt.unitTitle,
    questionCount: attempt.questions.length, answered: attempt.answers.length,
    question: current ? { id: current.id, prompt: current.prompt } : null,
    lastResult: last ? { score: last.score, verdict: last.verdict, feedback: last.feedback } : null,
    score: current ? null : Math.round(attempt.answers.reduce((sum, answer) => sum + answer.evaluation.score, 0) / attempt.questions.length),
    demonstrated: current ? [] : attempt.objectives.filter(target => demonstrated.has(target.id)),
    pending: current ? [] : attempt.objectives.filter(target => !demonstrated.has(target.id))
  };
}

export function existingSmaNextAttempt(state: SmaNextState, source: SmaNextSource, kind: SmaNextAttempt["kind"], previousId?: string) {
  const last = state.attempts.at(-1);
  if (!last || last.superseded || last.sourceFingerprint !== source.sourceFingerprint) return undefined;
  if (pendingQuestion(last) && (kind === "initial" || previousId === last.parentId && last.kind === "reinforcement")) return last;
  return undefined;
}

function pendingQuestion(attempt: SmaNextAttempt) {
  return attempt.questions[attempt.answers.length];
}

export async function startSmaNext(
  state: SmaNextState, source: SmaNextSource, master: SmaUnitKnowledgeMaster,
  ai: SmaNextAi, kind: SmaNextAttempt["kind"], previousId?: string
): Promise<SmaNextAttempt> {
  const open = existingSmaNextAttempt(state, source, kind, previousId);
  if (open) return open;
  const previous = state.attempts.at(-1);
  if (kind === "reinforcement" &&
      (!previous || previous.superseded || previous.id !== previousId || pendingQuestion(previous) || previous.sourceFingerprint !== source.sourceFingerprint)) {
    throw new SmaNextConflict("El refuerzo necesita un examen terminado con el material vigente.");
  }
  const priorCoverage = kind === "reinforcement" ? coverage(previous!) : [];
  const allSlots = planSmaNext(master, source.fragments);
  const slots = priorCoverage.length ? planSmaNext(master, source.fragments, priorCoverage) : allSlots;
  if (!slots.length) throw new SmaNextConflict("Ya demostraste todos los objetivos. No hace falta un refuerzo.");
  const recentQuestions = state.attempts.slice(-6).flatMap(attempt => attempt.questions);
  const questions = await prepareSmaNext(slots, recentQuestions, ai);
  const attempt: SmaNextAttempt = {
    id: randomUUID(), engineVersion: SMA_NEXT_VERSION, kind,
    ...(kind === "reinforcement" ? { parentId: previousId } : {}),
    sourceFingerprint: source.sourceFingerprint, unitTitle: source.unitTitle,
    objectives: allSlots.flatMap(slot => slot.targets.map(target => ({ id: target.id, label: target.label }))),
    priorCoverage, questions, answers: []
  };
  state.attempts.push(attempt);
  return attempt;
}

export async function answerSmaNext(
  attempt: SmaNextAttempt, sourceFingerprint: string,
  input: { questionId: string; submissionId: string; answer: string }, ai: () => SmaNextAi
) {
  const existing = attempt.answers.find(answer => answer.submissionId === input.submissionId);
  if (existing) {
    if (existing.answer !== input.answer || existing.questionId !== input.questionId) {
      throw new SmaNextConflict("La identificación ya se usó para otra respuesta.");
    }
    return false;
  }
  if (attempt.superseded) throw new SmaNextConflict("El material cambió. Este intento fue reemplazado.");
  if (attempt.engineVersion !== SMA_NEXT_VERSION || attempt.sourceFingerprint !== sourceFingerprint) {
    throw new SmaNextConflict("El material cambió. Genera un examen nuevo para esta unidad.");
  }
  const question = pendingQuestion(attempt);
  if (!question || question.id !== input.questionId) throw new SmaNextConflict("Esta pregunta ya no está pendiente.");
  const evaluation = await evaluateSmaNext(question, input.answer, ai());
  attempt.answers.push({ ...input, evaluation });
  return true;
}
