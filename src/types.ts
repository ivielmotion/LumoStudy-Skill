export interface SourceChunk {
  id: string;
  section: string;
  text: string;
  pageNumber?: number;
}

export type StudyLearningRole = 'essential' | 'component' | 'support';

export interface KeyConcept {
  id: string;
  term: string;
  definition: string;
  category: string;
  importance: 'alta' | 'media' | 'normal';
  sourceQuote?: string;
  knowledgeItemIds?: string[];
  sourceLessonIds?: string[];
  sourceLessonTitles?: string[];
  /** Material de apoyo que explica este conocimiento; no es un objetivo SRS por defecto. */
  isSupport?: boolean;
  supportTargetKnowledgeItemIds?: string[];
  supportingItems?: {
    id: string;
    term: string;
    definition: string;
    category: string;
    learningRole?: Exclude<StudyLearningRole, 'essential'>;
  }[];
}

export interface Flashcard {
  id: string;
  front: string;
  back: string;
  hint?: string;
  mnemonic?: string;
  category: string;
  difficulty: 'fácil' | 'medio' | 'difícil';
  lastReviewed?: string;
  nextReviewDate?: string;
  sourceQuote?: string;
  knowledgeItemIds?: string[];
}

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  sourceQuote?: string;
  topic: string;
  knowledgeItemIds?: string[];
}

export interface MatchPair {
  id: string;
  term: string;
  definition: string;
  knowledgeItemIds?: string[];
}

export interface SpeedQuestion {
  id: string;
  statement: string;
  isTrue: boolean;
  explanation: string;
  knowledgeItemIds?: string[];
}

export interface ClozeItem {
  id: string;
  sentenceWithBlank: string; // e.g. "La [BLANK] es la capacidad del cerebro de formar nuevas conexiones."
  targetWord: string;
  distractors: string[];
  fullSentence: string;
  knowledgeItemIds?: string[];
}

export interface ProcessedDocument {
  id: string;
  title: string;
  summary: string;
  subject: string;
  estimatedReadingMinutes: number;
  wordCount: number;
  chunks: SourceChunk[];
  keyConcepts: KeyConcept[];
  flashcards: Flashcard[];
  quizQuestions: QuizQuestion[];
  matchPairs: MatchPair[];
  speedQuestions: SpeedQuestion[];
  clozeItems: ClozeItem[];
  uploadedAt: string;
  fileName: string;
  scope?: 'lesson' | 'unit' | 'course';
  unitId?: string;
  packageId?: string;
  sessionId?: string;
  courseId?: string;
  lessonId?: string;
  studySession?: StudySession;
  bankStats?: BankStats;
  sessionStats?: SessionStats;
}

export interface BankStats {
  totalFlashcards: number;
  totalQuizzes: number;
  totalArcade: number;
  totalActivities: number;
}

export interface SessionStats {
  sessionFlashcards: number;
  sessionQuizzes: number;
  sessionArcade: number;
  sessionActivities: number;
  sequence: number;
}

export interface StudyActivityResult {
  activityId: string;
  kind: StudyActivity['kind'];
  lessonKnowledgeItemIds: string[];
  score: number;
  status?: StudyActivityCompletionStatus;
}

export interface CourseLearningState {
  courseId: string;
  practice: CoursePracticeAggregate;
  mastery: KnowledgeMasterySnapshot[];
}

export interface TutorCitation {
  chunkId?: string;
  quote: string;
  section: string;
  courseKnowledgeItemIds?: string[];
}

export interface TutorMessage {
  id: string;
  sender: 'user' | 'tutor';
  text: string;
  timestamp: string;
  citations?: TutorCitation[];
  suggestedFollowups?: string[];
  explanationMode?: 'socratic' | 'simplified' | 'academic';
}

export interface UserStats {
  xp: number;
  level: number;
  streakDays: number;
  cardsMastered: number;
  quizzesCompleted: number;
  gamesPlayed: number;
  cognitiveScores: {
    memory: number; // 0 - 100
    speed: number;  // 0 - 100
    focus: number;  // 0 - 100
    comprehension: number; // 0 - 100
  };
}

