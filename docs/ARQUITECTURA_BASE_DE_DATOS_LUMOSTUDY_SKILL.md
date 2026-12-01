# Base de datos para LumoStudy Skill

## Decisión propuesta

Usar el proyecto Supabase **LumoStudy** para la aplicación oficial. Mantener la estructura actual de cursos y materiales, separar el progreso por estudiante y guardar el SMA nuevo en cuatro tablas del mismo proyecto. Los intentos de prueba del SMA anterior y los archivos locales pueden quedar como historial aparte. Mantenerlos fuera de la versión oficial no exige borrarlos.

## Evidencia del 30 de noviembre de 2026

| Proyecto | Tamaño de base según el panel | Disco asignado | Hallazgo |
|---|---:|---:|---|
| LumoStudy | 0,03 GB | 2 GB | Plan Free. El resumen mostraba 13 % de disco ocupado. La base principal tiene 2 cursos, 4 materiales y 111 resultados de estudio. |
| ASR SMA Definitivo | 0,03 GB | 2 GB | Las tablas mayores incluyen el Documento Maestro, paquetes e interacciones del SMA anterior. También contiene sesiones del laboratorio. |

En el proyecto principal, los objetos de aplicación más grandes que mostró el panel fueron conocimiento de curso (584 KB), paquetes de estudio (432 KB) y sesiones de estudio (376 KB). Las dos cifras de 0,03 GB incluyen objetos internos de dos bases distintas. Una consolidación mueve las tablas necesarias, por lo que sumar ambos tamaños no estima el tamaño final. En Free, el límite incluido de base de datos es 500 MB por proyecto. El disco físico asignado también contiene registros de Postgres y otros archivos. [Tamaño de base y disco en Supabase](https://supabase.com/docs/guides/platform/database-size) · [Planes](https://supabase.com/pricing)

### Hallazgos que afectan a producción

- **Permisos.** El asesor de seguridad mostró 7 errores y 22 avisos. Hay seis tablas de repaso y gamificación sin protección por fila. Los avisos identifican funciones de escritura ejecutables sin iniciar sesión o desde una sesión de usuario. Varias migraciones antiguas conceden explícitamente ese acceso. El servidor usa una credencial con privilegios y las rutas de cursos todavía necesitan validar al usuario y sus permisos antes de publicar. [Controles por fila en Supabase](https://supabase.com/docs/guides/database/postgres/row-level-security)
- **Propiedad del progreso.** El repositorio usa un perfil compartido por defecto y recibe identificadores de perfil en algunas rutas. Las rondas de entrega de actividades se separan por lección o unidad. Para compartir un curso entre estudiantes, las rondas, el repaso, los resultados y la gamificación necesitan una identidad individual tomada de la sesión autenticada.
- **Rendimiento.** El asesor mostró 16 avisos y 34 sugerencias. Señaló claves foráneas sin índice de apoyo en partes de materiales, sesiones y resultados, además de políticas de acceso que se evalúan repetidamente. Conviene revisar las consultas reales y los índices existentes antes de agregar o retirar índices. Las siguientes cifras se deben medir con datos representativos, porque el volumen actual es pequeño. [Optimización de consultas en Supabase](https://supabase.com/docs/guides/database/query-optimization)
- **Historial del esquema.** El panel mostraba `sma1_mil_source_hashes` como última migración. El repositorio contiene migraciones posteriores, incluida una que elimina tablas antiguas del SMA. Hay que comparar el historial y verificar el respaldo antes de aplicar cualquier lote pendiente a producción.

## Estructura recomendada

| Bloque | Qué guarda | Regla de crecimiento |
|---|---|---|
| Cuentas y cursos | Usuario autenticado, membresía y rol en un curso. Un curso contiene unidades y lecciones. | Una cuenta puede participar en varios cursos y un curso puede tener varios estudiantes. Verificar la membresía y el rol en cada lectura o escritura del servidor. |
| Material y conocimiento | Documento fuente, fragmentos y conceptos con referencias a sus evidencias. | Mantener la fuente y sus versiones. Leer el texto completo solo en los procesos que lo necesitan. Usar almacenamiento privado para archivos originales grandes si se añade ese flujo. |
| Actividades de estudio | Guía, tarjetas, quiz y actividades por versión del conocimiento de la lección o unidad. | Reutilizar el paquete entre estudiantes y versionarlo. Guardar la rotación, la ronda y las respuestas por alumno. Conservar la versión que usó cada ronda histórica. |
| Progreso personal | Sesiones, resultados, repaso espaciado y puntos por estudiante y curso. | Registrar cada resultado una sola vez aunque se reintente la solicitud. Actualizar el resultado y su resumen en la misma operación. Indexar las búsquedas por estudiante, curso y fecha de repaso. |
| SMA nuevo | Maestro de la unidad por versión del material, intentos por alumno, preguntas en orden y respuestas con su evaluación. | Conservar la evidencia y la rúbrica de cada intento. El refuerzo referencia el intento anterior del mismo estudiante y la misma versión del material. La base rechaza intentos abiertos duplicados y respuestas duplicadas. |

El catálogo de cursos debe cargarse en páginas y por membresía. La jerarquía puede traer nombres, estados y totales primero. Los fragmentos, las actividades y el historial se consultan al entrar a la lección. Para documentos que tarden mucho, conviene registrar un trabajo que pueda reanudarse y mostrar su estado al estudiante. Se debe medir el tiempo de listar cursos, abrir una lección, ver repasos pendientes y guardar una respuesta con varios usuarios al mismo tiempo. Particionar tablas o cambiar de plan tiene sentido cuando esas mediciones lo justifiquen.

## Preparado en el repositorio

1. `20261130152044_restrict_course_progress_database_access.sql` activa la protección por fila en seis tablas y restringe once funciones de escritura al servidor. Conserva los permisos de operación del servidor.
2. `20261130152113_create_sma_next_persistence.sql` añade cuatro tablas para el SMA nuevo. Incluye integridad entre curso, unidad, versión, estudiante, intento y pregunta. Mantiene el acceso directo limitado al servidor hasta que las rutas validen al usuario.

Probé ambas migraciones en dos bases PostgreSQL aisladas. La primera reprodujo el esquema del repositorio hasta la fecha visible en producción. La otra reprodujo todo el historial local. Verifiqué permisos, intento duplicado, maestro de otra unidad, refuerzo de otro estudiante, respuesta repetida y nota fuera de rango. Las pruebas no usaron cursos reales. En una prueba adicional con 1.000 cursos, 10.000 intentos y 100.000 respuestas sintéticas, Postgres usó el índice para buscar el historial por alumno, curso y unidad. Es una comprobación de esa consulta en local. El rendimiento y el tamaño de los documentos reales todavía se deben medir en el entorno de prueba.

## Orden antes de pasar a producción

1. Hacer un respaldo verificable del proyecto principal y conservar los históricos de prueba en su ubicación. Confirmar el historial real de migraciones antes de promover cambios.
2. Aplicar y comprobar las dos migraciones nuevas en un entorno de prueba de Supabase. Revisar permisos con dos cuentas y dos cursos. Usar datos sintéticos o una copia autorizada.
3. Asociar el progreso nuevo al usuario autenticado y adaptar el servidor del SMA para que guarde en las cuatro tablas. Crear preguntas e intento juntos. Guardar respuesta y evaluación, y cerrar el intento cuando corresponda, en una transacción. Comprobar que un reintento de red no genera otra corrección. Los antiguos registros con perfil compartido requieren una decisión de propiedad antes de asociarlos a una cuenta.
4. Validar un TXT real desde el celular y el escritorio. Comprobar que la guía, una actividad, su repaso y el resultado del SMA siguen disponibles después de salir y volver a entrar. Confirmar que otro alumno solo ve su propio progreso.
5. Publicar primero en una vista privada. Mantener ASR como histórico mientras se confirma que el examen nuevo guarda y recupera sus datos sin recurrir al almacenamiento local.

## Primera prueba con la base actual

Se aplicaron en el proyecto LumoStudy las cuatro tablas nuevas del SMA y las dos funciones de guardado transaccional. El cambio general de permisos sigue preparado en el repositorio. La prueba quedó acotada al curso sintético **Prueba SMA · Base unificada** y a un estudiante de prueba.

OpenRouter generó una pregunta y corrigió su respuesta. Quedó una sola respuesta guardada, con 100/100. Reenviar la misma respuesta no creó otro registro. Una segunda instancia recuperó la misma nota desde Supabase. La instancia funcionó sin conexión a ASR y sin archivo de intentos local. La generación inicial del Documento Maestro falló, por lo que esta comprobación usó un maestro controlado y guardado en Supabase. Queda pendiente validar el flujo completo desde un TXT procesado, el acceso por cuenta real y la prueba en el VPS.

Los dos cambios del SMA se aplicaron desde el editor SQL. Antes de ejecutar un despliegue completo de migraciones en este proyecto, hay que conciliar el historial de migraciones.
