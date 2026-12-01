import React, { lazy, Suspense } from 'react';
import { ArrowLeft, BookOpen, Loader2, Sparkles } from 'lucide-react';
import type { CourseUnit, ProcessedDocument, ReviewPackage, SRSSummary, StudyActivityResult } from '../types';
import type { StudyMode } from './Navbar';

const StudyGuideView = lazy(() => import('./StudyGuideView').then(module => ({ default: module.StudyGuideView })));
const FlashcardsView = lazy(() => import('./FlashcardsView').then(module => ({ default: module.FlashcardsView })));
const QuizView = lazy(() => import('./QuizView').then(module => ({ default: module.QuizView })));
const ArcadeView = lazy(() => import('./ArcadeView').then(module => ({ default: module.ArcadeView })));
const TutorChatView = lazy(() => import('./TutorChatView').then(module => ({ default: module.TutorChatView })));
const AnalyticsView = lazy(() => import('./AnalyticsView').then(module => ({ default: module.AnalyticsView })));
const SmaExamEntry = lazy(() => import('./sma/SmaExamEntry').then(module => ({ default: module.SmaExamEntry })));

interface StudyWorkspaceProps {
  studyScope: 'lesson' | 'unit';
  currentMode: StudyMode;
  selectedCourseId: string | null;
  selectedUnit: CourseUnit | null;
  lessonId?: string;
  lessonUnitId?: string;
  unitLessonCount: number;
  parentUnitTitle?: string;
  computedActiveDoc: ProcessedDocument | null;
  studyPackageState: {
    status: 'loading' | 'missing' | 'stale' | 'error' | 'ready';
    errorMessage?: string;
  };
  studyLoadingMessage: string;
  hasStudySession: boolean;
  unitWorkspaceState: {
    status: 'idle' | 'loading' | 'missing' | 'stale' | 'error' | 'ready';
    package?: ReviewPackage | null;
    session?: unknown;
    errorMessage?: string;
  };
  isGeneratingUnitReview: boolean;
  srsSummary: SRSSummary | null;
  srsSummaryError: string | null;
  learningStateStatus: 'idle' | 'loading' | 'ready' | 'error';
  learningStateError: string | null;
  courseTitlesMap: Record<string, string>;
  onBackToCourses: () => void;
  onSelectMode: (mode: StudyMode) => void;
  handlePrepareUnitReview: () => Promise<void>;
  handleRetryStudyPackage: () => Promise<void>;
  handleNewStudySession: () => Promise<void>;
  handleStartSrsReview: () => Promise<void>;
  handleStudyActivityResult: (result: StudyActivityResult) => Promise<void>;
}