export interface KnowledgeItem {
  id: string;
  type:
    | 'concept'
    | 'subconcept'
    | 'definition'
    | 'principle'
    | 'rule'
    | 'method'
    | 'process'
    | 'technical_term'
    | 'example'
    | 'case_study';
  title: string;
  explanation: string;
  importance: 'critical' | 'high' | 'medium' | 'low';
  sourceQuote?: string;
  sourceRefs?: string[];
  scope?: 'general' | 'domain_specific' | 'case_specific';
  /** IDs de conocimientos de la misma lección que este ejemplo/caso ilustra. */
  exampleOfKnowledgeItemIds?: string[];
}


export interface SourceFragment {
  id: string;
  materialId: string;
  lessonId: string;
  text: string;
  order: number;
}


export interface Course {
  id: string;
  title: string;
  description: string;
  createdAt: string;
}

export interface CourseUnit {
  id: string;
  courseId: string;
  title: string;
  order: number;
}

export interface Lesson {
  id: string;
  unitId: string;
  title: string;
  order: number;
  summary: string;
  knowledgeItems: KnowledgeItem[];
  /** Resumen seguro para pintar el estado del material en la jerarquía del curso. */
  materials?: LessonMaterialSummary[];
}

export interface LessonMaterialSummary {
  id: string;
  title: string;
  fileName: string;
  uploadedAt: string;
  /** Cantidad real de palabras del material, sin exponer su texto completo en la jerarquía. */
  wordCount?: number;
  status?: 'processing' | 'ready' | 'error';
  processingJob?: 'queued' | 'running' | 'error';
}

export interface SourceMaterial {
  id: string;
  lessonId: string;
  title: string;
  fileName: string;
  fileType: string;
  textContent: string;
  uploadedAt: string;
  status?: 'processing' | 'ready' | 'error'; // opcional para retrocompatibilidad con datos legacy
  contentHash?: string;                        // SHA-1 truncado para deduplicación por contenido
}

export type CourseKnowledgeRelationType =
  | 'continues'
  | 'extends'
  | 'complements'
  | 'compares'
  | 'contradicts'
  | 'illustrates';

export interface CourseKnowledgeEvidence {
  lessonId: string;
  lessonKnowledgeItemId: string;
  sourceRefs: string[];
  sourceQuote?: string;
}

export interface CourseKnowledgeItem {
  id: string;
  courseId: string;
  type: KnowledgeItem['type'];
  title: string;
  explanation: string;
  importance: KnowledgeItem['importance'];
  scope: NonNullable<KnowledgeItem['scope']>;
  evidence: CourseKnowledgeEvidence[];
}

export interface CourseKnowledge {
  courseId: string;
  items: CourseKnowledgeItem[];
  updatedAt: string;
}

export interface KnowledgeRelation {
  id: string;
  courseId: string;
  sourceItemId: string;
  targetItemId: string;
  relationType:
    | 'prerequisite'
    | 'extension'
    | 'related'
    | 'similar'
    | CourseKnowledgeRelationType;
  description: string;
  originLessonId?: string;
  originKnowledgeItemId?: string;
}

// -------------------------------------------------------------
// Fase 7: Tipos de StudyPackage y Actividades
// -------------------------------------------------------------

export interface StudyActivityBase {
  id: string;
  kind: 'flashcard' | 'quiz' | 'match' | 'speed' | 'cloze';
  tool: 'flashcards' | 'quiz' | 'arcade';
  knowledgeItemIds: string[];
  difficulty: 'easy' | 'medium' | 'hard';
}

export interface StudyFlashcardActivity extends StudyActivityBase {
  kind: 'flashcard';
  front: string;
  back: string;
  hint?: string;
  mnemonic?: string;
}

export interface StudyQuizActivity extends StudyActivityBase {
  kind: 'quiz';
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  topic: string;
}

export interface StudyMatchActivity extends StudyActivityBase {
  kind: 'match';
  term: string;
  definition: string;
}

export interface StudySpeedActivity extends StudyActivityBase {
  kind: 'speed';
  statement: string;
  isTrue: boolean;
  explanation: string;
}

export interface StudyClozeActivity extends StudyActivityBase {
  kind: 'cloze';
  sentenceWithBlank: string;
  targetWord: string;
  distractors: string[];
  fullSentence: string;
}

export type StudyActivity =
  | StudyFlashcardActivity
  | StudyQuizActivity
  | StudyMatchActivity
  | StudySpeedActivity
  | StudyClozeActivity;

