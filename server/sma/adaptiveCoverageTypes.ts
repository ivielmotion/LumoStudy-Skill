export const SMA_ADAPTIVE_COVERAGE_VERSION = "1.0.0-in-memory";

export type AdaptiveCriterionStatus = "demonstrated" | "partial" | "not_demonstrated" | "not_evaluable";
export type AdaptiveVerdict = "complete" | "partial" | "insufficient" | "incorrect";
export type AdaptiveNextAction =
  | "complete"
  | "targeted_follow_up"
  | "clarify"
  | "reinforce"
  | "invalid_response"
  | "duplicate_submission"
  | "evaluation_error"
  | "blocked";

export interface AdaptiveCriterionDefinition {
  id: string;
  label: string;
  description: string;
  weight: number;
  coverageItemIds: string[];
  coverageBridgeIds?: string[];
  critical?: boolean;
}

export interface AdaptiveQuestionContract {
  id: string;
  prompt: string;
  coverageItemIds: string[];
  coverageBridgeIds?: string[];
  criteria: AdaptiveCriterionDefinition[];
  scenarioKey?: string;
  format?: "open" | "choice";
  requiresJustification?: boolean;
}

export interface AdaptiveCriterionJudgment {
  criterionId: string;
  status: AdaptiveCriterionStatus;
  evidence: string;
  feedback?: string;
  /** Permite que el juez distinga qué objetivos demostró realmente. */
  demonstratedCoverageItemIds?: string[];
  demonstratedCoverageBridgeIds?: string[];
}

export interface AdaptiveJudgeRequest {
  question: AdaptiveQuestionContract;
  responseText: string;
  selectedChoiceId?: string;
}

export interface AdaptiveJudgeResult {
  criteria: AdaptiveCriterionJudgment[];
  feedback?: string;
  strengths?: string;
  gaps?: string;
}

export interface AdaptiveCoveragePolicy {
  /** Límite de seguridad; no fija la cantidad normal del examen. */
  maxTotalQuestions: number;
  /** Evita generar preguntas indefinidamente sobre el mismo vacío. */
  maxFollowUpsPerTarget: number;
}

export const DEFAULT_ADAPTIVE_COVERAGE_POLICY: AdaptiveCoveragePolicy = {
  maxTotalQuestions: 20,
  maxFollowUpsPerTarget: 2
};

export interface AdaptiveCoverageState {
  requiredCoverageItemIds: string[];
  requiredCoverageBridgeIds: string[];
  demonstratedCoverageItemIds: string[];
  demonstratedCoverageBridgeIds: string[];
  unresolvedCoverageItemIds: string[];
  unresolvedCoverageBridgeIds: string[];
  atRiskCoverageItemIds: string[];
  atRiskCoverageBridgeIds: string[];
  answeredQuestionIds: string[];
  criterionStatuses: Record<string, AdaptiveCriterionStatus>;
  followUpsByTargetId: Record<string, number>;
  questionCount: number;
  policy: AdaptiveCoveragePolicy;
}

export interface AdaptiveEvaluationResult {
  evaluatorVersion: string;
  verdict: AdaptiveVerdict;
  score: number;
  criteria: AdaptiveCriterionJudgment[];
  feedback: string;
  strengths: string;
  gaps: string;
  nextAction: AdaptiveNextAction;
  nextTargetCoverageItemIds: string[];
  nextTargetCoverageBridgeIds: string[];
  nextQuestionId: string | null;
  reason: string;
  state: AdaptiveCoverageState;
}

export interface EvaluateAdaptiveAnswerInput {
  question: AdaptiveQuestionContract;
  responseText: string;
  selectedChoiceId?: string;
  state: AdaptiveCoverageState;
  availableQuestions?: AdaptiveQuestionContract[];
}

export interface AdaptiveAnswerJudge {
  assess(request: AdaptiveJudgeRequest): Promise<AdaptiveJudgeResult>;
}
