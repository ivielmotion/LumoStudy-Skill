import React, { useState, useEffect, useCallback } from 'react';
import {
  ArrowLeft,
  Sparkles,
  BookOpen,
  CheckCircle2,
  AlertTriangle,
  RotateCw,
  Award,
  Layers,
  Zap,
  HelpCircle,
  Clock,
  ChevronRight,
  TrendingUp,
  BrainCircuit,
  Loader2
} from 'lucide-react';
import {
  CourseUnit,
  Lesson,
  CourseKnowledge,
  ReviewPackage,
  ReviewSession,
  ReviewActivityOutcome,
  UnitMasterySummary,
  ReviewMasteryStatus,
  ProcessedDocument,
  StudyActivityResult
} from '../../types';
import {
  fetchUnitReviewStatus,
  fetchUnitReviewPackage,
  generateUnitReviewPackage,
  fetchUnitReviewSession,
  submitUnitReviewOutcome,
  fetchUnitMastery
} from '../../services/api';
import { adaptReviewPackageToProcessedDocument } from '../../reviewPackageAdapter';
import { FlashcardsView } from '../FlashcardsView';
import { QuizView } from '../QuizView';
import { ArcadeView } from '../ArcadeView';

interface UnitReviewViewProps {
  courseId: string;
  unit: CourseUnit;
  unitLessons: Lesson[];
  courseKnowledge?: CourseKnowledge;
  onBack: () => void;
}

