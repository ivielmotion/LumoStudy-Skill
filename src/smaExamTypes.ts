export type SmaExamPackageStatus = 'ready' | 'stale' | 'error';
export type SmaExamAttemptStatus = 'in_progress' | 'completed' | 'abandoned';
export type SmaExamAnswerStatus = 'submitted' | 'evaluating' | 'evaluated' | 'error';
export type SmaExamVerdict = 'complete' | 'partial' | 'insufficient' | 'incorrect';
export type SmaKnowledgeImportance = 'critical' | 'high' | 'medium';
export type SmaKnowledgeMasterStatus = 'ready' | 'stale' | 'error';

export interface SmaMasterConcept {
  id: string;
  name: string;
  importance: SmaKnowledgeImportance;
  definition: string;
  application: string;
  lessonIds: string[];
  sourceFragmentIds: string[];
}

export interface SmaMasterBridge {
  id: string;
  conceptAId: string;
  conceptBId: string;
  description: string;
  lessonIds: string[];
  sourceFragmentIds: string[];
}

export interface SmaMasterAntipattern {
  id: string;
  name: string;
  erroneousBelief: string;
  technicalReality: string;
  evaluationUse: string;
  conceptIds: string[];
  sourceFragmentIds: string[];
}

export interface SmaMasterRubricLevel {
  label: string;
  description: string;
  minimumScore: number;
}

export interface SmaMasterRubric {
  expert: SmaMasterRubricLevel;
  competent: SmaMasterRubricLevel;
  insufficient: SmaMasterRubricLevel;
}

export interface SmaTransferContext {
  key: string;
  label: string;
  description: string;
  suitabilityReason: string;
}

export interface SmaMasterCoverage {
  requiredConceptIds: string[];
  supportingConceptIds: string[];
  includedLessonIds: string[];
}

export interface SmaUnitKnowledgeMaster {
  id: string;
  courseId: string;
  unitId: string;
  version: number;
  generatorVersion: string;
  provider: string;
  model: string;
  sourceFingerprint: string;
  status: SmaKnowledgeMasterStatus;
  generatedAt: string;
  updatedAt: string;
  includedLessonIds: string[];
  concepts: SmaMasterConcept[];
  bridges: SmaMasterBridge[];
  antipatterns: SmaMasterAntipattern[];
  rubric: SmaMasterRubric;
  transferContexts: SmaTransferContext[];
  coverage: SmaMasterCoverage;
  /** Huellas privadas para detectar copia literal sin reenviar los TXT a la IA. */
  sourceFragmentOverlapHashes?: Record<string, string[]>;
  isCurrent: boolean;
  errorMessage?: string;
}

export type SmaCognitiveTask = 'diagnose_decide_justify';

export interface SmaDecisionBlueprint {
  objective: string;
  conditions: string[];
  actionSlots: string[];
  distractorChanges: Array<{
    slotIndex: number;
    replacement: string;
  }>;
}

export interface SmaQuestionBlueprint {
  id: string;
  methodId: string;
  generatorId: string;
  targetConceptIds: string[];
  targetBridgeIds: string[];
  cognitiveTask: SmaCognitiveTask;
  transferContextKey: string;
  sourceFragmentIds: string[];
  forbiddenPatterns: string[];
  decisionBlueprint?: SmaDecisionBlueprint;
}

export interface SmaRubricCriterion {
  id: string;
  label: string;
  description: string;
  weight: number;
  /** Conceptos concretos que este criterio comprueba; privado y opcional para compatibilidad. */
  coverageItemIds?: string[];
  /** Conexiones concretas que este criterio comprueba; privado y opcional para compatibilidad. */
  coverageBridgeIds?: string[];
}

export interface SmaCoverageItem {
  id: string;
  label: string;
  importance: 'critical' | 'high' | 'medium';
  lessonIds: string[];
  sourceFragmentIds: string[];
}

export interface SmaExamCoverage {
  items: SmaCoverageItem[];
  coveredItemIds: string[];
  uncoveredItemIds: string[];
  includedLessonIds: string[];
}

export interface SmaExamInteraction {
  id: string;
  packageId: string;
  position: number;
  interactionType: 'chat';
  prompt: string;
  title?: string;
  stimulus?: string;
  choices?: Array<{ id: string; label: string; text: string }>;
  /** Respuesta privada para la evaluación; nunca se expone al estudiante. */
  correctChoiceId?: string;
  responseInstruction?: string;
  scenarioKey?: string;
  /** Método que produjo esta pregunta; nunca se expone en la interfaz del estudiante. */
  methodId?: string;
  methodVersion?: string;
  coverageItemIds: string[];
  /** Conexiones exactas fijadas por el plan; se conserva dentro de la referencia privada. */
  coverageBridgeIds?: string[];
  requiredLessonIds: string[];
  sourceFragmentIds: string[];
  rubric: SmaRubricCriterion[];
  referenceAnswerOutline: string[];
}

