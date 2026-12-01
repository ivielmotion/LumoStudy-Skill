import type { StudyActivity, StudyActivityOutcome } from "../../src/types";

/**
 * Las flashcards ayudan a aprender, pero no cuentan como una comprobación.
 * Estos grupos se mantienen en un solo lugar para que la misma regla se use
 * en dominio, SRS, selección de sesiones y persistencia.
 */
export const FORMATIVE_STUDY_ACTIVITY_KINDS = ["flashcard"] as const;
export const EVALUATIVE_STUDY_ACTIVITY_KINDS = ["quiz", "match", "speed", "cloze"] as const;
export const ARCADE_STUDY_ACTIVITY_KINDS = ["match", "speed", "cloze"] as const;

/**
 * Cada ronda Arcade muestra las tres modalidades actuales. Tres es el mínimo
 * cuando la lección dispone de suficiente contenido; cuatro es el objetivo
 * habitual y cinco el límite para no sobrecargar la sesión.
 */
export const MIN_ARCADE_ROUND_ITEMS = 3;
export const TARGET_ARCADE_ROUND_ITEMS = 4;
export const MAX_ARCADE_ROUND_ITEMS = 5;
export const MAX_QUIZ_ROUND_ITEMS = 5;

export type EvaluativeStudyActivityKind = (typeof EVALUATIVE_STUDY_ACTIVITY_KINDS)[number];

export const GOOD_EVALUATION_SCORE = 0.8;

export function isEvaluativeStudyActivityKind(
  kind: StudyActivity["kind"] | string
): kind is EvaluativeStudyActivityKind {
  return (EVALUATIVE_STUDY_ACTIVITY_KINDS as readonly string[]).includes(kind);
}

export function isFormativeStudyActivityKind(
  kind: StudyActivity["kind"] | string
): boolean {
  return kind === "flashcard";
}

export function isGoodEvaluativeOutcome(outcome: StudyActivityOutcome): boolean {
  return (
    isEvaluativeStudyActivityKind(outcome.kind) &&
    outcome.status === "completed" &&
    outcome.score >= GOOD_EVALUATION_SCORE
  );
}