export interface StudyGuideEntry {
  knowledgeItemId: string;
  title: string;
  explanation: string;
  type: KnowledgeItem['type'];
  importance: KnowledgeItem['importance'];
  scope: NonNullable<KnowledgeItem['scope']>;
  sourceRefs: string[];
  isSupport?: boolean;
  supportTargetKnowledgeItemIds?: string[];
  /** Rol educativo dentro del paquete. Ausente significa paquete legacy. */
  learningRole?: StudyLearningRole;
  /** Conceptos esenciales a los que este componente o apoyo ayuda a dominar. */
  masteryTargetKnowledgeItemIds?: string[];
  /** Agrupación pedagógica visible sin convertir el grupo en una tarjeta SRS. */
  learningGroupId?: string;
  learningGroupTitle?: string;
  learningGroupSummary?: string;
  learningGroupOrder?: number;
}

export interface StudyPackageCoverage {
  totalKnowledgeItemIds: string[];
  guideCoveredKnowledgeItemIds: string[];
  practiceCoveredKnowledgeItemIds: string[];
  practiceUncoveredKnowledgeItemIds: string[];
  importantUncoveredKnowledgeItemIds: string[];
  byKnowledgeItem: Record<
    string,
    {
      importance: KnowledgeItem['importance'];
      recommendedTools: string[];
      activityIds: string[];
      tools: string[];
      practiceCount: number;
      guideOnly: boolean;
    }
  >;
  byTool: {
    flashcards: string[];
    quiz: string[];
    arcadeMatch: string[];
    arcadeSpeed: string[];
    arcadeCloze: string[];
  };
}

export interface StudyPackage {
  id: string;
  courseId: string;
  lessonId: string;
  generatorVersion: string;
  provider: string;
  model: string;
  sourceKnowledgeFingerprint: string;
  status: 'ready' | 'stale' | 'error';
  guideEntries: StudyGuideEntry[];
  activities: StudyActivity[];
  coverage: StudyPackageCoverage;
  generatedAt: string;
  updatedAt: string;
  errorMessage?: string;
}

export interface StudyPackageDeliveryState {
  packageId: string;
  lessonId: string;
  sequence: number;
  deliveredActivityIds: string[];
  activityExposureCount: Record<string, number>;
  knowledgeExposureCount: Record<string, number>;
  lastSessionAt?: string;
  updatedAt: string;
}

export interface StudySession {
  id: string;
  packageId: string;
  sequence: number;
  activityIds: string[];
  selectedKnowledgeItemIds: string[];
  uncoveredKnowledgeItemIds: string[];
  createdAt: string;
}

// -------------------------------------------------------------
// Fase 7: Contrato de Salida de IA con Aliases
// -------------------------------------------------------------

export interface StudyActivityAIBase {
  kind: 'flashcard' | 'quiz' | 'match' | 'speed' | 'cloze';
  knowledgeAliases: string[];
  difficulty: 'easy' | 'medium' | 'hard';
}

export interface StudyFlashcardAIActivity extends StudyActivityAIBase {
  kind: 'flashcard';
  front: string;
  back: string;
  hint?: string;
  mnemonic?: string;
}

export interface StudyQuizAIActivity extends StudyActivityAIBase {
  kind: 'quiz';
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  topic: string;
}

export interface StudyMatchAIActivity extends StudyActivityAIBase {
  kind: 'match';
  term: string;
  definition: string;
}

export interface StudySpeedAIActivity extends StudyActivityAIBase {
  kind: 'speed';
  statement: string;
  isTrue: boolean;
  explanation: string;
}

export interface StudyClozeAIActivity extends StudyActivityAIBase {
  kind: 'cloze';
  sentenceWithBlank: string;
  targetWord: string;
  distractors: string[];
  fullSentence: string;
}

export type StudyActivityAI =
  | StudyFlashcardAIActivity
  | StudyQuizAIActivity
  | StudyMatchAIActivity
  | StudySpeedAIActivity
  | StudyClozeAIActivity;

export interface StudyPackageAIResponse {
  flashcards: StudyFlashcardAIActivity[];
  quizzes: StudyQuizAIActivity[];
  matches: StudyMatchAIActivity[];
  speedQuestions: StudySpeedAIActivity[];
  clozeItems: StudyClozeAIActivity[];
}

export type StudyActivityCompletionStatus = 'completed' | 'abandoned';

export interface StudyActivityOutcome {
  idempotencyKey: string;
  courseId: string;
  lessonId: string;
  packageId: string;
  sessionId: string;
  activityId: string;
  kind: StudyActivity['kind'];
  lessonKnowledgeItemIds: string[];
  status: StudyActivityCompletionStatus;
  score: number; // cerrado en [0, 1]
  occurredAt: string;
}