export function StudyWorkspaceView({
  studyScope,
  currentMode,
  selectedCourseId,
  selectedUnit,
  lessonId,
  lessonUnitId,
  unitLessonCount,
  parentUnitTitle,
  computedActiveDoc,
  studyPackageState,
  studyLoadingMessage,
  hasStudySession,
  unitWorkspaceState,
  isGeneratingUnitReview,
  srsSummary,
  srsSummaryError,
  learningStateStatus,
  learningStateError,
  courseTitlesMap,
  onBackToCourses,
  onSelectMode,
  handlePrepareUnitReview,
  handleRetryStudyPackage,
  handleNewStudySession,
  handleStartSrsReview,
  handleStudyActivityResult
}: StudyWorkspaceProps) {
  return (
    <div className="space-y-4">
      {/* Botón Volver a Datos */}
      <div className="flex items-center justify-between">
        <button
          onClick={onBackToCourses}
          className="flex items-center gap-2 text-sm text-slate-500 hover:text-indigo-600 font-medium transition-colors"
          id="back-to-courses-button"
        >
          <ArrowLeft className="w-4 h-4" />
          Datos
        </button>

        {studyScope === 'unit' && currentMode !== 'smaExam' && (
          <span className="text-xs font-bold px-3 py-1 rounded-full bg-purple-50 text-purple-700 border border-purple-200">
            Repaso Integrador de Unidad
          </span>
        )}
      </div>

      <Suspense fallback={<p role="status" className="py-8 text-center text-sm text-slate-600">Cargando esta sección…</p>}>
      {studyScope === 'unit' && currentMode === 'smaExam' && selectedCourseId && selectedUnit ? (
        <SmaExamEntry
          courseId={selectedCourseId}
          unitId={selectedUnit.id}
        />
      ) : currentMode === 'plan' || currentMode === 'analytics' ? (
        <AnalyticsView
          document={computedActiveDoc || undefined}
          srsSummary={srsSummary}
          srsError={srsSummaryError}
          status={studyScope === 'unit' ? (unitWorkspaceState.status === 'loading' ? 'loading' : unitWorkspaceState.status === 'error' ? 'error' : 'ready') : learningStateStatus}
          error={studyScope === 'unit' ? (unitWorkspaceState.errorMessage || null) : learningStateError}
          courseTitlesMap={courseTitlesMap}
          studyScope={studyScope}
          selectedLessonId={lessonId}
          selectedUnitId={selectedUnit?.id || lessonUnitId}
          parentUnitTitle={parentUnitTitle}
          unitTitle={selectedUnit?.title || parentUnitTitle}
          onStartNextSession={handleNewStudySession}
          hasPackage={studyScope === 'unit' ? Boolean(unitWorkspaceState.package && unitWorkspaceState.package.status === 'ready') : true}
          packageStatus={studyScope === 'unit' ? unitWorkspaceState.status : 'ready'}
          onPreparePackage={handlePrepareUnitReview}
          isGeneratingReview={isGeneratingUnitReview}
          onStartSrsReview={handleStartSrsReview}
          onSelectMode={onSelectMode}
        />
      ) : studyScope === 'unit' && (unitWorkspaceState.status === 'missing' || unitWorkspaceState.status === 'stale') && currentMode !== 'guide' ? (
        /* Unidad sin paquete o desactualizada intentando ver actividades */
        <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center space-y-4 max-w-md mx-auto shadow-sm my-12 text-slate-800">
          <Sparkles className="w-12 h-12 text-indigo-600 mx-auto" />
          <h2 className="text-xl font-bold text-slate-900">
            {unitWorkspaceState.status === 'stale' ? 'Repaso de unidad desactualizado' : 'Repaso de unidad no preparado'}
          </h2>
          <p className="text-sm text-slate-500 font-medium">
            {unitWorkspaceState.status === 'stale'
              ? 'El contenido de las lecciones ha cambiado. Por favor, actualiza las actividades de repaso.'
              : 'Genera las actividades de repaso integrador para practicar todos los conceptos de la unidad.'}
          </p>
          <button
            onClick={handlePrepareUnitReview}
            disabled={isGeneratingUnitReview}
            className="flex items-center gap-2 mx-auto px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-sm shadow-md shadow-indigo-200 transition-all"
          >
            {isGeneratingUnitReview ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            <span>{isGeneratingUnitReview ? 'Preparando repaso...' : unitWorkspaceState.status === 'stale' ? 'Actualizar Repaso' : 'Preparar Repaso'}</span>
          </button>
        </div>
      ) : studyScope === 'lesson' && lessonId && studyPackageState.status !== 'ready' ? (
        /* Lección sin paquete cargado */
        <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center space-y-4 max-w-md mx-auto shadow-sm my-12 text-slate-800">
          {studyPackageState.status === 'loading' && (
            <>
              <div className="w-12 h-12 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto" />
              <h2 className="text-xl font-bold text-slate-900">{studyLoadingMessage}</h2>
              <p className="text-sm text-slate-500 font-medium">Estamos preparando tus actividades de estudio personalizadas...</p>
            </>
          )}
          {studyPackageState.status === 'missing' && (
            <>
              <BookOpen className="w-12 h-12 text-amber-500 mx-auto" />
              <h2 className="text-xl font-bold text-slate-900">Paquete de actividades no generado</h2>
              <p className="text-sm text-slate-500 font-medium">
                {studyPackageState.errorMessage || 'Esta lección todavía no tiene actividades de estudio preparadas.'}
              </p>
              <button
                onClick={onBackToCourses}
                className="flex items-center gap-2 mx-auto px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm shadow-md shadow-indigo-200"
              >
                <ArrowLeft className="w-4 h-4" />
                Ir a Datos
              </button>
            </>
          )}
          {studyPackageState.status === 'stale' && (
            <>
              <BookOpen className="w-12 h-12 text-yellow-500 mx-auto" />
              <h2 className="text-xl font-bold text-slate-900">Paquete de estudio desactualizado</h2>
              <p className="text-sm text-slate-500 font-medium">
                El contenido original de la lección ha cambiado.
                Por favor, regenera las actividades para continuar.
              </p>
              <button
                onClick={onBackToCourses}
                className="flex items-center gap-2 mx-auto px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm shadow-md shadow-indigo-200"
              >
                <ArrowLeft className="w-4 h-4" />
                Ir a Datos
              </button>
            </>
          )}
          {studyPackageState.status === 'error' && (
            <>
              <BookOpen className="w-12 h-12 text-red-500 mx-auto" />
              <h2 className="text-xl font-bold text-slate-900">Fallo al cargar el paquete</h2>
              <p className="text-sm text-slate-500 font-medium">{studyPackageState.errorMessage || "Ocurrió un error inesperado al procesar las actividades."}</p>
              <button
                onClick={handleRetryStudyPackage}
                className="flex items-center gap-2 mx-auto px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm shadow-md shadow-indigo-200"
              >
                <Loader2 className="w-4 h-4" />
                Reintentar actividades
              </button>
              <button
                onClick={onBackToCourses}
                className="flex items-center gap-2 mx-auto px-5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-sm"
              >
                <ArrowLeft className="w-4 h-4" />
                Volver a Datos
              </button>
            </>
          )}
        </div>
      ) : computedActiveDoc ? (
        <>
          {(studyScope === 'lesson' && !hasStudySession && currentMode !== 'guide') ||
           (studyScope === 'unit' && unitWorkspaceState.package?.status === 'ready' && !unitWorkspaceState.session && currentMode !== 'guide') ? (
            <div className="bg-white rounded-3xl border border-slate-200 p-10 text-center space-y-3 max-w-md mx-auto shadow-sm my-12 text-slate-800">
              <div className="w-10 h-10 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto" />
              <h2 className="text-lg font-bold text-slate-900">
                {studyScope === 'unit' ? 'Preparando la ronda de esta unidad...' : 'Preparando las actividades...'}
              </h2>
              <p className="text-sm text-slate-500">
                {studyScope === 'unit'
                  ? 'La guía de la unidad ya está disponible. La ronda de actividades se abrirá en unos segundos.'
                  : 'La guía ya está disponible. Las actividades prácticas se abrirán en unos segundos.'}
              </p>
            </div>
          ) : (
            <>
              {currentMode === 'guide' && <StudyGuideView document={computedActiveDoc} />}
              {currentMode === 'flashcards' && (
                <FlashcardsView
                  document={computedActiveDoc}
                  onStudyActivityResult={handleStudyActivityResult}
                  onNewSession={handleNewStudySession}
                />
              )}
              {currentMode === 'quiz' && (
                <QuizView
                  document={computedActiveDoc}
                  onStudyActivityResult={handleStudyActivityResult}
                  onNewSession={handleNewStudySession}
                />
              )}
              {currentMode === 'arcade' && (
                <ArcadeView
                  document={computedActiveDoc}
                  onStudyActivityResult={handleStudyActivityResult}
                  onNewSession={handleNewStudySession}
                />
              )}
              {currentMode === 'tutor' && <TutorChatView document={computedActiveDoc} />}
            </>
          )}
        </>
      ) : (
        <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center space-y-4 max-w-md mx-auto shadow-sm my-12 text-slate-800">
          <BookOpen className="w-12 h-12 text-indigo-500 mx-auto animate-bounce" />
          <h2 className="text-xl font-bold text-slate-900">
            {studyScope === 'unit'
              ? (unitLessonCount === 0 ? 'Unidad sin lecciones' : 'Cargando contenido de la unidad...')
              : 'Lección sin contenido analizado'}
          </h2>
          <p className="text-sm text-slate-500">
            {studyScope === 'unit'
              ? (unitLessonCount === 0 ? 'Añade lecciones con contenido a la unidad para repasarla.' : 'Estamos preparando el contenido para el repaso de la unidad.')
              : 'Sube un archivo TXT en la lección desde Datos para comenzar.'}
          </p>
          <button
            onClick={onBackToCourses}
            className="flex items-center gap-2 mx-auto px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm shadow-md shadow-indigo-200"
          >
            <ArrowLeft className="w-4 h-4" />
            Volver a Datos
          </button>
        </div>
      )}
      </Suspense>
    </div>
  );
}
