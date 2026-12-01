/** Tablas exclusivas del SMA oficial dentro del proyecto ASR. */
export const SMA_ASR_TABLES = {
  masters: "asr_sma_official_unit_knowledge_masters",
  packages: "asr_sma_official_exam_packages",
  interactions: "asr_sma_official_exam_interactions",
  attempts: "asr_sma_official_exam_attempts",
  answers: "asr_sma_official_exam_answers",
  evaluations: "asr_sma_official_exam_evaluations"
} as const;

export const SMA_ASR_ATOMIC_RPC = "asr_sma_official_save_answer_evaluation_atomic";