export type LessonToCourseKnowledgeMap = Record<
  string,
  Record<string, string[]>
>;

export interface KnowledgeMasterySnapshot {
  courseKnowledgeItemId: string;
  attemptCount: number;
  completedCount: number;
  scoreAverage: number;
  lastPracticedAt?: string;
  isWeak: boolean;
}

export interface PracticeDomainProjection {
  courseId: string;
  snapshots: KnowledgeMasterySnapshot[];
  orphanedLessonKnowledgeItemIds: string[];
  ignoredDuplicateOutcomeKeys: string[];
}

export interface PracticeAggregateMetrics {
  totalKnowledgeItemCount: number;
  practicedKnowledgeItemCount: number;
  attemptCount: number;
  completedCount: number;
  evaluatedActivitiesCount: number;
  outcomesCount: number;
  scoreAverage: number;
  progressRatio: number;
  weakCourseKnowledgeItemIds: string[];
  lastPracticedAt?: string;
}

export interface LessonPracticeAggregate extends PracticeAggregateMetrics {
  courseId: string;
  unitId: string;
  lessonId: string;
  order: number;
  orphanedLessonKnowledgeItemIds: string[];
}

export interface UnitPracticeAggregate extends PracticeAggregateMetrics {
  courseId: string;
  unitId: string;
  order: number;
  lessonIds: string[];
}

export interface CoursePracticeAggregate {
  courseId: string;
  metrics: PracticeAggregateMetrics;
  units: UnitPracticeAggregate[];
  lessons: LessonPracticeAggregate[];
  orphanedLessonKnowledgeItemIds: string[];
  ignoredDuplicateOutcomeKeys: string[];
}

export interface TutorStudyContextRequest {
  courseId: string;
  lessonId: string;
  packageId?: string;
  session?: StudySession;
}

export interface TutorKnowledgeContextItem {
  id: string;
  title: string;
  explanation: string;
  importance: KnowledgeItem['importance'];
  scope: NonNullable<KnowledgeItem['scope']>;
  evidence: CourseKnowledgeEvidence[];
  mastery: KnowledgeMasterySnapshot;
}

/** Ejemplos y casos que el Tutor puede usar como apoyo, pero que no forman parte del SRS. */
export interface TutorSupportContextItem {
  id: string;
  title: string;
  explanation: string;
  importance: KnowledgeItem['importance'];
  scope: NonNullable<KnowledgeItem['scope']>;
  evidence: CourseKnowledgeEvidence[];
}

export interface TutorStudyContext {
  course: Course;
  unit: CourseUnit;
  lesson: Lesson;
  knowledgeItems: TutorKnowledgeContextItem[];
  supportingItems: TutorSupportContextItem[];
  relations: KnowledgeRelation[];
  practice: CoursePracticeAggregate;
  currentPackage?: {
    id: string;
    lessonId: string;
    status: 'ready';
    guideKnowledgeItemIds: string[];
    activities: {
      id: string;
      kind: StudyActivity['kind'];
      tool: StudyActivity['tool'];
      knowledgeItemIds: string[];
    }[];
  };
  currentSession?: StudySession;
}

// -------------------------------------------------------------
// Fase 9: Contratos del Dominio de Repaso y Dominio por Unidad/Curso
// -------------------------------------------------------------

export type ReviewScope = 'unit' | 'course';
export type ReviewEvalLevel = 'recall' | 'connection' | 'application';
export type ReviewMasteryStatus =
  | 'not_ready'
  | 'ready_for_review'
  | 'in_progress'
  | 'needs_reinforcement'
  | 'mastered';

export interface ReviewActivityBase {
  id: string;
  packageId: string;
  scope: ReviewScope;
  unitId?: string;
  kind: StudyActivity['kind'];
  tool: StudyActivity['tool'];
  evalLevel: ReviewEvalLevel;
  courseKnowledgeItemIds: string[];
  lessonIds: string[];
  relationIds?: string[];
  difficulty: 'easy' | 'medium' | 'hard';
}

export interface ReviewFlashcardActivity extends ReviewActivityBase {
  kind: 'flashcard';
  tool: 'flashcards';
  front: string;
  back: string;
  hint?: string;
  mnemonic?: string;
}

