# SMA Definitivo

Prototipo independiente del sistema antiguo de LumoStudy.

## Qué contiene

- Lee las lecciones originales de una carpeta de curso.
- Comprueba que cada pregunta tenga una finalidad, una fuente y al menos 200 caracteres con una pregunta visible; limita las preguntas dirigidas a 300 caracteres y las integradoras a 500.
- Organiza conceptos y conexiones que deben demostrarse.
- Crea primero un plano determinista de preguntas: cada espacio recibe objetivos concretos antes de generar el texto.
- Planifica qué cobertura falta antes de aceptar un conjunto de preguntas.
- Mantiene separadas las preguntas aceptadas de las candidatas rechazadas.
- Evalúa cada respuesta por criterios, no por palabras sueltas.
- Mantiene fija la secuencia del examen actual; una respuesta no cambia la siguiente pregunta.
- Cierra el examen con un informe de cobertura y usa los vacíos para preparar el siguiente.
- Conserva el historial para no repetir preguntas ni situaciones ya usadas.
- Guarda exámenes, preguntas, respuestas, evaluaciones y cobertura en la base separada ASR cuando está configurada.
- Presenta siempre el curso y la lección relacionada antes de la pregunta.
- Incluye una prueba local sin OpenRouter, Gemini, Supabase ni imports de la aplicación.
- Incluye una interfaz web aislada para responder exámenes y revisar la cobertura.
- Permite seleccionar una API configurada en el servidor, sin exponer claves al navegador.

## Qué no hace

No modifica LumoStudy, no reemplaza el SMA antiguo, no guarda cursos y no llama a
ningún proveedor externo por defecto. La persistencia del examen se realiza
únicamente en ASR; NVIDIA puede generar el examen inicial y
las preguntas de refuerzo cuando se selecciona desde la interfaz.

## Ejecutar la demostración

Desde esta carpeta:

```text
npm test
npm run demo
npm run web
```

Después de `npm run web`, abre `http://127.0.0.1:4173`. La prueba local es el
modo predeterminado y no consume tokens. NVIDIA y Gemini aparecen disponibles
solo si tienen una clave local configurada; OpenRouter no aparece como fallback.

La aplicación comprueba la conexión con ASR al abrirse. Para guardar los datos
del examen, el archivo local debe contener `ASR_SMA_SUPABASE_URL` y
`ASR_SMA_SUPABASE_SECRET_KEY`. Las pruebas automáticas no escriben en ASR.

También se puede indicar otra carpeta que contenga las carpetas de cursos:

```text
node src/cli.mjs "D:\\Proyectos Impulso\\LumoStudy-Final\\Recursos para Codex"
```

## Principio central

El texto original es la autoridad. El plan de cobertura decide qué debe
comprobarse; una candidata solo entra después de pasar las puertas de calidad.
El planificador prepara un examen con preguntas independientes y deja la
integración para el final. El evaluador registra el resultado de cada respuesta,
pero no cambia la secuencia. Al cerrar, el informe separa lo demostrado de lo
pendiente; el planificador del siguiente examen usa únicamente lo pendiente y
exige situaciones nuevas.

La salida visible nunca puede ser solo el texto de la pregunta: primero debe
mostrar el curso y la lección o lecciones que se están comprobando. Ese contexto
orienta al estudiante sin mostrar la respuesta ni la rúbrica privada.

La generación de texto está detrás de un proveedor de candidatas. Antes de cada
llamada, el plano de objetivos asigna qué debe comprobar cada espacio. La IA
redacta el caso y la consigna, pero no decide la cobertura. Eso permite
probar el sistema sin gastar tokens: en esta demostración las candidatas son las
preguntas revisadas del laboratorio. Cuando se usa NVIDIA, sus candidatas pasan
por una revisión semántica independiente antes de mostrarse; si no se puede
justificar la relación con la lección, la candidata se rechaza.

La interfaz web usa el mismo flujo con un evaluador local simulado o con un
proveedor API opcional. El evaluador local sirve para probar la secuencia y la
cobertura; el proveedor API evalúa respuestas abiertas, genera candidatas y las
vuelve a pasar por las puertas de calidad al preparar otro examen.

Mientras el examen está abierto, la sesión se mantiene en memoria para no
interrumpir la experiencia. Al iniciarlo, responderlo y cerrarlo, sus datos se
guardan en ASR para conservar el resultado y la cobertura.

La carpeta `demo` contiene una muestra de preguntas redactadas para las fuentes
reales de esta prueba y variantes para un segundo examen. El motor no depende de
esas materias: recibe cualquier curso que respete el mismo formato de conceptos,
conexiones, preguntas y criterios.

El contrato de salida preparado para la futura conexión está en
`INTEGRATION_CONTRACT.md`.
