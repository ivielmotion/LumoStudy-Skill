import React, { useState } from 'react';
import { BookOpen, Search, Bookmark, Quote, Sparkles, CheckCircle, Lightbulb, Tag, ChevronDown, ChevronUp } from 'lucide-react';
import { ProcessedDocument, KeyConcept } from '../types';

interface StudyGuideViewProps {
  document: ProcessedDocument;
}

export const StudyGuideView: React.FC<StudyGuideViewProps> = ({ document }) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedImportance, setSelectedImportance] = useState<string>('todos');
  const [showAllConcepts, setShowAllConcepts] = useState(false);
  const [expandedConceptIds, setExpandedConceptIds] = useState<Set<string>>(new Set());

  const isUnit = document.scope === 'unit' || document.title.startsWith("Repaso:") || document.title.startsWith("Unidad:");
  const isSupportConcept = (kc: KeyConcept) => kc.isSupport === true || kc.category === 'example' || kc.category === 'case_study';
  const masteryConcepts = document.keyConcepts.filter(kc => !isSupportConcept(kc));

  const filteredConcepts = document.keyConcepts.filter((kc) => {
    const supportingText = (kc.supportingItems || []).map(item => `${item.term} ${item.definition}`).join(' ');
    const matchesSearch =
      kc.term.toLowerCase().includes(searchQuery.toLowerCase()) ||
      kc.definition.toLowerCase().includes(searchQuery.toLowerCase()) ||
      kc.category.toLowerCase().includes(searchQuery.toLowerCase()) ||
      supportingText.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (kc.sourceLessonTitles && kc.sourceLessonTitles.some(t => t.toLowerCase().includes(searchQuery.toLowerCase())));

    const matchesImportance =
      selectedImportance === 'todos' || kc.importance === selectedImportance;

    return matchesSearch && matchesImportance;
  });

  const filteredMasteryConcepts = filteredConcepts.filter(kc => !isSupportConcept(kc));
  const filteredSupportConcepts = filteredConcepts.filter(isSupportConcept);
  const linkedSupportIds = new Set(
    filteredMasteryConcepts.flatMap(kc => (kc.supportingItems || []).map(item => item.id))
  );
  const unlinkedSupportConcepts = filteredSupportConcepts.filter(kc => !linkedSupportIds.has(kc.knowledgeItemIds?.[0] || kc.id));
  const shouldPaginate = filteredMasteryConcepts.length > 12 && !searchQuery.trim() && selectedImportance === 'todos';
  const displayedConcepts = shouldPaginate && !showAllConcepts
    ? filteredMasteryConcepts.slice(0, 12)
    : filteredMasteryConcepts;

  return (
    <div className="space-y-6 max-w-5xl mx-auto pb-12 animate-fade-in">
      
      {/* Header Bento Banner */}
      <div className="p-8 rounded-3xl bg-indigo-900 text-white shadow-sm relative overflow-hidden">
        <div className="absolute -right-8 -bottom-8 w-64 h-64 bg-indigo-500 rounded-full opacity-20 blur-2xl pointer-events-none" />

        <div className="relative z-10 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-3 py-1 rounded-full bg-indigo-800/80 text-indigo-200 border border-indigo-700/80 text-xs font-bold uppercase tracking-wider">
              {document.subject}
            </span>
            <span className="text-xs text-indigo-200/80 font-medium">
              ⏱️ Lectura estimada: {document.estimatedReadingMinutes} min • {document.wordCount} palabras
            </span>
          </div>

          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
            {document.title}
          </h1>

          <p className="text-sm text-indigo-100/90 leading-relaxed max-w-3xl">
            {document.summary}
          </p>
        </div>
      </div>

      {/* Bento Controls: Filter & Search */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 p-5 rounded-2xl bg-white border border-slate-200 shadow-sm">
        {/* Search Input */}
        <div className="relative flex-1 w-full">
          <Search className="absolute left-3.5 top-3 w-4 h-4 text-slate-400" />
          <input
            type="text"
            placeholder={isUnit ? "Buscar por término, definición o lección de origen..." : "Buscar por término, definición o categoría..."}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-4 py-2.5 text-xs sm:text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white transition-all"
            id="search-concepts-input"
          />
        </div>

        {/* Filter Importance */}
        <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
          <span className="text-xs text-slate-500 font-semibold">Relevancia:</span>
          <select
            value={selectedImportance}
            onChange={(e) => setSelectedImportance(e.target.value)}
            className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
            id="filter-importance-select"
          >
            <option value="todos">Todos ({masteryConcepts.length})</option>
            <option value="alta">Alta Relevancia</option>
            <option value="media">Media Relevancia</option>
            <option value="normal">Normal</option>
          </select>
        </div>
      </div>

      {/* Concept Bento Grid */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Lightbulb className="w-5 h-5 text-amber-500" />
            <span>
              {isUnit ? `Conceptos esenciales de la unidad (${filteredMasteryConcepts.length})` : `Conceptos esenciales (${filteredMasteryConcepts.length})`}
            </span>
          </h2>
          {shouldPaginate && (
            <span className="text-xs text-slate-400 font-medium">
              Mostrando {displayedConcepts.length} de {filteredMasteryConcepts.length}
            </span>
          )}
        </div>

        {masteryConcepts.length === 0 && filteredSupportConcepts.length === 0 ? (
          <div className="p-8 text-center rounded-3xl bg-white border border-slate-200 text-slate-500 shadow-sm space-y-2">
            <p className="text-sm font-semibold text-slate-700">
              {isUnit
                ? "Esta unidad todavía no tiene conceptos preparados. Prepara sus lecciones para poder repasarla."
                : "Esta lección todavía no tiene conceptos preparados."}
            </p>
          </div>
        ) : filteredMasteryConcepts.length === 0 && filteredSupportConcepts.length === 0 ? (
          <div className="p-8 text-center rounded-3xl bg-white border border-slate-200 text-slate-500 shadow-sm">
            No se encontraron conceptos con los criterios seleccionados.
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {displayedConcepts.map((kc) => (
                <div
                  key={kc.id}
                  className="p-6 rounded-3xl bg-white border border-slate-200 shadow-sm hover:border-indigo-200 transition-all space-y-4 flex flex-col justify-between"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-bold text-base text-slate-900">
                        {kc.term}
                      </h3>
                      <span
                        className={`text-[10px] font-bold px-2.5 py-1 rounded-full shrink-0 ${
                          kc.importance === 'alta'
                            ? 'bg-amber-100 text-amber-800'
                            : kc.importance === 'media'
                            ? 'bg-indigo-50 text-indigo-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {kc.importance === 'alta' ? '🔥 Alta' : kc.importance === 'media' ? '⭐ Media' : 'Normal'}
                      </span>
                    </div>

                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                      {kc.definition}
                    </p>

                    {kc.supportingItems && kc.supportingItems.length > 0 && (
                      <div className="space-y-2">
                        <button
                          type="button"
                          onClick={() => setExpandedConceptIds(current => {
                            const next = new Set(current);
                            if (next.has(kc.id)) next.delete(kc.id);
                            else next.add(kc.id);
                            return next;
                          })}
                          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50/70 border border-amber-100 text-[11px] font-bold text-amber-800 hover:bg-amber-100/70 transition-colors"
                          aria-expanded={expandedConceptIds.has(kc.id)}
                        >
                          <span>
                            {expandedConceptIds.has(kc.id) ? 'Ocultar' : 'Ver'}{' '}
                            {kc.supportingItems.length}{' '}
                            {kc.supportingItems.length === 1 ? 'detalle o ejemplo' : 'detalles y ejemplos'}
                          </span>
                          {expandedConceptIds.has(kc.id)
                            ? <ChevronUp className="w-3.5 h-3.5" />
                            : <ChevronDown className="w-3.5 h-3.5" />}
                        </button>
                        {expandedConceptIds.has(kc.id) && (
                          <div className="p-3 rounded-2xl bg-amber-50/70 border border-amber-100 space-y-1.5">
                            {kc.supportingItems.map(item => (
                              <div key={item.id} className="text-[11px] text-slate-700">
                                <span className="font-bold text-amber-700">
                                  {item.learningRole === 'component' ? 'Detalle' : 'Ejemplo'} ·{' '}
                                </span>
                                <strong>{item.term}:</strong> {item.definition}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Tag className="w-3.5 h-3.5 text-slate-400" />
                        <span className="text-[11px] font-semibold text-slate-500">
                          {kc.category}
                        </span>
                      </div>
                    </div>

                    {/* Origen de lecciones para unidades */}
                    {kc.sourceLessonTitles && kc.sourceLessonTitles.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="text-[10px] font-bold text-slate-400">Lección:</span>
                        {kc.sourceLessonTitles.map((lessonTitle, lIdx) => (
                          <span
                            key={lIdx}
                            className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-purple-50 text-purple-700 border border-purple-200"
                            title={`Lección de origen: ${lessonTitle}`}
                          >
                            📖 {lessonTitle}
                          </span>
                        ))}
                      </div>
                    )}

                    {kc.sourceQuote && (
                      <div className="p-3 rounded-2xl bg-indigo-50/40 border border-indigo-100/60 text-[11px] text-slate-600 italic flex items-start gap-2">
                        <Quote className="w-3.5 h-3.5 text-indigo-500 shrink-0 mt-0.5" />
                        <span>"{kc.sourceQuote}"</span>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {unlinkedSupportConcepts.length > 0 && (
              <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-800">Material de apoyo</h3>
                  <p className="text-[11px] text-slate-500">Estos ejemplos ayudan a comprender, pero no cuentan como conceptos independientes.</p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {unlinkedSupportConcepts.map(kc => (
                    <div key={kc.id} className="p-3 rounded-xl bg-white border border-slate-200">
                      <div className="text-xs font-bold text-slate-800">{kc.term}</div>
                      <p className="mt-1 text-[11px] leading-relaxed text-slate-600">{kc.definition}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Toggle Ver todos los conceptos */}
            {shouldPaginate && (
              <div className="text-center pt-2">
                <button
                  onClick={() => setShowAllConcepts(!showAllConcepts)}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-all shadow-xs"
                >
                  <span>{showAllConcepts ? "Ver menos conceptos" : `Ver todos los conceptos (${filteredMasteryConcepts.length})`}</span>
                  {showAllConcepts ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Document Sections Bento Card */}
      <div className="space-y-4 pt-2">
        <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
          <BookOpen className="w-5 h-5 text-indigo-600" />
          <span>{isUnit ? "Estructura de Lecciones de la Unidad" : "Estructura de Secciones del Documento"}</span>
        </h2>

        <div className="space-y-3">
          {document.chunks.map((chunk, idx) => (
            <div key={chunk.id} className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-2">
              <span className="text-xs font-bold text-indigo-600 uppercase tracking-wider">
                {chunk.section || `Sección ${idx + 1}`}
              </span>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {chunk.text}
              </p>
            </div>
          ))}
        </div>
      </div>

    </div>
  );
};
