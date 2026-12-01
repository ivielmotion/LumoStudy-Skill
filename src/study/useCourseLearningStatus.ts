import { useEffect, useRef, useState } from 'react';
import { fetchCourseLearningState, fetchSRSSummary } from '../services/api';
import type { CourseLearningState, SRSSummary } from '../types';

export function useCourseLearningStatus(
  selectedCourseId: string | null,
  studyScope: 'lesson' | 'unit',
  lessonId?: string,
  unitId?: string
) {
  const [learningState, setLearningState] = useState<CourseLearningState | null>(null);
  const [learningStateStatus, setLearningStateStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [learningStateError, setLearningStateError] = useState<string | null>(null);

  const [srsSummary, setSrsSummary] = useState<SRSSummary | null>(null);
  const [srsSummaryError, setSrsSummaryError] = useState<string | null>(null);

  const selectedCourseIdRef = useRef(selectedCourseId);
  const srsSummaryRequestRef = useRef(0);
  useEffect(() => {
    selectedCourseIdRef.current = selectedCourseId;
  }, [selectedCourseId]);

  const getCurrentSRSScope = () => {
    if (studyScope === 'lesson' && lessonId) {
      return { lessonId: lessonId };
    }
    if (studyScope === 'unit' && unitId) {
      return { unitId: unitId };
    }
    return undefined;
  };

  const loadSRSSummary = async (
    courseId: string,
    scope?: { unitId?: string; lessonId?: string }
  ) => {
    const requestId = ++srsSummaryRequestRef.current;
    try {
      const summary = await fetchSRSSummary(courseId, undefined, scope);
      if (courseId === selectedCourseIdRef.current && requestId === srsSummaryRequestRef.current) {
        setSrsSummary(summary);
        setSrsSummaryError(null);
      }
    } catch (err: any) {
      console.warn("Aviso al cargar resumen SRS:", err);
      if (courseId === selectedCourseIdRef.current && requestId === srsSummaryRequestRef.current) {
        setSrsSummary(null);
        setSrsSummaryError(err?.message || 'No se pudo cargar la programación de repaso.');
      }
    }
  };

  const loadLearningState = async (courseId: string) => {
    setLearningStateStatus('loading');
    setLearningStateError(null);
    try {
      const state = await fetchCourseLearningState(courseId);
      if (courseId === selectedCourseIdRef.current) {
        setLearningState(state);
        setLearningStateStatus('ready');
      }
    } catch (err: any) {
      // Un curso nuevo todavía no tiene conocimiento ni progreso. Eso es un
      // estado inicial válido, no un error que deba aparecer en consola.
      if (/Conocimientos del curso .* no encontrados/i.test(err?.message || '')) {
        if (courseId === selectedCourseIdRef.current) {
          setLearningState(null);
          setLearningStateStatus('idle');
          setLearningStateError(null);
        }
        return;
      }
      console.error("Error al cargar learning state:", err);
      if (courseId === selectedCourseIdRef.current) {
        setLearningState(null);
        setLearningStateStatus('error');
        setLearningStateError(err.message || 'Error al cargar el progreso del curso');
      }
    }
  };

  useEffect(() => {
    if (selectedCourseId) {
      loadLearningState(selectedCourseId);
    } else {
      setLearningState(null);
      setLearningStateStatus('idle');
      setLearningStateError(null);
      setSrsSummary(null);
      setSrsSummaryError(null);
    }
  }, [selectedCourseId]);

  useEffect(() => {
    if (selectedCourseId) {
      // No mostrar durante la transición el SRS de la lección o unidad anterior.
      setSrsSummary(null);
      setSrsSummaryError(null);
      loadSRSSummary(selectedCourseId, getCurrentSRSScope());
    }
  }, [selectedCourseId, studyScope, lessonId, unitId]);

  return {
    learningState,
    learningStateStatus,
    learningStateError,
    srsSummary,
    srsSummaryError,
    loadLearningState,
    loadSRSSummary,
    getCurrentSRSScope
  };
}
