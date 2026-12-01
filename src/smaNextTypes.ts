export const SMA_NEXT_VERSION = "sma-next-1";

export interface SmaNextResult {
  score: number;
  verdict: "complete" | "partial" | "incorrect";
  feedback: string[];
}

export interface SmaNextCoverageItem {
  id: string;
  label: string;
}

export interface SmaNextView {
  id: string;
  engineVersion: string;
  kind: "initial" | "reinforcement";
  unitTitle: string;
  questionCount: number;
  answered: number;
  question: { id: string; prompt: string } | null;
  lastResult: SmaNextResult | null;
  score: number | null;
  demonstrated: SmaNextCoverageItem[];
  pending: SmaNextCoverageItem[];
}
