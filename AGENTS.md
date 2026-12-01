# Reglas esenciales de LumoStudy

Este archivo rige todo el proyecto. Debe revisarse antes de proponer o realizar
un cambio.

Para conversar y trabajar con el dueño del proyecto, también es obligatorio
leer `COMO_TRABAJAR_CON_IVAN.md` al comenzar cada conversación.

## 1. Propósito

LumoStudy transforma los materiales reales del usuario en conocimiento
estructurado, aprendizaje, práctica, evaluación y progreso.

Debe funcionar con cualquier materia, curso, unidad, lección o documento
compatible.

## 2. Reglas del producto

- Los documentos originales son la autoridad sobre el contenido.
- Ninguna función puede diseñarse alrededor de los materiales o ejemplos usados
  durante las pruebas.
- El conocimiento determina las actividades, los métodos y las preguntas. El
  conocimiento no debe forzarse para encajar en una plantilla.
- La experiencia debe ser rápida, clara, agradable, coherente y con pocos pasos
  innecesarios.
- Una función nueva debe integrarse con la interfaz existente y no parecer una
  aplicación separada.
- La IA debe utilizarse solo cuando aporta valor. Un análisis vigente debe
  reutilizarse en lugar de repetirse sin necesidad.
- Las acciones intencionales del usuario, como crear, editar o eliminar un
  curso, deben seguir funcionando. Un cambio técnico no puede provocar pérdida
  accidental de datos o progreso.

## 3. Arquitectura profesional

- Cada archivo y módulo debe tener una responsabilidad clara.
- Las funciones nuevas de tamaño relevante deben vivir en un módulo o carpeta
  propios. No se añadirán por comodidad a un archivo central.
- La interfaz, las reglas del sistema y el acceso a datos deben mantenerse
  separados.
- No se duplicará lógica que debería compartirse.
- No se dividirá el código en archivos sin sentido: cada archivo nuevo debe
  tener un propósito concreto.

### Límites de tamaño

- Desde 500 líneas, antes de ampliar un archivo se debe comprobar si corresponde
  extraer la función a otro módulo.
- Un archivo de más de 800 líneas no debe recibir una función nueva relevante.
- Un archivo manual de más de 1.000 líneas no debe seguir creciendo, salvo una
  corrección mínima que no pueda separarse de forma segura.
- Una reorganización grande debe analizarse y aprobarse como trabajo separado.

## 4. Comprobación obligatoria para cada cambio

Antes de implementar:

1. Confirmar que el cambio respeta el propósito y funciona para contenidos
   distintos de los usados en las pruebas.
2. Revisar los archivos afectados, su responsabilidad y su tamaño.
3. Definir qué archivos se crearán o modificarán y para qué servirá cada uno.
4. Detenerse y consultar al usuario si existe una contradicción importante.

Antes de declarar el cambio terminado:

1. Comprobar el funcionamiento real y la experiencia visible.
2. Verificar que no se dañaron datos, progreso ni funciones existentes.
3. Volver a medir los archivos modificados y confirmar que no se creó otro
   archivo monolítico.
