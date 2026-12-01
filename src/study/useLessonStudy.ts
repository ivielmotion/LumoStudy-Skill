import { useEffect, useRef, useState } from 'react';
import type { StudyPackage, StudySession } from '../types';
import { fetchStudyPackage, fetchStudySession, fetchStudySessionOutcomeState, generateStudyPackage } from '../services/api';
import { STUDY_PACKAGE_GENERATOR_VERSION } from '../config/studyPackageVersion';

type StudyLesson = {
  id: string;
  materials?: Array<{ status?: string }>;
};

type ReportStudyError = (error: unknown, fallback: string) => void;

const LAST_STUDY_CACHE_KEY = 'lumostudy-last-study-cache';
const SUPPORTED_STUDY_PACKAGE_GENERATOR_VERSIONS = new Set([
  '1.1.0-support-examples',
  '2.0.0-essential-learning-design',
  '2.1.0-independent-objectives-clear-language',
  '2.2.0-content-structured-fields-clear-language',
  '2.3.0-rotacion-multimodal-arcade-completo',
  '2.4.0-rondas-arcade-jugables',
  STUDY_PACKAGE_GENERATOR_VERSION
]);
const isSupportedStudyPackageVersion = (version?: string) =>
  Boolean(version && SUPPORTED_STUDY_PACKAGE_GENERATOR_VERSIONS.has(version));

const isStudySessionCompatible = (session: StudySession | null | undefined, studyPackage: StudyPackage | null | undefined) => {
  if (!session || !studyPackage || session.packageId !== studyPackage.id || !session.activityIds?.length) {
    return false;
  }
  const activityIds = new Set(studyPackage.activities.map(activity => activity.id));
  return session.activityIds.every(activityId => activityIds.has(activityId));
};