export const UnitReviewView: React.FC<UnitReviewViewProps> = ({
  courseId,
  unit,
  unitLessons,
  courseKnowledge,
  onBack
}) => {
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [reviewPackage, setReviewPackage] = useState<ReviewPackage | null>(null);
  const [reviewSession, setReviewSession] = useState<ReviewSession | null>(null);
  const [masterySummary, setMasterySummary] = useState<UnitMasterySummary | null>(null);
  const [adaptedDoc, setAdaptedDoc] = useState<ProcessedDocument | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'flashcards' | 'quiz' | 'arcade'>('overview');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [startingSession, setStartingSession] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const statusRes = await fetchUnitReviewStatus(courseId, unit.id);
      setMasterySummary(statusRes.masterySummary);

      if (statusRes.hasPackage) {
        const pkgRes = await fetchUnitReviewPackage(courseId, unit.id);
        if (pkgRes.reviewPackage) {
          setReviewPackage(pkgRes.reviewPackage);
        }
      }
    } catch (err: any) {
      console.error('Error cargando estado de repaso:', err);
      setErrorMsg(err.message || 'Error al cargar el estado de repaso de la unidad.');
    } finally {
      setLoading(false);
    }
  }, [courseId, unit.id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleGeneratePackage = async () => {
    setGenerating(true);
    setErrorMsg(null);
    try {
      const genRes = await generateUnitReviewPackage(courseId, unit.id);
      if (genRes.reviewPackage) {
        setReviewPackage(genRes.reviewPackage);
        await handleStartNextSession(genRes.reviewPackage);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Error al generar actividades de repaso.');
    } finally {
      setGenerating(false);
    }
  };

  const handleStartNextSession = async (pkgToUse?: ReviewPackage) => {
    const pkg = pkgToUse || reviewPackage;
    if (!pkg) return;

    setStartingSession(true);
    setErrorMsg(null);
    try {
      const sessionRes = await fetchUnitReviewSession(courseId, unit.id);
      setReviewSession(sessionRes.session);
      setReviewPackage(sessionRes.reviewPackage);

      const adapted = adaptReviewPackageToProcessedDocument(
        unit,
        unitLessons,
        courseKnowledge,
        sessionRes.reviewPackage,
        sessionRes.session
      );
      setAdaptedDoc(adapted);

      const updatedMastery = await fetchUnitMastery(courseId, unit.id);
      setMasterySummary(updatedMastery);
    } catch (err: any) {
      setErrorMsg(err.message || 'Error al iniciar la ronda de repaso.');
    } finally {
      setStartingSession(false);
    }
  };

  const handleOutcomeRecorded = async (
    activityId: string,
    score: number,
    status: 'completed' | 'abandoned' = 'completed'
  ) => {
    if (!reviewPackage || !reviewSession) return;

    const activity = reviewPackage.activities.find(a => a.id === activityId);
    if (!activity) return;

    try {
      const idempotencyKey = `unit-out-${reviewSession.id}-${activityId}-${Date.now()}`;
      const res = await submitUnitReviewOutcome(courseId, unit.id, {
        idempotencyKey,
        packageId: reviewPackage.id,
        sessionId: reviewSession.id,
        activityId,
        kind: activity.kind,
        evalLevel: activity.evalLevel,
        score,
        status
      });

      if (res.masterySummary) {
        setMasterySummary(res.masterySummary);
      }
    } catch (err) {
      console.error('Error registrando resultado de repaso:', err);
      setErrorMsg(err instanceof Error
        ? err.message
        : 'No se pudo guardar la respuesta del repaso. Inténtalo de nuevo.');
    }
  };

  const handleStudyActivityResult = (result: StudyActivityResult) => {
    void handleOutcomeRecorded(
      result.activityId,
      result.score,
      result.status || 'completed'
    );
  };

  const getStatusBadge = (status?: ReviewMasteryStatus) => {
    switch (status) {
      case 'mastered':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
            <Award className="w-3.5 h-3.5 text-emerald-400" />
            Unidad dominada
          </span>
        );
      case 'needs_reinforcement':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
            Necesita refuerzo
          </span>
        );
      case 'in_progress':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
            <TrendingUp className="w-3.5 h-3.5 text-indigo-400" />
            En progreso
          </span>
        );
      case 'ready_for_review':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30">
            <Sparkles className="w-3.5 h-3.5 text-blue-400" />
            Lista para repasar
          </span>
        );
      case 'not_ready':
      default:
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-slate-800 text-slate-400 border border-slate-700">
            <Clock className="w-3.5 h-3.5 text-slate-500" />
            Todavía no preparada
          </span>
        );
    }
  };

  if (loading) {
    return (
      <div className="min-h-[500px] flex flex-col items-center justify-center space-y-3">
        <Loader2 className="w-8 h-8 text-indigo-400 animate-spin" />
        <p className="text-sm text-slate-400">Cargando repaso de unidad...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 sm:px-6 py-4">
      {/* Barra Superior con Navegación y Título */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900 border border-slate-800 p-5 rounded-3xl shadow-xl">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="p-2 text-slate-400 hover:text-white bg-slate-800/80 hover:bg-slate-800 rounded-xl transition-all"
            title="Volver a Datos"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-semibold text-indigo-400 uppercase tracking-wider">Repaso de Unidad</span>
              {getStatusBadge(masterySummary?.status)}
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight mt-0.5">{unit.title}</h1>
            <p className="text-xs text-slate-400 mt-1">
              Integrando conocimientos de {unitLessons.length} {unitLessons.length === 1 ? 'lección' : 'lecciones'}:{' '}
              {unitLessons.map(l => l.title).join(' • ')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-end sm:self-auto">
          {(!reviewPackage || reviewPackage.status !== 'ready') ? (
            <button
              onClick={handleGeneratePackage}
              disabled={generating || unitLessons.length === 0}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-md shadow-indigo-600/20 transition-all cursor-pointer"
            >
              {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {generating ? 'Preparando repaso...' : 'Preparar Repaso'}
            </button>
          ) : (
            <button
              onClick={() => handleStartNextSession()}
              disabled={startingSession}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-md shadow-indigo-600/20 transition-all cursor-pointer"
            >
              {startingSession ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCw className="w-4 h-4" />}
              {startingSession ? 'Generando ronda...' : reviewSession ? 'Siguiente Ronda / Rotar' : 'Empezar Repaso'}
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 bg-rose-500/10 border border-rose-500/20 rounded-2xl text-xs text-rose-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Pestañas de Vista */}
      <div className="flex border-b border-slate-800 gap-2">
        <button
          onClick={() => setActiveTab('overview')}
          className={`px-4 py-2 text-xs font-bold rounded-t-xl transition-all border-b-2 ${
            activeTab === 'overview'
              ? 'text-indigo-400 border-indigo-500 bg-slate-900/60'
              : 'text-slate-400 border-transparent hover:text-slate-300'
          }`}
        >
          Resumen de Dominio
        </button>
        <button
          onClick={() => setActiveTab('flashcards')}
          disabled={!adaptedDoc}
          className={`px-4 py-2 text-xs font-bold rounded-t-xl transition-all border-b-2 ${
            activeTab === 'flashcards'
              ? 'text-indigo-400 border-indigo-500 bg-slate-900/60'
              : 'text-slate-400 border-transparent hover:text-slate-300 disabled:opacity-40'
          }`}
        >
          Flashcards ({adaptedDoc?.flashcards.length || 0})
        </button>
        <button
          onClick={() => setActiveTab('quiz')}
          disabled={!adaptedDoc}
          className={`px-4 py-2 text-xs font-bold rounded-t-xl transition-all border-b-2 ${
            activeTab === 'quiz'
              ? 'text-indigo-400 border-indigo-500 bg-slate-900/60'
              : 'text-slate-400 border-transparent hover:text-slate-300 disabled:opacity-40'
          }`}
        >
          Quiz ({adaptedDoc?.quizQuestions.length || 0})
        </button>
        <button
          onClick={() => setActiveTab('arcade')}
          disabled={!adaptedDoc}
          className={`px-4 py-2 text-xs font-bold rounded-t-xl transition-all border-b-2 ${
            activeTab === 'arcade'
              ? 'text-indigo-400 border-indigo-500 bg-slate-900/60'
              : 'text-slate-400 border-transparent hover:text-slate-300 disabled:opacity-40'
          }`}
        >
          Arcade ({adaptedDoc ? (adaptedDoc.matchPairs.length + adaptedDoc.speedQuestions.length + adaptedDoc.clozeItems.length) : 0})
        </button>
      </div>

      {/* Contenido según la pestaña activa */}
      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {/* Tarjeta 1: Puntuación General y Cobertura */}
          <div className="bg-slate-900 border border-slate-800 p-5 rounded-3xl space-y-4 shadow-lg">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-indigo-400" />
              Puntuación y Cobertura
            </h3>
            <div className="space-y-3">
              <div>
                <div className="flex justify-between text-xs text-slate-300 mb-1">
                  <span>Puntuación general</span>
                  <span className="font-bold">{Math.round((masterySummary?.overallScoreAverage || 0) * 100)}%</span>
                </div>
                <div className="h-2 w-full bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-indigo-500 transition-all duration-500"
                    style={{ width: `${Math.min(100, Math.round((masterySummary?.overallScoreAverage || 0) * 100))}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs text-slate-300 mb-1">
                  <span>Cobertura de conceptos críticos</span>
                  <span className="font-bold">{Math.round((masterySummary?.importantCoverageRatio || 0) * 100)}%</span>
                </div>
                <div className="h-2 w-full bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 transition-all duration-500"
                    style={{ width: `${Math.min(100, Math.round((masterySummary?.importantCoverageRatio || 0) * 100))}%` }}
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-800/80 text-[11px] text-slate-400 space-y-1">
                <p>• Conceptos evaluados: {masterySummary?.evaluatedCourseKnowledgeCount || 0} de {masterySummary?.totalCourseKnowledgeCount || 0}</p>
                <p>• Rondas completadas: {masterySummary?.sessionsCount || 0}</p>
                <p>• Actividades registradas: {masterySummary?.outcomesCount || 0}</p>
              </div>
            </div>
          </div>

          {/* Tarjeta 2: Niveles Pedagógicos Evaluados */}
          <div className="bg-slate-900 border border-slate-800 p-5 rounded-3xl space-y-4 shadow-lg">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <BrainCircuit className="w-4 h-4 text-purple-400" />
              Niveles Pedagógicos
            </h3>
            <div className="space-y-3 text-xs">
              <div className="p-2.5 rounded-xl bg-slate-800/40 border border-slate-800">
                <div className="flex justify-between font-semibold text-slate-200">
                  <span>1. Recuerdo (Recall)</span>
                  <span className="text-indigo-400">{Math.round((masterySummary?.recallScoreAverage || 0) * 100)}%</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {masterySummary?.completedRecallCount || 0} actividades completadas
                </p>
              </div>

              <div className="p-2.5 rounded-xl bg-slate-800/40 border border-slate-800">
                <div className="flex justify-between font-semibold text-slate-200">
                  <span>2. Conexión (Connection)</span>
                  <span className="text-indigo-400">{Math.round((masterySummary?.connectionScoreAverage || 0) * 100)}%</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {masterySummary?.completedConnectionCount || 0} actividades completadas {unitLessons.length < 2 && '(no requerida en 1 lección)'}
                </p>
              </div>

              <div className="p-2.5 rounded-xl bg-slate-800/40 border border-slate-800">
                <div className="flex justify-between font-semibold text-slate-200">
                  <span>3. Aplicación (Application)</span>
                  <span className="text-indigo-400">{Math.round((masterySummary?.applicationScoreAverage || 0) * 100)}%</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {masterySummary?.completedApplicationCount || 0} actividades completadas
                </p>
              </div>
            </div>
          </div>

          {/* Tarjeta 3: Rendimiento por Lección y Refuerzo */}
          <div className="bg-slate-900 border border-slate-800 p-5 rounded-3xl space-y-4 shadow-lg">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Layers className="w-4 h-4 text-emerald-400" />
              Lecciones de la Unidad
            </h3>
            <div className="space-y-2 text-xs">
              {masterySummary?.lessons.map(lesson => (
                <div
                  key={lesson.lessonId}
                  className="p-2.5 rounded-xl bg-slate-800/40 border border-slate-800 flex items-center justify-between"
                >
                  <div className="min-w-0 flex-1 pr-2">
                    <span className="font-semibold text-slate-200 truncate block">{lesson.lessonTitle}</span>
                    <span className="text-[10px] text-slate-400">
                      {lesson.evaluatedKnowledgeCount} de {lesson.totalKnowledgeCount} conceptos evaluados
                    </span>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className={`font-bold ${lesson.isWeak ? 'text-amber-400' : 'text-emerald-400'}`}>
                      {lesson.evaluatedKnowledgeCount > 0 ? `${Math.round(lesson.scoreAverage * 100)}%` : 'Pendiente'}
                    </span>
                  </div>
                </div>
              ))}

              {masterySummary?.weakCourseKnowledgeTitles && masterySummary.weakCourseKnowledgeTitles.length > 0 && (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300 text-[11px] space-y-1">
                  <span className="font-bold flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3 text-amber-400" />
                    Conceptos que requieren refuerzo:
                  </span>
                  <p className="text-amber-200/80">{masterySummary.weakCourseKnowledgeTitles.join(', ')}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'flashcards' && adaptedDoc && (
        <FlashcardsView
          document={adaptedDoc}
          onStudyActivityResult={handleStudyActivityResult}
          onNewSession={() => handleStartNextSession()}
        />
      )}

      {activeTab === 'quiz' && adaptedDoc && (
        <QuizView
          document={adaptedDoc}
          onStudyActivityResult={handleStudyActivityResult}
          onNewSession={() => handleStartNextSession()}
        />
      )}

      {activeTab === 'arcade' && adaptedDoc && (
        <ArcadeView
          document={adaptedDoc}
          onStudyActivityResult={handleStudyActivityResult}
          onNewSession={() => handleStartNextSession()}
        />
      )}
    </div>
  );
};
