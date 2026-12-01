# LumoStudy Skill

Copia de trabajo de LumoStudy para mejorar y comprobar los recorridos de estudio. Admite materiales TXT y texto libre.

## Arranque local

1. Instala las dependencias con `npm ci`.
2. Usa `.env.example` como referencia para configurar tu `.env.local` con la conexión autorizada a Supabase y la clave de OpenRouter. El examen SMA utiliza también `ASR_SMA_SUPABASE_URL` y `ASR_SMA_SUPABASE_SECRET_KEY` cuando se prueba esa función.
3. Ejecuta `npm run dev` y abre la dirección que muestra el servidor. Puedes seleccionar otro puerto con `PORT`.

Ejecuta `npm run lint` para comprobar los tipos y `npm run build` para generar la versión de producción. Para validar cambios de estudio, reutiliza las pruebas del área, como `npm run test-study-package`, `npm run test-study-learning-design` y `npm run test-unit-review`, y verifica el recorrido en el navegador con un curso de prueba.

## Trabajo con agentes

Lee `AGENTS.md` y `COMO_TRABAJAR_CON_IVAN.md` al iniciar. Las 40 guías de Matt Pocock están en `.agents/skills`, fijadas a la revisión `4bf7591fb2a5645c31b01f8035037f02d2631acb`, con su licencia en `.agents/LICENSE-mattpocock-skills`. Usa `codebase-design` para decidir dónde vive cada responsabilidad y `tdd` para comprobar cambios y regresiones desde los recorridos que utiliza el estudiante.

La preparación de sesiones de lección vive en `src/study/useLessonStudy.ts` y el seguimiento de cursos y repasos en `src/study/useCourseLearningStatus.ts`. `server.ts` inicia la aplicación y registra las rutas de cada función. El laboratorio SMA conserva sus propias instrucciones en `sma-definitivo/README.md`.

## SMA nuevo en modo de prueba

Con `npm run dev`, el SMA nuevo se abre primero al pulsar **Preparar examen** desde esta computadora. En Datos se muestra el modelo fijo de pruebas, GPT-OSS 120B vía OpenRouter. La misma pantalla permite elegir **Examen actual**. Para una compilación de producción en modo local, establece `SMA_NEXT_PREVIEW=1`; para volver al examen anterior como entrada única, usa `SMA_NEXT_PREVIEW=0`.

El piloto guarda sus intentos en `.sma-next/`, o en el directorio que se configure con `SMA_NEXT_DATA_DIR`. Ejecuta una instancia por directorio de prueba. La aplicación lee los materiales y puede reutilizar el Documento Maestro de ASR. Los resultados del piloto se guardan en ese directorio local. Los cursos y el SMA anterior siguen usando sus bases actuales.

La comprobación automática del motor y el guardado local se ejecuta con `npm run test-sma-next`.

### Prueba de guardado en Supabase

Para probar el SMA nuevo en la misma base del curso, aplica las migraciones `20261130152113_create_sma_next_persistence.sql` y `20261130155344_create_sma_next_atomic_writes.sql`. Configura `SMA_NEXT_DB_COURSE_ID` con un curso de prueba y `SMA_NEXT_DB_STUDENT_ID` con un usuario de Supabase que pertenezca a ese curso. El guardado del curso designado pasa por Supabase y el Documento Maestro proviene de esa misma base. El acceso sigue limitado a la vista previa en esta computadora. Los cursos anteriores conservan su recorrido actual.

La preparación guarda el intento y las preguntas en una transacción. La corrección guarda la respuesta y su nota una sola vez aunque se reenvíe la misma solicitud. La estructura del historial queda descrita en `docs/ARQUITECTURA_BASE_DE_DATOS_LUMOSTUDY_SKILL.md`.

## IA de pruebas

Configura `OPENROUTER_API_KEY` en el entorno del servidor o en su `.env.local`. El Tutor, el procesamiento de material, las actividades y ambos recorridos SMA usan la misma conexión. OpenRouter puede elegir un servidor para el mismo modelo hasta US$0.06 por millón de tokens de entrada y US$0.30 por millón de salida. `npm run test-models` hace una única consulta sintética cuando la clave está cargada en el entorno.