export interface ReviewQuizActivity extends ReviewActivityBase {
  kind: 'quiz';
  tool: 'quiz';
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  topic: string;
  scenario?: string;
}

export interface ReviewMatchActivity extends ReviewActivityBase {
  kind: 'match';
  tool: 'arcade';
  term: string;
  definition: string;
}

export interface ReviewSpeedActivity extends ReviewActivityBase {
  kind: 'speed';
  tool: 'arcade';
  statement: string;
  isTrue: boolean;
  explanation: string;
}

export interface ReviewClozeActivity extends ReviewActivityBase {
  kind: 'cloze';
  tool: 'arcade';
  sentenceWithBlank: string;
  targetWord: string;
  distractors: string[];
  fullSentence: string;
}

export type ReviewActivity =
  | ReviewFlashcardActivity
  | ReviewQuizActivity
  | ReviewMatchActivity
  | ReviewSpeedActivity
  | ReviewClozeActivity;

export interface ReviewActivityAIBase {
  kind: 'flashcard' | 'quiz' | 'match' | 'speed' | 'cloze';
  evalLevel: ReviewEvalLevel;
  courseKnowledgeAliases: string[];
  relationAliases?: string[];
  difficulty: 'easy' | 'medium' | 'hard';
}

export interface ReviewFlashcardAIActivity extends ReviewActivityAIBase {
  kind: 'flashcard';
  front: string;
  back: string;
  hint?: string;
  mnemonic?: string;
}

export interface ReviewQuizAIActivity extends ReviewActivityAIBase {
  kind: 'quiz';
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  topic: string;
  scenario?: string;
}

export interface ReviewMatchAIActivity extends ReviewActivityAIBase {
  kind: 'match';
  term: string;
  definition: string;
}

export interface ReviewSpeedAIActivity extends ReviewActivityAIBase {
  kind: 'speed';
  statement: string;
  isTrue: boolean;
  explanation: string;
}

export interface ReviewClozeAIActivity extends ReviewActivityAIBase {
  kind: 'cloze';
  sentenceWithBlank: string;
  targetWord: string;
  distractors: string[];
  fullSentence: string;
}

export type ReviewActivityAI =
  | ReviewFlashcardAIActivity
  | ReviewQuizAIActivity
  | ReviewMatchAIActivity
  | ReviewSpeedAIActivity
  | ReviewClozeAIActivity;

export interface ReviewPackageAIResponse {
  flashcards: ReviewFlashcardAIActivity[];
  quizzes: ReviewQuizAIActivity[];
  matches: ReviewMatchAIActivity[];
  speedQuestions: ReviewSpeedAIActivity[];
  clozeItems: ReviewClozeAIActivity[];
}

export interface ReviewPackageCoverage {
  totalCourseKnowledgeItemIds: string[];
  criticalCourseKnowledgeItemIds: string[];
  highCourseKnowledgeItemIds: string[];
  coveredCourseKnowledgeItemIds: string[];
  uncoveredCourseKnowledgeItemIds: string[];
  byEvalLevel: {
    recall: string[];
    connection: string[];
    application: string[];
  };
  byLesson: Record<string, string[]>;
}

export interface ReviewPackage {
  id: string;
  courseId: string;
  scope: ReviewScope;
  unitId?: string;
  generatorVersion: string;
  provider: string;
  model: string;
  sourceKnowledgeFingerprint: string;
  status: 'ready' | 'stale' | 'error';
  generatedAt: string;
  updatedAt: string;
  errorMessage?: string;
  includedLessonIds: string[];
  activities: ReviewActivity[];
  coverage: ReviewPackageCoverage;
  isCurrent?: boolean;
  version?: number;
}

export interface ReviewPackageDeliveryState {
  packageId: string;
  courseId: string;
  scope: ReviewScope;
  unitId?: string;
  sequence: number;
  deliveredActivityIds: string[];
  activityExposureCount: Record<string, number>;
  knowledgeExposureCount: Record<string, number>;
  lastSessionAt?: string;
  updatedAt: string;
}

export interface ReviewSession {
  id: string;
  courseId: string;
  scope: ReviewScope;
  unitId?: string;
  packageId: string;
  sequence: number;
  activityIds: string[];
  selectedCourseKnowledgeItemIds: string[];
  uncoveredCourseKnowledgeItemIds: string[];
  createdAt: string;
}

