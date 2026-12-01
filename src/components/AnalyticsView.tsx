import React from 'react';
import {
  RotateCw,
  Loader2,
  XCircle,
  AlertTriangle,
  Play,
  Sparkles,
  Layers
} from 'lucide-react';
import { ProcessedDocument, SRSSummary } from '../types';

interface AnalyticsViewProps {
  document?: ProcessedDocument | null;
  srsSummary?: SRSSummary | null;
  srsError?: string | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  studyScope?: 'lesson' | 'unit' | 'course';
  parentUnitTitle?: string;
  unitTitle?: string;
  onStartNextSession?: () => void;
  hasPackage?: boolean;
  packageStatus?: 'ready' | 'stale' | 'missing' | 'error';
  onPreparePackage?: () => void;
  isGeneratingReview?: boolean;
  onStartSrsReview?: () => void;
  onSelectMode?: (mode: any) => void;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  document,
  srsSummary,
  srsError,
  status,
  error,
  studyScope = 'lesson',
  parentUnitTitle,
  unitTitle,
  onStartNextSession,
  hasPackage = true,
  packageStatus = 'ready',
  onPreparePackage,
  isGeneratingReview = false,
  onStartSrsReview,
  onSelectMode
}) => {
  // --- RENDERIZADO DE ESTADOS DE CARGA Y ERROR ---
  if (status === 'loading') {
    return (
      <div className="max-w-4xl mx-auto p-12 text-center bg-white border border-slate-200 rounded-3xl shadow-sm space-y-4 my-12 animate-fade-in">
        <Loader2 className="w-12 h-12 text-indigo-600 animate-spin mx-auto" />
        <h3 className="text-lg font-bold text-slate-900 font-sans">
          {studyScope === 'unit' ? 'Cargando Repasos SRS de la Unidad...' : studyScope === 'lesson' ? 'Cargando Repasos SRS de la Lección...' : 'Cargando Repasos SRS del Curso...'}
        </h3>
        <p className="text-xs text-slate-500 font-medium">Recuperando estado de memoria espaciada y programación de repasos.</p>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="max-w-4xl mx-auto p-12 text-center bg-white border border-slate-200 rounded-3xl shadow-sm space-y-4 my-12 animate-fade-in">
        <XCircle className="w-12 h-12 text-red-500 mx-auto" />
        <h3 className="text-lg font-bold text-slate-900 font-sans">No se pudo cargar la programación SRS</h3>
        <p className="text-xs text-red-600 font-medium">{error || 'Error inesperado del servidor.'}</p>
      </div>
    );
  }

  const isUnitScope = studyScope === 'unit';
  const isLessonScope = studyScope === 'lesson';

  const handleStartReview = () => {
    if (onStartSrsReview) {
      onStartSrsReview();
    } else if (onSelectMode) {
      onSelectMode('flashcards');
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-12 animate-fade-in">
      
      {/* CABECERA PRINCIPAL CON CONTEXTO SRS */}
      <div className="p-6 sm:p-8 rounded-3xl bg-white border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="p-3 rounded-2xl bg-purple-50 text-purple-600 border border-purple-100 shadow-xs shrink-0">
            <RotateCw className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full border bg-purple-50 text-purple-700 border-purple-200">
                {isUnitScope ? 'SRS de Unidad' : isLessonScope ? 'SRS de Lección' : 'SRS del Curso Completo'}
              </span>
              {srsSummary && !srsError && (
                <span className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                  srsSummary.dueCount > 0
                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                }`}>
                  {srsSummary.dueCount > 0 ? `${srsSummary.dueCount} pendientes hoy` : 'Repasos al día'}
                </span>
              )}
            </div>
            <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 mt-1 line-clamp-1">
              {isUnitScope
                ? (unitTitle || 'Repaso de Unidad')
                : isLessonScope
                ? (parentUnitTitle ? `${parentUnitTitle} › ${document?.title || 'Estudio de Lección'}` : (document?.title || 'Estudio de Lección'))
                : 'Curso Completo'}
            </h2>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Programación inteligente de repetición espaciada calculada por Supabase según tus respuestas.
            </p>
          </div>
        </div>

        {/* Acciones principales: Empezar Repaso SRS y Siguiente Ronda en unidad */}
        <div className="flex items-center gap-2 self-start sm:self-center shrink-0 flex-wrap">
          {srsSummary && srsSummary.dueCount > 0 && (
            <button
              onClick={handleStartReview}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-md shadow-indigo-200 transition-all hover:scale-105"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Empezar Repaso SRS</span>
            </button>
          )}

          {isUnitScope && (
            <>
              {hasPackage && packageStatus === 'ready' && onStartNextSession && (
                <button
                  onClick={onStartNextSession}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-purple-600 text-white hover:bg-purple-700 text-xs font-bold shadow-md shadow-purple-200 transition-all"
                  title="Generar nueva rotación de actividades de repaso"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>Siguiente Ronda</span>
                </button>
              )}
              {(!hasPackage || packageStatus === 'missing' || packageStatus === 'stale') && onPreparePackage && (
                <button
                  onClick={onPreparePackage}
                  disabled={isGeneratingReview}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-purple-600 text-white hover:bg-purple-700 text-xs font-bold shadow-md shadow-purple-200 transition-all disabled:opacity-50"
                >
                  {isGeneratingReview ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  <span>{isGeneratingReview ? 'Preparando...' : 'Preparar Repaso'}</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* ERROR DE SRS */}
      {srsError && (
        <div role="alert" className="p-5 bg-red-50 border border-red-200 rounded-3xl shadow-sm space-y-2">
          <div className="flex items-center gap-2 font-extrabold text-sm text-red-900">
            <AlertTriangle className="w-4 h-4 text-red-600" />
            No se pudo cargar la programación de repaso
          </div>
          <p className="text-xs font-medium text-red-800">
            No mostramos cifras de SRS porque la información remota no está disponible. Inténtalo de nuevo más tarde.
          </p>
        </div>
      )}

      {/* MÉTRICAS PRINCIPALES SRS */}
      {srsSummary && !srsError && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-sm text-center">
              <span className="text-2xl font-extrabold text-slate-900">{srsSummary.totalConcepts}</span>
              <span className="block text-[11px] font-bold text-slate-500 uppercase mt-0.5">Total Conceptos</span>
            </div>
            <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200 shadow-sm text-center">
              <span className="text-2xl font-extrabold text-amber-700">{srsSummary.dueCount}</span>
              <span className="block text-[11px] font-bold text-amber-700 uppercase mt-0.5">Pendientes Hoy</span>
            </div>
            <div className="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-200 shadow-sm text-center">
              <span className="text-2xl font-extrabold text-indigo-700">{srsSummary.learningCount}</span>
              <span className="block text-[11px] font-bold text-indigo-700 uppercase mt-0.5">En Aprendizaje</span>
            </div>
            <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 shadow-sm text-center">
              <span className="text-2xl font-extrabold text-emerald-700">{srsSummary.masteredCount}</span>
              <span className="block text-[11px] font-bold text-emerald-700 uppercase mt-0.5">Dominio Estable</span>
            </div>
          </div>

          {/* LISTA DE CONCEPTOS Y FECHAS DE REPASO */}
          <div className="p-6 sm:p-8 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  Conceptos en este Ámbito ({srsSummary.items.length})
                </h3>
                <p className="text-xs text-slate-500 font-medium">
                  Estado individual y fecha programada de próximo repaso
                </p>
              </div>
              {onSelectMode && (
                <button
                  onClick={() => onSelectMode('flashcards')}
                  className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Practicar en Flashcards</span>
                </button>
              )}
            </div>

            {srsSummary.items.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 font-medium bg-slate-50 border border-slate-200 rounded-2xl">
                No hay conceptos registrados para este ámbito.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[480px] overflow-y-auto pr-1">
                {srsSummary.items.map((item) => {
                  const getStatusBadge = () => {
                    switch (item.status) {
                      case 'new':
                        return <span className="text-[10px] px-2.5 py-0.5 rounded-full font-extrabold bg-blue-50 text-blue-700 border border-blue-200">Nuevo</span>;
                      case 'due':
                        return <span className="text-[10px] px-2.5 py-0.5 rounded-full font-extrabold bg-amber-50 text-amber-700 border border-amber-200">Pendiente Hoy</span>;
                      case 'learning':
                        return <span className="text-[10px] px-2.5 py-0.5 rounded-full font-extrabold bg-purple-50 text-purple-700 border border-purple-200">En Aprendizaje</span>;
                      case 'mastered':
                        return <span className="text-[10px] px-2.5 py-0.5 rounded-full font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200">Dominio Estable</span>;
                    }
                  };

                  const formattedDate = new Date(item.nextReviewAt).toLocaleDateString('es-ES', {
                    month: 'short',
                    day: 'numeric'
                  });

                  return (
                    <div
                      key={item.courseKnowledgeItemId}
                      className="p-4 rounded-2xl border border-slate-200 bg-slate-50/50 hover:bg-slate-50 flex items-center justify-between gap-3 text-xs transition-colors"
                    >
                      <div className="space-y-1 flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          {getStatusBadge()}
                          <span className="text-[10px] font-bold text-slate-500">Nivel {item.level} ({item.intervalDays}d)</span>
                        </div>
                        <p className="font-bold text-slate-900 truncate">{item.title}</p>
                      </div>

                      <div className="text-right shrink-0">
                        <span className="text-[11px] font-medium text-slate-500 block">Próximo repaso:</span>
                        <span className={`text-xs font-bold ${item.status === 'due' ? 'text-amber-700' : 'text-slate-700'}`}>
                          {formattedDate}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

    </div>
  );
};
