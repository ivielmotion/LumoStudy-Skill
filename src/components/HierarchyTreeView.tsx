import React, { useState, useEffect } from 'react';
import { ChevronDown, ChevronRight, Plus, Folder, FileText, Upload, BookOpen, Loader2, Trash2, MoreVertical, CheckCircle2, AlertCircle, X } from 'lucide-react';
import { MaterialRetryButton } from './MaterialRetryButton';

interface MaterialInfo {
  id: string;
  title: string;
  fileName: string;
  uploadedAt: string;
  status?: 'processing' | 'ready' | 'error';
}

interface LessonInfo {
  id: string;
  unitId: string;
  title: string;
  order: number;
  summary: string;
  knowledgeItems: any[];
  materials: MaterialInfo[];
}

interface UnitInfo {
  id: string;
  courseId: string;
  title: string;
  order: number;
  lessons: LessonInfo[];
}

interface HierarchyInfo {
  id: string;
  title: string;
  description: string;
  units: UnitInfo[];
}

export interface UnitDocumentUploadResult {
  succeeded: number;
  failedFileNames: string[];
}

interface HierarchyTreeViewProps {
  hierarchy: HierarchyInfo | null;
  selectedLessonId: string | null;
  onSelectLesson: (lesson: LessonInfo) => void;
  onCreateUnit: (title: string) => Promise<void>;
  onDeleteCourse: (courseId: string) => Promise<void>;
  onCreateLesson: (unitId: string, title: string) => Promise<void>;
  onUploadDocuments: (unitId: string, files: File[]) => Promise<UnitDocumentUploadResult>;
  onUploadClick: (lessonId: string) => void;
  processingLessonId?: string | null;
  onRetryMaterial?: (materialId: string, lessonId: string) => Promise<void>;
  onDeleteMaterial?: (materialId: string, lessonId: string) => Promise<void>;
  onRenameUnit: (unitId: string, title: string) => Promise<void>;
  onDeleteUnit: (unitId: string) => Promise<void>;
  onRenameLesson: (lessonId: string, title: string) => Promise<void>;
  onDeleteLesson: (lessonId: string) => Promise<void>;
  onPrepareExam?: (unitId: string) => void;
  onResetUnitProgress?: (unitId: string) => Promise<void>;
}