export function useLessonStudy(selectedLesson: StudyLesson | null, isStudyingLesson: boolean, reportAppError: ReportStudyError) {
  const [studyPackageState, setStudyPackageState] = useState<{
    status: 'loading' | 'missing' | 'stale' | 'error' | 'ready';
    studyPackage?: StudyPackage;
    errorMessage?: string;
  }>({ status: 'ready' });
  const [studyLoadingMessage, setStudyLoadingMessage] = useState('Cargando material de estudio...');

  const [studySession, setStudySession] = useState<StudySession | null>(null);
  const [studyLoadRequestVersion, setStudyLoadRequestVersion] = useState(0);

  // Caché de la lección recién preparada. Evita volver a esperar por la IA
  // cuando el usuario la abre inmediatamente después de subir el material.
  const studyPackageCacheRef = useRef(new Map<string, StudyPackage>());
  const studySessionCacheRef = useRef(new Map<string, StudySession>());
  const studySessionRequestRef = useRef(
    new Map<string, ReturnType<typeof fetchStudySession>>()
  );
  const ensureStudySession = (lessonId: string) => {
    const pendingRequest = studySessionRequestRef.current.get(lessonId);
    if (pendingRequest) return pendingRequest;

    const request = fetchStudySession(lessonId).finally(() => {
      if (studySessionRequestRef.current.get(lessonId) === request) {
        studySessionRequestRef.current.delete(lessonId);
      }
    });
    studySessionRequestRef.current.set(lessonId, request);
    return request;
  };
  const clearLastStudyCache = () => {
    try {
      localStorage.removeItem(LAST_STUDY_CACHE_KEY);
    } catch {
      // El caché local es opcional.
    }
  };

  const invalidateStudyCache = (lessonId?: string) => {
    if (lessonId) {
      studyPackageCacheRef.current.delete(lessonId);
      studySessionCacheRef.current.delete(lessonId);
    } else {
      studyPackageCacheRef.current.clear();
      studySessionCacheRef.current.clear();
    }
    clearLastStudyCache();
  };

  const reloadStudyLesson = () => {
    setStudyPackageState({ status: 'loading' });
    setStudySession(null);
    setStudyLoadingMessage('Comprobando la versión actual de la lección...');
    setStudyLoadRequestVersion(version => version + 1);
  };

  useEffect(() => {
    if (!selectedLesson || !isStudyingLesson) return;

    let active = true;
    const observer = new AbortController();
    let cachedPackage = studyPackageCacheRef.current.get(selectedLesson.id);
    let cachedSession = studySessionCacheRef.current.get(selectedLesson.id);

    if (cachedPackage && !isSupportedStudyPackageVersion(cachedPackage.generatorVersion)) {
      studyPackageCacheRef.current.delete(selectedLesson.id);
      studySessionCacheRef.current.delete(selectedLesson.id);
      cachedPackage = undefined;
      cachedSession = undefined;
      clearLastStudyCache();
    }

    // Recuperar solo la última lección abierta. Esto hace rápida la vuelta a
    // la aplicación sin cargar todos los cursos en memoria ni reemplazar la
    // base de datos como fuente principal.
    if (!cachedPackage || !cachedSession) {
      try {
        const persisted = JSON.parse(localStorage.getItem(LAST_STUDY_CACHE_KEY) || 'null');
        if (
          persisted?.lessonId === selectedLesson.id &&
          isSupportedStudyPackageVersion(persisted?.studyPackage?.generatorVersion)
        ) {
          cachedPackage = cachedPackage || persisted.studyPackage;
          cachedSession = cachedSession || persisted.studySession;
          if (cachedPackage) studyPackageCacheRef.current.set(selectedLesson.id, cachedPackage);
          if (cachedSession) studySessionCacheRef.current.set(selectedLesson.id, cachedSession);
        }
      } catch {
        clearLastStudyCache();
      }
    }

    // El caché solo sirve como acelerador. Nunca se muestra como vigente ni
    // se reutiliza su sesión antes de confirmar el paquete actual en Supabase.
    setStudyPackageState({ status: 'loading' });
    setStudyLoadingMessage('Comprobando la versión actual de la lección...');
    setStudySession(null);

    const loadPackageAndSession = async () => {
      try {
        // Siempre se consulta el paquete persistido. Esto evita que una
        // versión vieja del navegador sobreviva a una regeneración o limpieza.
        const pckgRes = await fetchStudyPackage(selectedLesson.id);
        if (!active) return;
        let studyPackage = pckgRes.studyPackage;

        const cacheMatchesServer = Boolean(
          cachedPackage &&
          studyPackage &&
          cachedPackage.id === studyPackage.id &&
          cachedPackage.sourceKnowledgeFingerprint === studyPackage.sourceKnowledgeFingerprint
        );
        if (!cacheMatchesServer) {
          cachedSession = undefined;
          studyPackageCacheRef.current.delete(selectedLesson.id);
          studySessionCacheRef.current.delete(selectedLesson.id);
          clearLastStudyCache();
        }

        if (!active) return;

        const packageStatus = pckgRes.status || studyPackage?.status;
        if (!studyPackage || packageStatus === 'missing' || packageStatus === 'stale') {
          const hasMaterial = selectedLesson.materials?.some((material: any) => material.status !== 'error');
          if (!hasMaterial) {
            setStudyPackageState({
              status: 'missing',
              errorMessage: 'Esta lección todavía no tiene material. Regresa a Datos y súbelo primero.'
            });
            return;
          }

          setStudyLoadingMessage('Preparando actividades de estudio...');
          const generated = await generateStudyPackage(selectedLesson.id, observer.signal);
          if (!active) return;
          if (!generated.success || !generated.studyPackage || generated.studyPackage.status !== 'ready') {
            throw new Error(generated.studyPackage?.errorMessage || 'No se pudieron preparar las actividades de estudio.');
          }
          studyPackage = generated.studyPackage;
          studyPackageCacheRef.current.set(selectedLesson.id, studyPackage);
        }

        if (studyPackage && studyPackage.status === 'ready') {
          studyPackageCacheRef.current.set(selectedLesson.id, studyPackage);
          setStudyPackageState({ status: 'ready', studyPackage });
          if (cacheMatchesServer && isStudySessionCompatible(cachedSession, studyPackage)) {
            try {
              const sessionState = await fetchStudySessionOutcomeState(selectedLesson.id, cachedSession!.id);
              if (!active) return;
              if (!sessionState.hasPersistedOutcomes) {
                studySessionCacheRef.current.set(selectedLesson.id, cachedSession!);
                setStudySession(cachedSession);
                return;
              }
            } catch (sessionStateError) {
              // Si no podemos confirmar que la sesión cacheada está limpia,
              // se descarta por seguridad y se crea una sesión nueva.
              console.warn('No se pudo validar la sesión cacheada; se solicitará una nueva.', sessionStateError);
            }

            if (!active) return;
            cachedSession = undefined;
            studySessionCacheRef.current.delete(selectedLesson.id);
            clearLastStudyCache();
          }

          setStudySession(null);
          ensureStudySession(selectedLesson.id)
            .then(sessRes => {
              if (!active) return;
              studySessionCacheRef.current.set(selectedLesson.id, sessRes.session);
              setStudySession(sessRes.session);
            })
            .catch(error => {
              if (active) {
                reportAppError(error, 'No se pudo preparar las actividades de esta lección.');
                setStudyPackageState(prev => ({
                  ...prev,
                  status: 'error',
                  errorMessage: error instanceof Error ? error.message : 'No se pudo preparar las actividades de esta lección.'
                }));
              }
            });
        } else {
          setStudyPackageState({
            status: packageStatus || 'error',
            studyPackage,
            errorMessage: studyPackage?.errorMessage
          });
        }
      } catch (err: any) {
        if (!active) return;
        reportAppError(err, 'No se pudo cargar el material de estudio.');
        setStudyPackageState({ status: 'error', errorMessage: err.message });
      }
    };

    loadPackageAndSession();

    return () => {
      active = false;
      observer.abort();
    };
  }, [selectedLesson?.id, isStudyingLesson, studyLoadRequestVersion]);

  useEffect(() => {
    if (
      isStudyingLesson &&
      selectedLesson &&
      studyPackageState.status === 'ready' &&
      studyPackageState.studyPackage?.lessonId === selectedLesson.id &&
      isStudySessionCompatible(studySession, studyPackageState.studyPackage)
    ) {
      try {
        localStorage.setItem(LAST_STUDY_CACHE_KEY, JSON.stringify({
          lessonId: selectedLesson.id,
          studyPackage: studyPackageState.studyPackage,
          studySession
        }));
      } catch {
        // El acceso rápido es opcional; la aplicación sigue funcionando con
        // la información persistida en el servidor si el navegador no permite guardarlo.
      }
    }
  }, [selectedLesson?.id, isStudyingLesson, studyPackageState.status, studyPackageState.studyPackage, studySession]);

  const startLessonSession = async () => {
    if (!selectedLesson) return;
    try {
      setStudyPackageState(prev => ({ ...prev, status: 'loading' }));
      const sessRes = await fetchStudySession(selectedLesson.id);
      setStudySession(sessRes.session);
      setStudyPackageState(prev => ({ ...prev, status: 'ready' }));
    } catch (err: any) {
      reportAppError(err, 'No se pudo preparar la nueva sesión de estudio.');
      setStudyPackageState(prev => ({
        ...prev,
        status: 'error',
        errorMessage: err instanceof Error ? err.message : 'No se pudo preparar la nueva sesión de estudio.'
      }));
    }
  };

  const retryStudyPackage = async () => {
    if (!selectedLesson) return;

    const lessonId = selectedLesson.id;
    invalidateStudyCache(lessonId);
    setStudySession(null);
    setStudyLoadingMessage('Reintentando preparar las actividades...');
    setStudyPackageState({ status: 'loading' });

    try {
      const generated = await generateStudyPackage(lessonId);
      if (!generated.success || !generated.studyPackage || generated.studyPackage.status !== 'ready') {
        setStudyPackageState({
          status: 'error',
          studyPackage: generated.studyPackage,
          errorMessage: generated.studyPackage?.errorMessage || 'No se pudieron preparar las actividades.'
        });
        return;
      }

      studyPackageCacheRef.current.set(lessonId, generated.studyPackage);
      setStudyPackageState({ status: 'ready', studyPackage: generated.studyPackage });
      const sessionResult = await fetchStudySession(lessonId);
      studySessionCacheRef.current.set(lessonId, sessionResult.session);
      setStudySession(sessionResult.session);
    } catch (error: any) {
      reportAppError(error, 'No se pudo reintentar la preparación de las actividades.');
      setStudyPackageState({
        status: 'error',
        errorMessage: error?.message || 'No se pudieron preparar las actividades.'
      });
    }
  };

  const applyMaterialResult = (updatedLesson: StudyLesson, studyPackage?: StudyPackage, preparedSession?: StudySession) => {
    invalidateStudyCache();

    if (studyPackage?.status === 'ready') {
      studyPackageCacheRef.current.set(updatedLesson.id, studyPackage);

      if (preparedSession) {
        studySessionCacheRef.current.set(updatedLesson.id, preparedSession);
      } else {
        // Compatibilidad con respuestas antiguas del servidor: si no llega la
        // sesión preparada, se solicita en segundo plano.
        fetchStudySession(updatedLesson.id)
          .then(result => {
            studySessionCacheRef.current.set(updatedLesson.id, result.session);
            if (selectedLesson?.id === updatedLesson.id) {
              setStudySession(result.session);
            }
          })
          .catch(error => {
            reportAppError(error, 'No se pudo preparar las actividades de esta lección.');
            setStudyPackageState(prev => ({
              ...prev,
              status: 'error',
              errorMessage: error instanceof Error ? error.message : 'No se pudo preparar las actividades de esta lección.'
            }));
          });
      }
      setStudyPackageState({ status: 'ready', studyPackage });
      setStudySession(preparedSession || null);
    } else {
      setStudySession(null);
      setStudyPackageState({
        status: studyPackage?.status === 'stale' ? 'stale' : 'error',
        studyPackage,
        errorMessage: studyPackage?.errorMessage || 'Las actividades no pudieron prepararse.'
      });
    }

  };

  return {
    studyPackageState,
    studyLoadingMessage,
    studySession,
    invalidateStudyCache,
    reloadStudyLesson,
    startLessonSession,
    retryStudyPackage,
    applyMaterialResult
  };
}