export interface SmaExamPublicInteraction {
  id: string;
  position: number;
  interactionType: 'chat';
  prompt: string;
  title?: string;
  stimulus?: string;
  choices?: Array<{ id: string; label: string; text: string }>;
  responseInstruction?: string;
}

export interface SmaExamPublicCoverage {
  coveredCount: number;
  totalCount: number;
  includedLessonCount: number;
}

export type SmaCriterionEvaluationStatus = 'demonstrated' | 'partial' | 'not_demonstrated' | 'not_evaluable';

export interface SmaCriterionEvaluation {
  criterionId: string;
  status: SmaCriterionEvaluationStatus;
  evidence: string;
  feedback?: string;
  demonstratedCoverageItemIds?: string[];
  demonstratedCoverageBridgeIds?: string[];
}

export type SmaAdaptiveNextAction =
  | 'complete'
  | 'targeted_follow_up'
  | 'clarify'
  | 'reinforce'
  | 'invalid_response'
  | 'duplicate_submission'
  | 'evaluation_error'
  | 'blocked';

export interface SmaExamPackage {
  id: string;
  courseId: string;
  unitId: string;
  masterId: string;
  masterVersion: number;
  methodId: string;
  methodVersion: string;
  methodIds: string[];
  plan: SmaExamPlan;
  generatorVersion: string;
  evaluatorVersion: string;
  provider: string;
  model: string;
  sourceFingerprint: string;
  status: SmaExamPackageStatus;
  generatedAt: string;
  updatedAt: string;
  errorMessage?: string;
  includedLessonIds: string[];
  caseTitle: string;
  caseNarrative: string;
  selectionReason: string;
  scenarioKeys: string[];
  coverage: SmaExamCoverage;
  interactions: SmaExamInteraction[];
  version: number;
  isCurrent: boolean;
}

export interface SmaExamPublicPackage {
  id: string;
  courseId: string;
  unitId: string;
  masterId: string;
  masterVersion: number;
  methodId: string;
  methodName: string;
  status: SmaExamPackageStatus;
  generatedAt: string;
  updatedAt: string;
  includedLessonIds: string[];
  caseTitle: string;
  caseNarrative: string;
  scenarioKeys: string[];
  coverage: SmaExamPublicCoverage;
  interactions: SmaExamPublicInteraction[];
  version: number;
}

export interface SmaExamEvaluation {
  verdict: SmaExamVerdict;
  score: number;
  strengths: string;
  gaps: string;
  feedback: string;
  evaluatedCoverageItemIds: string[];
  evaluatorVersion: string;
  model: string;
  sourceFragmentIds: string[];
  evaluatedAt: string;
  /** Detalle de la rúbrica; no se exige persistirlo en esta primera fase. */
  criterionEvaluations?: SmaCriterionEvaluation[];
  adaptiveNextAction?: SmaAdaptiveNextAction;
  nextTargetCoverageItemIds?: string[];
  nextTargetCoverageBridgeIds?: string[];
  nextInteractionId?: string | null;
}

export interface SmaMethodPlanBlock {
  order: number;
  methodId: string;
  methodVersion: string;
  methodName: string;
  reason: string;
  generatorId?: string;
  generatorVersion?: string;
  blueprints?: SmaQuestionBlueprint[];
}

export interface SmaExamPlan {
  plannerId: string;
  plannerVersion: string;
  blocks: SmaMethodPlanBlock[];
}

export interface SmaExamAnswer {
  id: string;
  attemptId: string;
  interactionId: string;
  responseText: string;
  status: SmaExamAnswerStatus;
  submittedAt: string;
  evaluation?: SmaExamEvaluation;
}

export interface SmaExamAttempt {
  id: string;
  courseId: string;
  unitId: string;
  packageId: string;
  methodId: string;
  methodVersion: string;
  profileId: string;
  status: SmaExamAttemptStatus;
  interactionIds: string[];
  currentInteractionIndex: number;
  evaluatedCoverageItemIds: string[];
  startedAt: string;
  completedAt?: string;
  finalScore?: number;
  finalVerdict?: 'passed' | 'needs_reinforcement';
  answers: SmaExamAnswer[];
}

export interface SmaExamWorkspace {
  courseId: string;
  unitId: string;
  unitTitle: string;
  lessonCount: number;
  readyLessonCount: number;
  packageStatus: SmaExamPackageStatus | 'missing';
  masterStatus: SmaKnowledgeMasterStatus | 'missing';
  hasMaster: boolean;
  masterVersion: number | null;
  hasPackage: boolean;
  canPrepare: boolean;
  package: SmaExamPublicPackage | null;
  activeAttempt: SmaExamAttempt | null;
}