export const HierarchyTreeView: React.FC<HierarchyTreeViewProps> = ({
  hierarchy,
  selectedLessonId,
  onSelectLesson,
  onCreateUnit,
  onDeleteCourse,
  onCreateLesson,
  onUploadDocuments,
  onUploadClick,
  processingLessonId,
  onDeleteMaterial,
  onRetryMaterial,
  onRenameUnit,
  onDeleteUnit,
  onRenameLesson,
  onDeleteLesson,
  onPrepareExam,
  onResetUnitProgress
}) => {
  const [expandedUnits, setExpandedUnits] = useState<Record<string, boolean>>({});
  const [showAddUnitForm, setShowAddUnitForm] = useState(false);
  const [newUnitTitle, setNewUnitTitle] = useState('');
  const [addingUnit, setAddingUnit] = useState(false);

  const [activeMenu, setActiveMenu] = useState<{ type: 'course' | 'unit' | 'lesson'; id: string } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');

  const [activeAddLessonUnitId, setActiveAddLessonUnitId] = useState<string | null>(null);
  const [newLessonTitle, setNewLessonTitle] = useState('');
  const [addingLesson, setAddingLesson] = useState(false);
  const [uploadingUnitId, setUploadingUnitId] = useState<string | null>(null);
  const [unitUploadMessage, setUnitUploadMessage] = useState<Record<string, string>>({});
  const [resettingUnitId, setResettingUnitId] = useState<string | null>(null);

  // Auto-expand unit containing the selected/last-used lesson or first unit
  useEffect(() => {
    if (!hierarchy || !hierarchy.units || hierarchy.units.length === 0) return;

    const lastLessonId = localStorage.getItem(`last-lesson-for-course-${hierarchy.id}`) || selectedLessonId;
    let targetUnitId: string | null = null;

    if (lastLessonId) {
      for (const u of hierarchy.units) {
        if (u.lessons?.some((l: any) => l.id === lastLessonId)) {
          targetUnitId = u.id;
          break;
        }
      }
    }

    if (!targetUnitId && hierarchy.units.length > 0) {
      targetUnitId = hierarchy.units[0].id;
    }

    if (targetUnitId) {
      setExpandedUnits(prev => ({
        ...prev,
        [targetUnitId!]: true
      }));
    }
  }, [hierarchy?.id, selectedLessonId]);

  if (!hierarchy) {
    return (
      <div className="flex flex-col items-center justify-center p-12 text-center bg-white rounded-2xl border border-slate-200 text-slate-700 min-h-[480px] shadow-sm">
        <BookOpen className="w-12 h-12 text-indigo-500 mb-3 animate-pulse" />
        <h3 className="font-bold text-base text-slate-900">Ningún curso seleccionado</h3>
        <p className="text-slate-600 text-xs mt-1 max-w-sm">
          Selecciona un curso de la lista o crea uno nuevo para ver y gestionar sus unidades y lecciones.
        </p>
      </div>
    );
  }

  const toggleUnit = (unitId: string) => {
    setExpandedUnits(prev => ({
      ...prev,
      [unitId]: !prev[unitId]
    }));
  };

  const handleAddUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUnitTitle.trim()) return;
    setAddingUnit(true);
    try {
      await onCreateUnit(newUnitTitle.trim());
      setNewUnitTitle('');
      setShowAddUnitForm(false);
    } finally {
      setAddingUnit(false);
    }
  };

  const handleAddLesson = async (e: React.FormEvent, unitId: string) => {
    e.preventDefault();
    if (!newLessonTitle.trim()) return;
    setAddingLesson(true);
    try {
      await onCreateLesson(unitId, newLessonTitle.trim());
      setNewLessonTitle('');
      setActiveAddLessonUnitId(null);
      // Auto expand unit to show the new lesson
      setExpandedUnits(prev => ({ ...prev, [unitId]: true }));
    } finally {
      setAddingLesson(false);
    }
  };

  const handleUnitDocuments = async (
    unitId: string,
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (files.length === 0) return;

    setUploadingUnitId(unitId);
    setExpandedUnits(prev => ({ ...prev, [unitId]: true }));
    setUnitUploadMessage(prev => ({
      ...prev,
      [unitId]: `Procesando ${files.length} documento${files.length === 1 ? '' : 's'}…`
    }));

    try {
      const result = await onUploadDocuments(unitId, files);
      const failedCount = result.failedFileNames.length;
      const message = failedCount === 0
        ? `${result.succeeded} lección${result.succeeded === 1 ? '' : 'es'} creada${result.succeeded === 1 ? '' : 's'} y procesada${result.succeeded === 1 ? '' : 's'}.`
        : `${result.succeeded} procesada${result.succeeded === 1 ? '' : 's'}; ${failedCount} con error: ${result.failedFileNames.join(', ')}.`;
      setUnitUploadMessage(prev => ({ ...prev, [unitId]: message }));
    } finally {
      setUploadingUnitId(null);
    }
  };

  const handleSaveRenameUnit = async (unitId: string, currentTitle: string) => {
    const trimmed = editTitle.trim();
    if (trimmed && trimmed !== currentTitle) {
      await onRenameUnit(unitId, trimmed);
    }
    setEditingId(null);
  };

  const handleSaveRenameLesson = async (lessonId: string, currentTitle: string) => {
    const trimmed = editTitle.trim();
    if (trimmed && trimmed !== currentTitle) {
      await onRenameLesson(lessonId, trimmed);
    }
    setEditingId(null);
  };

  return (
    <div className="flex flex-col h-full bg-white border border-slate-200/80 rounded-2xl shadow-sm overflow-hidden min-h-[480px]">
      {/* Header del Curso Seleccionado */}
      <div className="p-4 sm:p-5 border-b border-slate-200 bg-slate-50/80">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <span className="text-[10px] font-extrabold text-indigo-400 tracking-widest uppercase">
              Curso Seleccionado
            </span>
            <h3 className="text-base sm:text-lg font-black text-slate-900 tracking-wide mt-0.5 truncate">
              {hierarchy.title}
            </h3>
            {hierarchy.description && (
              <p className="text-slate-600 text-xs mt-1 line-clamp-2 leading-relaxed">
                {hierarchy.description}
              </p>
            )}
          </div>

          {/* Botón Añadir Unidad */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setShowAddUnitForm(prev => !prev)}
              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-sm shadow-indigo-200 transition-all duration-200 hover:scale-105"
              title="Crear nueva unidad en este curso"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nueva unidad</span>
            </button>
            <div className="relative">
              <button
                onClick={() => setActiveMenu(activeMenu?.type === 'course' ? null : { type: 'course', id: hierarchy.id })}
                className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 transition-colors"
                title="Opciones del curso"
                aria-label="Opciones del curso"
              >
                <MoreVertical className="w-4 h-4" />
              </button>
              {activeMenu?.type === 'course' && activeMenu.id === hierarchy.id && (
                <div className="absolute right-0 mt-1 w-36 bg-white border border-slate-200 rounded-lg shadow-lg z-50 py-1 text-xs">
                  <button
                    onClick={async () => {
                      setActiveMenu(null);
                      if (confirm(`¿Estás seguro de que deseas eliminar el curso "${hierarchy.title}" y todo su contenido?`)) {
                        await onDeleteCourse(hierarchy.id);
                      }
                    }}
                    className="w-full text-left px-3 py-1.5 hover:bg-red-50 text-red-600 transition-colors"
                  >
                    Eliminar curso
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Formulario compacto para Crear Unidad */}
        {showAddUnitForm && (
          <form onSubmit={handleAddUnit} className="mt-3 p-3 bg-white border border-indigo-200 rounded-xl space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-700">
                Nueva unidad
              </span>
              <button
                type="button"
                onClick={() => {
                  setNewUnitTitle('');
                  setShowAddUnitForm(false);
                }}
                className="text-slate-500 hover:text-slate-800"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <input
              type="text"
              placeholder="Nombre de la unidad..."
              value={newUnitTitle}
              onChange={e => setNewUnitTitle(e.target.value)}
              className="w-full text-xs bg-slate-50 border border-slate-300 rounded-lg px-3 py-1.5 text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-indigo-500"
              autoFocus
            />
            <div className="flex gap-2 justify-end pt-1">
              <button
                type="button"
                onClick={() => {
                  setNewUnitTitle('');
                  setShowAddUnitForm(false);
                }}
                className="px-3 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={addingUnit || !newUnitTitle.trim()}
                className="px-3.5 py-1 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold rounded-lg flex items-center gap-1 transition-all"
              >
                {addingUnit ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Crear'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Árbol Jerárquico de Unidades y Lecciones */}
      <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3 max-h-[calc(100vh-320px)] min-h-[300px]">
        {hierarchy.units.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-8 text-center text-slate-500 space-y-2 my-auto">
            <Folder className="w-8 h-8 text-slate-600" />
            <p className="text-xs">Este curso aún no tiene unidades.</p>
            <p className="text-[11px] text-slate-600">Haz clic en "Nueva unidad" arriba para añadir la primera unidad.</p>
          </div>
        ) : (
          hierarchy.units.map(unit => {
            const isExpanded = !!expandedUnits[unit.id];
            const isAddingLessonThisUnit = activeAddLessonUnitId === unit.id;

            return (
              <div
                key={unit.id}
                className="bg-slate-50/80 rounded-xl border border-slate-200 overflow-hidden transition-all duration-200 hover:border-slate-300"
              >
                {/* Cabecera Unidad */}
                <div
                  onClick={() => toggleUnit(unit.id)}
                  className="flex items-center justify-between p-3 cursor-pointer select-none bg-slate-50/80 hover:bg-slate-100 transition-colors"
                >
                  <div className="flex items-center space-x-2.5 text-slate-900 min-w-0 flex-1 pr-2">
                    {isExpanded ? (
                      <ChevronDown className="w-4 h-4 text-indigo-400 shrink-0" />
                    ) : (
                    <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                    )}
                    <Folder className="w-4 h-4 text-indigo-400 fill-indigo-500/20 shrink-0" />
                    {editingId === unit.id ? (
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        onClick={(e) => e.stopPropagation()}
                        onBlur={() => handleSaveRenameUnit(unit.id, unit.title)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveRenameUnit(unit.id, unit.title);
                          if (e.key === 'Escape') setEditingId(null);
                        }}
                        className="bg-white border border-indigo-500 text-xs text-slate-900 rounded px-2 py-0.5 focus:outline-none w-48 font-bold"
                        autoFocus
                      />
                    ) : (
                      <span className="font-bold text-xs uppercase tracking-wider text-indigo-800 truncate">
                        {unit.title}
                      </span>
                    )}
                    <span className="text-[10px] text-slate-500 shrink-0">
                      ({unit.lessons?.length || 0})
                    </span>
                  </div>

                  {/* Acciones de Unidad (Importar docs, + lección, menú ⋯) */}
                  <div className="flex items-center space-x-1 shrink-0">
                    {/* Examen de Dominio */}
                    {(() => {
                      const hasReadyExamMaterials = Boolean(unit.lessons && unit.lessons.length > 0 && unit.lessons.every(lesson => Boolean(lesson.materials && lesson.materials.length > 0 && lesson.materials.every(material => !material.status || material.status === 'ready'))));
                      return (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (hasReadyExamMaterials) {
                          onPrepareExam?.(unit.id);
                        }
                      }}
                      disabled={!hasReadyExamMaterials}
                      className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold transition-all ${
                        !hasReadyExamMaterials
                          ? 'opacity-40 cursor-not-allowed text-slate-400 bg-slate-100'
                          : 'cursor-pointer text-indigo-700 hover:text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 shadow-xs'
                      }`}
                      title={!hasReadyExamMaterials ? "Necesitas material listo en todas las lecciones" : "Preparar examen sobre toda la unidad"}
                    >
                      <BookOpen className="w-3 h-3 text-indigo-600" />
                      <span className="hidden sm:inline">Preparar examen</span>
                    </button>
                      );
                    })()}

                    {/* Importar varios documentos */}
                    <label
                      htmlFor={`unit-documents-${unit.id}`}
                      onClick={(e) => e.stopPropagation()}
                      className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold transition-all ${
                        uploadingUnitId !== null
                          ? 'cursor-not-allowed text-slate-400 bg-slate-100'
                          : 'cursor-pointer text-emerald-700 hover:text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200'
                      }`}
                      title="Importar documentos TXT para crear lecciones automáticamente"
                    >
                      {uploadingUnitId === unit.id ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Upload className="w-3 h-3" />
                      )}
                      <span className="hidden sm:inline">Importar docs</span>
                    </label>
                    <input
                      id={`unit-documents-${unit.id}`}
                      type="file"
                      accept=".txt"
                      multiple
                      disabled={uploadingUnitId !== null}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => handleUnitDocuments(unit.id, e)}
                      className="hidden"
                    />

                    {/* Añadir Lección */}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveAddLessonUnitId(isAddingLessonThisUnit ? null : unit.id);
                      }}
                      className="p-1 hover:bg-indigo-50 rounded-lg text-indigo-600 hover:text-indigo-800 transition-colors"
                      title="Añadir lección a esta unidad"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>

                    {/* Menú de opciones de unidad (⋯) */}
                    <div className="relative">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveMenu(activeMenu?.id === unit.id ? null : { type: 'unit', id: unit.id });
                        }}
                        className="p-1 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-slate-800 transition-colors"
                        title="Opciones de la unidad"
                      >
                        <MoreVertical className="w-3.5 h-3.5" />
                      </button>
                      {activeMenu?.type === 'unit' && activeMenu.id === unit.id && (
                        <div className="absolute right-0 mt-1 w-36 bg-white border border-slate-200 rounded-lg shadow-lg z-50 py-1 text-xs">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingId(unit.id);
                              setEditTitle(unit.title);
                              setActiveMenu(null);
                            }}
                            className="w-full text-left px-3 py-1.5 hover:bg-slate-50 text-slate-700 transition-colors"
                          >
                            Renombrar
                          </button>
                          {onResetUnitProgress && (
                            <button
                              onClick={async (e) => {
                                e.stopPropagation();
                                setActiveMenu(null);
                                if (
                                  confirm(
                                    `Esto borrará las respuestas, estadísticas y progreso de esta unidad y sus lecciones. Se conservarán los documentos, conceptos y actividades generadas. No se gastarán tokens. ¿Quieres continuar?`
                                  )
                                ) {
                                  setResettingUnitId(unit.id);
                                  try {
                                    await onResetUnitProgress(unit.id);
                                    setUnitUploadMessage(prev => ({
                                      ...prev,
                                      [unit.id]: 'Repaso restablecido. El contenido generado se conservó.'
                                    }));
                                  } catch (err: any) {
                                    alert(err.message || 'Error al restablecer el progreso de la unidad');
                                  } finally {
                                    setResettingUnitId(null);
                                  }
                                }
                              }}
                              disabled={resettingUnitId === unit.id}
                              className="w-full text-left px-3 py-1.5 hover:bg-amber-50 text-amber-700 transition-colors disabled:opacity-50"
                            >
                              {resettingUnitId === unit.id ? 'Restableciendo...' : 'Restablecer repaso'}
                            </button>
                          )}
                          <button
                            onClick={async (e) => {
                              e.stopPropagation();
                              setActiveMenu(null);
                              if (confirm(`¿Estás seguro de que deseas eliminar la unidad "${unit.title}" y todas sus lecciones?`)) {
                                await onDeleteUnit(unit.id);
                              }
                            }}
                            className="w-full text-left px-3 py-1.5 hover:bg-red-50 text-red-600 transition-colors"
                          >
                            Eliminar
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Banner de Resultado de Carga Múltiple */}
                {unitUploadMessage[unit.id] && (
                  <div className={`px-3 py-1.5 border-t border-slate-800 text-[10px] font-semibold flex items-center justify-between ${
                    unitUploadMessage[unit.id].includes('con error')
                      ? 'bg-amber-50 text-amber-700'
                      : 'bg-emerald-50 text-emerald-700'
                  }`}>
                    <span>{unitUploadMessage[unit.id]}</span>
                    <button
                      onClick={() => setUnitUploadMessage(prev => {
                        const copy = { ...prev };
                        delete copy[unit.id];
                        return copy;
                      })}
                      className="hover:opacity-75 text-slate-400"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}

                {/* Formulario compacto para Crear Lección */}
                {isAddingLessonThisUnit && (
                  <form
                    onSubmit={(e) => handleAddLesson(e, unit.id)}
                    className="p-2.5 bg-white border-t border-b border-indigo-200 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-700">
                        Nueva lección
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setNewLessonTitle('');
                          setActiveAddLessonUnitId(null);
                        }}
                        className="text-slate-500 hover:text-slate-800"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="Nombre de la lección..."
                        value={newLessonTitle}
                        onChange={e => setNewLessonTitle(e.target.value)}
                        className="flex-1 text-xs bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1 text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white focus:border-indigo-500"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setNewLessonTitle('');
                          setActiveAddLessonUnitId(null);
                        }}
                        className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg transition-colors"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={addingLesson || !newLessonTitle.trim()}
                        className="px-3 py-1 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold rounded-lg flex items-center gap-1 transition-all"
                      >
                        {addingLesson ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Crear'}
                      </button>
                    </div>
                  </form>
                )}

                {/* Lista de Lecciones de la Unidad */}
                {isExpanded && (
                  <div className="border-t border-slate-200 bg-slate-50/80 p-2 space-y-1.5">
                    {unit.lessons.length === 0 ? (
                      <p className="text-slate-500 text-xs italic py-2 pl-7">Sin lecciones todavía.</p>
                    ) : (
                      unit.lessons.map(lesson => {
                        const isSelected = selectedLessonId === lesson.id;
                        const materials = lesson.materials || [];
                        const hasMaterial = materials.length > 0;
                        const failed = (item: typeof materials[number]) => item.status === 'error' || item.processingJob === 'error';
                        const material = materials.find(failed) || materials[0];
                        const status = processingLessonId === lesson.id || materials.some(item =>
                          item.processingJob === 'queued' || item.processingJob === 'running' ||
                          (item.status === 'processing' && !item.processingJob)
                        ) ? 'processing' : !hasMaterial ? null : materials.every(failed) ? 'error' : 'ready';

                        return (
                          <div
                            key={lesson.id}
                            onClick={() => {
                              if (!hasMaterial || status === 'processing' || status === 'error') return;
                              onSelectLesson(lesson);
                            }}
                            className={`flex flex-col p-2.5 rounded-xl cursor-pointer transition-all duration-200 ${
                              isSelected
                                ? 'bg-indigo-50/70 border border-indigo-500 ring-1 ring-indigo-200 shadow-sm'
                                : 'bg-white hover:bg-slate-50 border border-slate-200'
                            }`}
                          >
                            {/* Fila Principal de la Lección */}
                            <div className="flex items-center justify-between gap-3">
                              <div className="flex items-center space-x-2.5 min-w-0 flex-1">
                                <BookOpen className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-indigo-400' : 'text-slate-400'}`} />
                                {editingId === lesson.id ? (
                                  <input
                                    type="text"
                                    value={editTitle}
                                    onChange={(e) => setEditTitle(e.target.value)}
                                    onClick={(e) => e.stopPropagation()}
                                    onBlur={() => handleSaveRenameLesson(lesson.id, lesson.title)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') handleSaveRenameLesson(lesson.id, lesson.title);
                                      if (e.key === 'Escape') setEditingId(null);
                                    }}
                                    className="bg-white border border-indigo-500 text-xs text-slate-900 rounded px-2 py-0.5 focus:outline-none w-44 font-semibold"
                                    autoFocus
                                  />
                                ) : (
                                  <span className={`text-xs font-semibold truncate ${isSelected ? 'text-indigo-950' : 'text-slate-900'}`}>
                                    {lesson.title}
                                  </span>
                                )}
                              </div>

                              {/* Estado y Acciones de Materiales en la misma fila */}
                              <div className="flex items-center space-x-2 shrink-0">
                                {status === 'processing' && (
                                  <div
                                    onClick={(e) => e.stopPropagation()}
                                    className="flex items-center space-x-1 px-2 py-0.5 text-[10px] font-bold bg-indigo-50 text-indigo-700 rounded-md border border-indigo-200"
                                  >
                                    <Loader2 className="w-3 h-3 animate-spin text-indigo-400" />
                                    <span>PROCESANDO...</span>
                                  </div>
                                )}
                                {status === null && (
                                  <>
                                    <div
                                      onClick={(e) => e.stopPropagation()}
                                      className="flex items-center space-x-1 px-2 py-0.5 text-[10px] font-bold bg-slate-100 text-slate-600 rounded-md border border-slate-200"
                                      title="Esta lección todavía no tiene material"
                                    >
                                      <Upload className="w-3 h-3" />
                                      <span>SIN MATERIAL</span>
                                    </div>
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onUploadClick(lesson.id);
                                      }}
                                      className="p-1 text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 rounded-md transition-colors"
                                      title="Subir material de estudio (.txt)"
                                      aria-label="Subir material"
                                    >
                                      <Upload className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                                {status === 'ready' && (
                                  <div
                                    onClick={(e) => e.stopPropagation()}
                                    className="flex items-center space-x-1 px-2 py-0.5 text-[10px] font-bold bg-emerald-50 text-emerald-700 rounded-md border border-emerald-200"
                                    title="Material procesado y listo para estudiar"
                                  >
                                    <CheckCircle2 className="w-3 h-3" />
                                    <span>✓ LISTA</span>
                                  </div>
                                )}
                                {status === 'error' && (
                                  <div
                                    onClick={(e) => e.stopPropagation()}
                                    className="flex items-center space-x-1.5"
                                  >
                                      <div className="flex items-center space-x-1 px-2 py-0.5 text-[10px] font-bold bg-red-50 text-red-700 rounded-md border border-red-200">
                                      <AlertCircle className="w-3 h-3" />
                                      <span>⚠ ERROR</span>
                                    </div>
                                    {onRetryMaterial && material && <MaterialRetryButton onRetry={() => onRetryMaterial(material.id, lesson.id)} />}
                                    {onDeleteMaterial && material?.status === 'error' && (
                                      <button
                                        onClick={async (e) => {
                                          e.stopPropagation();
                                          await onDeleteMaterial(material.id, lesson.id);
                                        }}
                                        className="flex items-center space-x-1 px-2 py-0.5 text-[10px] font-bold bg-red-50 hover:bg-red-100 text-red-700 rounded border border-red-200 transition-colors"
                                        title="Eliminar material fallido"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                        <span>Eliminar</span>
                                      </button>
                                    )}
                                  </div>
                                )}

                                {/* Menú de Opciones de Lección (⋯) */}
                                <div className="relative">
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setActiveMenu(activeMenu?.id === lesson.id ? null : { type: 'lesson', id: lesson.id });
                                    }}
                                    className="p-1 hover:bg-slate-100 rounded-md text-slate-500 hover:text-slate-800 transition-colors"
                                    title="Opciones de la lección"
                                  >
                                    <MoreVertical className="w-3.5 h-3.5" />
                                  </button>
                                  {activeMenu?.type === 'lesson' && activeMenu.id === lesson.id && (
                                    <div className="absolute right-0 mt-1 w-28 bg-white border border-slate-200 rounded-lg shadow-lg z-50 py-1 text-xs">
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setEditingId(lesson.id);
                                          setEditTitle(lesson.title);
                                          setActiveMenu(null);
                                        }}
                                        className="w-full text-left px-3 py-1.5 hover:bg-slate-50 text-slate-700 transition-colors"
                                      >
                                        Renombrar
                                      </button>
                                      <button
                                        onClick={async (e) => {
                                          e.stopPropagation();
                                          setActiveMenu(null);
                                          if (confirm(`¿Estás seguro de que deseas eliminar la lección "${lesson.title}"?`)) {
                                            await onDeleteLesson(lesson.id);
                                          }
                                        }}
                                        className="w-full text-left px-3 py-1.5 hover:bg-red-50 text-red-600 transition-colors"
                                      >
                                        Eliminar
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            </div>

                            {/* Respaldo para múltiples materiales si existieran */}
                            {materials.length > 1 && (
                              <div className="mt-2 pl-6 space-y-1 border-t border-slate-200 pt-1.5">
                                {materials.map(m => (
                                  <div key={m.id} className="flex items-center justify-between gap-1 text-[10px] text-slate-600">
                                    <div className="flex items-center space-x-1.5 min-w-0">
                                      <FileText className="w-3 h-3 text-indigo-400/70 shrink-0" />
                                      <span className="truncate" title={m.fileName}>{m.title}</span>
                                    </div>
                                    {failed(m) && onRetryMaterial && (status !== 'error' || m !== material) && (
                                      <MaterialRetryButton disabled={status === 'processing'} onRetry={() => onRetryMaterial(m.id, lesson.id)} />
                                    )}
                                    {m.status === 'error' && onDeleteMaterial && (
                                      <button
                                        onClick={async (e) => {
                                          e.stopPropagation();
                                          await onDeleteMaterial(m.id, lesson.id);
                                        }}
                                        className="p-1 text-red-400 hover:text-red-300 hover:bg-red-500/15 rounded"
                                        title="Eliminar material"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
