import { useEffect, useRef, useState } from 'react';
import { fetchUnitReviewSession, fetchUnitReviewWorkspace, generateUnitReviewPackage } from '../services/api';
import type { CourseKnowledge, CourseUnit, ReviewPackage, ReviewPackageDeliveryState, ReviewSession, UnitMasterySummary } from '../types';

type UnitReviewWorkspace = Awaited<ReturnType<typeof fetchUnitReviewWorkspace>>;
type ReportStudyError = (error: unknown, fallback: string) => void;

const LAST_UNIT_STUDY_CACHE_KEY = 'lumostudy-last-unit-review-cache';

export function useUnitReview(
  selectedCourseId: string | null,
  selectedUnit: CourseUnit | null,
  isUnitReviewActive: boolean,
  reportAppError: ReportStudyError
) {
  const [unitWorkspaceState, setUnitWorkspaceState] = useState<{
    status: 'idle' | 'loading' | 'missing' | 'stale' | 'error' | 'ready';
    package?: ReviewPackage | null;
    session?: ReviewSession | null;
    courseKnowledge?: CourseKnowledge | null;
    masterySummary?: UnitMasterySummary | null;
    deliveryState?: ReviewPackageDeliveryState | null;
    errorMessage?: string;
    isUpdatingBackground?: boolean;
  }>({ status: 'idle' });

  const [isGeneratingUnitReview, setIsGeneratingUnitReview] = useState(false);
  const unitWorkspaceCacheRef = useRef(new Map<string, UnitReviewWorkspace>());

  const loadUnitReview = async (unitId: string) => {
    if (!selectedCourseId) return;
    const cacheKey = `${selectedCourseId}:${unitId}`;
    let cached = unitWorkspaceCacheRef.current.get(cacheKey);
    if (!cached) {
      try {
        const persisted = JSON.parse(localStorage.getItem(LAST_UNIT_STUDY_CACHE_KEY) || 'null');
        if (persisted?.courseId === selectedCourseId && persisted?.unitId === unitId) {
          cached = persisted;
          unitWorkspaceCacheRef.current.set(cacheKey, cached);
        }
      } catch {
        localStorage.removeItem(LAST_UNIT_STUDY_CACHE_KEY);
      }
    }

    // Validar compatibilidad de sesión en caché
    let cachedSession = cached?.latestSession || null;
    if (cached?.reviewPackage && cachedSession) {
      if (cachedSession.packageId !== cached.reviewPackage.id) {
        cachedSession = null;
      } else {
        const packageActIds = new Set(cached.reviewPackage.activities?.map((a: any) => a.id) || []);
        if (!cachedSession.activityIds?.every((id: string) => packageActIds.has(id))) {
          cachedSession = null;
        }
      }
    }

    if (cached?.reviewPackage && cached.reviewPackage.status === 'ready') {
      setUnitWorkspaceState({
        status: 'ready',
        package: cached.reviewPackage,
        session: cachedSession,
        courseKnowledge: cached.courseKnowledge || null,
        masterySummary: cached.masterySummary || null,
        deliveryState: cached.deliveryState || null,
        isUpdatingBackground: true
      });
    } else {
      setUnitWorkspaceState({ status: 'loading', isUpdatingBackground: false });
    }

    // Carga rápida en segundo plano del espacio de trabajo
    try {
      const ws = await fetchUnitReviewWorkspace(selectedCourseId, unitId);
      unitWorkspaceCacheRef.current.set(cacheKey, ws);
      try {
        localStorage.setItem(LAST_UNIT_STUDY_CACHE_KEY, JSON.stringify(ws));
      } catch {}

      // Validar compatibilidad de sesión recibida con el paquete actual
      let validSession = ws.latestSession || null;
      if (ws.reviewPackage && validSession) {
        if (validSession.packageId !== ws.reviewPackage.id) {
          validSession = null;
        } else {
          const packageActIds = new Set(ws.reviewPackage.activities?.map((a: any) => a.id) || []);
          if (!validSession.activityIds?.every((id: string) => packageActIds.has(id))) {
            validSession = null;
          }
        }
      }

      setUnitWorkspaceState({
        status: ws.packageStatus,
        package: ws.reviewPackage,
        session: validSession,
        courseKnowledge: ws.courseKnowledge || null,
        masterySummary: ws.masterySummary,
        deliveryState: ws.deliveryState,
        isUpdatingBackground: false
      });

      // Si el paquete está listo pero no tiene sesión válida, el efecto inferior
      // solicita una sola sesión después de que este estado se haya actualizado.
      // Mantener la solicitud aquí también provocaba dos POST simultáneos al
      // entrar a una unidad cuyo paquete ya existía.
    } catch (err: any) {
      reportAppError(err, 'No se pudo actualizar el repaso de la unidad.');
      if (!cached?.reviewPackage) {
        setUnitWorkspaceState({
          status: 'error',
          errorMessage: err.message || 'Error al cargar el espacio de repaso.',
          isUpdatingBackground: false
        });
      } else {
        setUnitWorkspaceState(prev => ({ ...prev, isUpdatingBackground: false }));
      }
    }
  };

  const clearUnitReviewProgress = (unitId: string) => {
    if (!selectedCourseId) return;
    // Limpiar caché de unidad en memoria y localStorage
    const cacheKey = `${selectedCourseId}:${unitId}`;
    unitWorkspaceCacheRef.current.delete(cacheKey);
    try {
      const persisted = JSON.parse(localStorage.getItem(LAST_UNIT_STUDY_CACHE_KEY) || 'null');
      if (persisted?.courseId === selectedCourseId && persisted?.unitId === unitId) {
        localStorage.removeItem(LAST_UNIT_STUDY_CACHE_KEY);
      }
    } catch {}

    if (unitWorkspaceState.package?.unitId === unitId || selectedUnit?.id === unitId) {
      setUnitWorkspaceState(prev => ({
        ...prev,
        session: null,
        deliveryState: null,
        masterySummary: null
      }));
    }
  };

  const handlePrepareUnitReview = async () => {
    if (!selectedCourseId || !selectedUnit) return;
    setIsGeneratingUnitReview(true);
    try {
      const genRes = await generateUnitReviewPackage(selectedCourseId, selectedUnit.id);
      if (genRes.success && genRes.reviewPackage) {
        const sessRes = await fetchUnitReviewSession(selectedCourseId, selectedUnit.id);
        const ws = await fetchUnitReviewWorkspace(selectedCourseId, selectedUnit.id);
        const cacheKey = `${selectedCourseId}:${selectedUnit.id}`;
        unitWorkspaceCacheRef.current.set(cacheKey, ws);
        try {
          localStorage.setItem(LAST_UNIT_STUDY_CACHE_KEY, JSON.stringify(ws));
        } catch {}

        setUnitWorkspaceState({
          status: 'ready',
          package: genRes.reviewPackage,
          session: sessRes.session,
          courseKnowledge: ws.courseKnowledge || null,
          masterySummary: ws.masterySummary,
          deliveryState: ws.deliveryState,
          isUpdatingBackground: false
        });
      }
    } catch (err: any) {
      reportAppError(err, 'No se pudo preparar el repaso de la unidad.');
      setUnitWorkspaceState(prev => ({
        ...prev,
        status: 'error',
        errorMessage: err.message || 'Error al generar actividades de repaso con IA.'
      }));
    } finally {
      setIsGeneratingUnitReview(false);
    }
  };

  // Asegurar que si el paquete de unidad está listo pero falta sesión, se solicite de inmediato
  useEffect(() => {
    if (
      isUnitReviewActive &&
      selectedCourseId &&
      selectedUnit &&
      unitWorkspaceState.package?.status === 'ready' &&
      !unitWorkspaceState.session
    ) {
      fetchUnitReviewSession(selectedCourseId, selectedUnit.id)
        .then(sessRes => {
          setUnitWorkspaceState(prev => {
            if (prev.package && sessRes.session?.packageId === prev.package.id) {
              return { ...prev, session: sessRes.session };
            }
            return prev;
          });
        })
        .catch(err => {
          reportAppError(err, 'No se pudo preparar la siguiente sesión de la unidad.');
          setUnitWorkspaceState(prev => ({
            ...prev,
            status: 'error',
            errorMessage: err instanceof Error ? err.message : 'No se pudo preparar la sesión de la unidad.',
            isUpdatingBackground: false
          }));
        });
    }
  }, [isUnitReviewActive, selectedCourseId, selectedUnit, unitWorkspaceState.package?.id, unitWorkspaceState.package?.status, unitWorkspaceState.session]);

  const startUnitReviewSession = async () => {
    if (!selectedCourseId || !selectedUnit) return;
    try {
      const sessRes = await fetchUnitReviewSession(selectedCourseId, selectedUnit.id);
      setUnitWorkspaceState(prev => ({ ...prev, session: sessRes.session }));
    } catch (err) {
      reportAppError(err, 'No se pudo preparar la nueva sesión de la unidad.');
      setUnitWorkspaceState(prev => ({
        ...prev,
        status: 'error',
        errorMessage: err instanceof Error ? err.message : 'No se pudo preparar la nueva sesión de la unidad.'
      }));
    }
  };

  const clearUnitWorkspaceCache = (courseId: string, unitId?: string) => {
    if (unitId) {
      unitWorkspaceCacheRef.current.delete(`${courseId}:${unitId}`);
    } else {
      for (const cacheKey of unitWorkspaceCacheRef.current.keys()) {
        if (cacheKey.startsWith(`${courseId}:`)) {
          unitWorkspaceCacheRef.current.delete(cacheKey);
        }
      }
    }
    try {
      const persisted = JSON.parse(localStorage.getItem(LAST_UNIT_STUDY_CACHE_KEY) || 'null');
      if (persisted?.courseId === courseId && (!unitId || persisted.unitId === unitId)) {
        localStorage.removeItem(LAST_UNIT_STUDY_CACHE_KEY);
      }
    } catch {
      localStorage.removeItem(LAST_UNIT_STUDY_CACHE_KEY);
    }
  };

  const clearAllUnitWorkspaces = () => unitWorkspaceCacheRef.current.clear();
  const resetUnitWorkspace = () => setUnitWorkspaceState({ status: 'idle' });
  const updateUnitMastery = (masterySummary: UnitMasterySummary) => {
    setUnitWorkspaceState(previous => ({ ...previous, masterySummary }));
  };

  return {
    unitWorkspaceState,
    isGeneratingUnitReview,
    loadUnitReview,
    handlePrepareUnitReview,
    startUnitReviewSession,
    clearUnitReviewProgress,
    clearUnitWorkspaceCache,
    clearAllUnitWorkspaces,
    resetUnitWorkspace,
    updateUnitMastery
  };
}
