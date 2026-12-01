import React, { useState, useEffect, useRef } from 'react';
import { Upload, FileText, CheckCircle2, AlertCircle, Loader2, Sparkles, X, FileCheck } from 'lucide-react';
import { ProcessedDocument, Lesson, StudyPackage, StudySession } from '../types';
import { processDocumentFile, uploadMaterialToLesson } from '../services/api';
import { sound } from '../utils/audio';
import { LessonMaterialRequestError, retryLessonMaterial } from '../services/lessonMaterialApi';
import { readStudyTextFile, STUDY_TEXT_FILE_LIMIT_MB, validateStudyTextFile, validateStudyText } from '../study/studyTextFile';

interface DocumentUploaderProps {
  onClose: () => void;
  onDocumentAdded: (doc: ProcessedDocument) => void;
  lessonId?: string | null;
  onMaterialAdded?: (material: any, updatedLesson: Lesson, studyPackage?: StudyPackage, studySession?: StudySession) => void;
  onMaterialProcessingStart?: (lessonId: string) => void;
  onMaterialProcessingEnd?: (lessonId: string, refreshHierarchy?: boolean) => void;
}

export const DocumentUploader: React.FC<DocumentUploaderProps> = ({
  onClose,
  onDocumentAdded,
  lessonId,
  onMaterialAdded,
  onMaterialProcessingStart,
  onMaterialProcessingEnd
}) => {
  const [activeTab, setActiveTab] = useState<'upload' | 'paste'>('upload');
  const [file, setFile] = useState<File | null>(null);
  const [pastedText, setPastedText] = useState('');
  const [docTitle, setDocTitle] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [processingStage, setProcessingStage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [retryMaterialId, setRetryMaterialId] = useState<string>();

  const abortControllerRef = useRef<AbortController | null>(null);
  const processingLessonIdRef = useRef<string | null>(null);

  const notifyMaterialProcessingEnd = (refreshHierarchy = true) => {
    const processingLessonId = processingLessonIdRef.current;
    if (!processingLessonId) return;
    processingLessonIdRef.current = null;
    onMaterialProcessingEnd?.(processingLessonId, refreshHierarchy);
  };

  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  const handleCancelOrClose = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    notifyMaterialProcessingEnd(true);
    setIsLoading(false);
    setProcessingStage('');
    setErrorMessage('');
    onClose();
  };

  const selectFile = (selected: File) => {
    setRetryMaterialId(undefined);
    const error = validateStudyTextFile(selected);
    setFile(error ? null : selected);
    setErrorMessage(error ?? '');
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0];
    if (selected) selectFile(selected);
  };

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    const selected = event.dataTransfer.files[0];
    if (selected) selectFile(selected);
  };

  const handleProcessUpload = async () => {
    if (abortControllerRef.current) return;

    const selectedFile = activeTab === 'upload' ? file : null;
    if (!retryMaterialId && !selectedFile && activeTab === 'upload') {
      setErrorMessage('Por favor selecciona un archivo TXT.');
      return;
    }
    const textError = !retryMaterialId && activeTab === 'paste' ? validateStudyText(pastedText) : undefined;
    if (textError) {
      setErrorMessage(textError);
      return;
    }

    setIsLoading(true);
    setErrorMessage('');

    if (lessonId && onMaterialAdded) {
      processingLessonIdRef.current = lessonId;
      onMaterialProcessingStart?.(lessonId);
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      setProcessingStage(retryMaterialId ? 'Retomando el material guardado…' : selectedFile ? 'Leyendo archivo TXT…' : 'Preparando el texto…');
      const text = retryMaterialId ? '' : selectedFile ? await readStudyTextFile(selectedFile) : pastedText;
      controller.signal.throwIfAborted();
      const title = selectedFile?.name || docTitle.trim() || 'Texto de Estudio';
      if (!retryMaterialId) setProcessingStage('Analizando el material con IA…');

      if (lessonId && onMaterialAdded) {
        const result = retryMaterialId
          ? await retryLessonMaterial(lessonId, retryMaterialId, controller.signal)
          : await uploadMaterialToLesson(lessonId, title, text, controller.signal);
        controller.signal.throwIfAborted();
        abortControllerRef.current = null;
        onMaterialAdded(result.material, result.lesson, result.studyPackage, result.studySession);
        notifyMaterialProcessingEnd();
        setIsLoading(false);
        if (result.stage === 'activities') {
          setRetryMaterialId(result.material.id);
          setErrorMessage('El TXT está guardado. Puedes reintentar la preparación de las actividades.');
          sound.playWrong();
          return;
        }
        sound.playCorrect();
        onClose();
        return;
      }

      const processedDoc = await processDocumentFile(title, text, controller.signal);
      controller.signal.throwIfAborted();
      abortControllerRef.current = null;
      sound.playCorrect();
      onDocumentAdded(processedDoc);
      setIsLoading(false);
      onClose();
    } catch (err: any) {
      if (controller.signal.aborted) return;
      abortControllerRef.current = null;
      notifyMaterialProcessingEnd();
      console.error(err);
      sound.playWrong();
      if (err instanceof LessonMaterialRequestError && err.materialId) setRetryMaterialId(err.materialId);
      setErrorMessage(err.message || 'No se pudo procesar el documento.');
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-md animate-fade-in">
      <div role="dialog" aria-modal="true" aria-labelledby="upload-dialog-title" className="relative w-full max-w-2xl bg-white border border-slate-200 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]">
        
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-slate-200 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-indigo-50 text-indigo-600 border border-indigo-100 shadow-xs">
              <Upload className="w-5 h-5" />
            </div>
            <div>
              <h2 id="upload-dialog-title" className="text-lg font-bold text-slate-900">Subir Material de Estudio</h2>
              <p className="text-xs text-slate-500 font-medium">Archivos TXT o texto libre para generar la suite de estudio</p>
            </div>
          </div>
          <button
            onClick={handleCancelOrClose}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
            id="close-upload-modal-button"
            aria-label="Cerrar formulario"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Buttons */}
        <div className="flex border-b border-slate-200 bg-slate-50/50 px-6 pt-3 gap-2">
          <button
            onClick={() => { setActiveTab('upload'); setRetryMaterialId(undefined); setErrorMessage(''); }}
            className={`pb-3 px-4 text-xs sm:text-sm font-bold border-b-2 transition-all flex items-center gap-2 ${
              activeTab === 'upload'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <FileText className="w-4 h-4" />
            <span>Archivo TXT</span>
          </button>

          <button
            onClick={() => { setActiveTab('paste'); setRetryMaterialId(undefined); setErrorMessage(''); }}
            className={`pb-3 px-4 text-xs sm:text-sm font-bold border-b-2 transition-all flex items-center gap-2 ${
              activeTab === 'paste'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <FileCheck className="w-4 h-4" />
            <span>Pegar Texto</span>
          </button>
        </div>

        {/* Tab Content */}
        <div className="p-6 overflow-y-auto flex-1 space-y-4">
          
          {errorMessage && (
            <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {activeTab === 'upload' && (
            <div className="space-y-4">
              <div
                onDragOver={event => event.preventDefault()}
                onDrop={handleDrop}
                className={`border-2 border-dashed rounded-2xl p-8 text-center flex flex-col items-center justify-center gap-3 transition-colors ${
                  file
                    ? 'border-indigo-500 bg-indigo-50/50'
                    : 'border-slate-200 hover:border-indigo-300 bg-slate-50'
                }`}
              >
                <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 border border-indigo-100 flex items-center justify-center shadow-xs">
                  <Upload className="w-6 h-6" />
                </div>
                <div>
                  <p className="text-sm font-bold text-slate-900">
                    {file ? file.name : 'Arrastra tu archivo aquí o haz clic para examinar'}
                  </p>
                  <p className="text-xs text-slate-500 mt-1 font-medium">
                    Soporta documentos TXT (hasta {STUDY_TEXT_FILE_LIMIT_MB} MB)
                  </p>
                </div>

                <label className="cursor-pointer px-4 py-2.5 rounded-xl bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 border border-slate-200 shadow-xs transition-colors">
                  Examinar Equipo
                  <input
                    type="file"
                    accept=".txt"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </label>
              </div>

              {file && (
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs text-slate-700 font-medium shadow-xs">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span className="font-bold truncate max-w-xs">{file.name}</span>
                    <span className="text-slate-400">({(file.size / 1024).toFixed(1)} KB)</span>
                  </div>
                  <button
                    onClick={() => setFile(null)}
                    className="text-slate-400 hover:text-slate-700 font-bold"
                  >
                    Remover
                  </button>
                </div>
              )}
            </div>
          )}

          {activeTab === 'paste' && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Título del Documento
                </label>
                <input
                  type="text"
                  placeholder="Ej. Apuntes de Farmacología - Tema 3"
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs sm:text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white transition-all font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Texto o Contenido Completo
                </label>
                <textarea
                  rows={8}
                  placeholder="Pega aquí tus apuntes, artículos, resúmenes o capítulos en texto plano..."
                  value={pastedText}
                  onChange={(e) => setPastedText(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs sm:text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white font-mono transition-all"
                />
              </div>
            </div>
          )}

          {/* Loading Indicator */}
          {isLoading && (
            <div className="p-6 rounded-2xl bg-indigo-50 border border-indigo-100 text-center space-y-3">
              <div className="flex justify-center">
                <Loader2 className="w-8 h-8 text-indigo-600 animate-spin" />
              </div>
              <div>
                <p className="text-sm font-bold text-indigo-900">Procesando Documento con IA</p>
                <p className="text-xs text-indigo-700 mt-1 font-medium">{processingStage}</p>
              </div>
            </div>
          )}

        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-3">
          <button
            onClick={handleCancelOrClose}
            className="px-4 py-2 rounded-xl text-xs font-bold text-slate-500 hover:text-slate-800 hover:bg-slate-200/60 transition-colors"
          >
            {lessonId && isLoading ? 'Cerrar y seguir en segundo plano' : 'Cancelar'}
          </button>
          <button
            onClick={handleProcessUpload}
            disabled={isLoading}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs sm:text-sm shadow-md shadow-indigo-200 transition-all disabled:opacity-50"
            id="submit-process-document-button"
          >
            <Sparkles className="w-4 h-4 text-amber-300" />
            <span>{retryMaterialId ? 'Reintentar' : 'Generar Suite de Estudio'}</span>
          </button>
        </div>

      </div>
    </div>
  );
};