export interface ReviewActivityOutcome {
  idempotencyKey: string;
  courseId: string;
  scope: ReviewScope;
  unitId?: string;
  packageId: string;
  sessionId: string;
  activityId: string;
  kind: StudyActivity['kind'];
  evalLevel: ReviewEvalLevel;
  courseKnowledgeItemIds: string[];
  lessonIds: string[];
  relationIds?: string[];
  score: number;
  status: StudyActivityCompletionStatus;
  occurredAt: string;
}

export interface UnitLessonMasteryDetail {
  lessonId: string;
  lessonTitle: string;
  totalKnowledgeCount: number;
  evaluatedKnowledgeCount: number;
  scoreAverage: number;
  isWeak: boolean;
}

export interface UnitMasterySummary {
  unitId: string;
  unitTitle: string;
  courseId: string;
  status: ReviewMasteryStatus;
  statusReason?: string;
  totalCourseKnowledgeCount: number;
  evaluatedCourseKnowledgeCount: number;
  importantCoverageRatio: number;
  overallScoreAverage: number;
  recallScoreAverage: number;
  connectionScoreAverage: number;
  applicationScoreAverage: number;
  completedRecallCount: number;
  completedConnectionCount: number;
  completedApplicationCount: number;
  lessons: UnitLessonMasteryDetail[];
  weakCourseKnowledgeItemIds: string[];
  weakCourseKnowledgeTitles: string[];
  unassessedCriticalItemIds: string[];
  sessionsCount: number;
  outcomesCount: number;
  lastReviewedAt?: string;
}

// -------------------------------------------------------------
// Modelos de Gamificación Separada (Fase 2 / SRS Readiness)
// -------------------------------------------------------------

export interface GamificationEvent {
  id: string;
  idempotencyKey: string;
  outcomeKey: string;
  courseId: string;
  unitId?: string;
  lessonId?: string;
  activityKind: StudyActivity['kind'];
  xpEarned: number;
  cardsMasteredDelta: number;
  quizzesDelta: number;
  gamesDelta: number;
  occurredAt: string;
  status?: 'completed' | 'abandoned';
}

export interface GamificationState {
  profileId: string;
  /** Curso al que pertenecen estos contadores. Se mantiene opcional para compatibilidad con perfiles futuros. */
  courseId?: string;
  xp: number;
  level: number;
  streakDays: number;
  cardsMastered: number;
  quizzesCompleted: number;
  gamesPlayed: number;
  cognitiveScores: {
    memory: number; // 0 - 100
    speed: number;  // 0 - 100
    focus: number;  // 0 - 100
    comprehension: number; // 0 - 100
  };
  lastActivityDate?: string;
  updatedAt: string;
}

export const DEFAULT_INITIAL_GAMIFICATION: GamificationState = {
  profileId: 'default-profile',
  xp: 0,
  level: 1,
  streakDays: 0,
  cardsMastered: 0,
  quizzesCompleted: 0,
  gamesPlayed: 0,
  cognitiveScores: {
    memory: 0,
    speed: 0,
    focus: 0,
    comprehension: 0
  },
  updatedAt: new Date().toISOString()
};

// -------------------------------------------------------------
// Modelos del Sistema de Repetición Espaciada (SRS por Concepto)
// -------------------------------------------------------------

export type SRSConceptStatus = 'new' | 'due' | 'learning' | 'mastered';

export interface SRSCardState {
  profileId: string;
  courseId: string;
  courseKnowledgeItemId: string;
  level: number; // 0 a 5
  intervalDays: number; // 0, 1, 3, 7, 14, 30, 60
  goodCount: number;
  badCount: number;
  lastScore?: number;
  lastOutcomeKey?: string;
  lastReviewedAt?: string;
  nextReviewAt: string; // ISO String
  algorithmVersion: string; // '1.0.0-srs'
  createdAt: string;
  updatedAt: string;
}

export interface SRSSummaryItem {
  courseKnowledgeItemId: string;
  title: string;
  importance: 'critical' | 'high' | 'medium' | 'low';
  level: number;
  intervalDays: number;
  status: SRSConceptStatus;
  nextReviewAt: string;
  lastScore?: number;
  lastReviewedAt?: string;
}

export interface SRSSummary {
  profileId: string;
  courseId: string;
  totalConcepts: number;
  newCount: number;
  dueCount: number;
  learningCount: number; // Niveles 1-3
  masteredCount: number; // Niveles 4-5
  nextDueAt?: string;
  items: SRSSummaryItem[];
  updatedAt: string;
}
