# Mantenimiento y regresión

El mantenimiento se aplica al asistente, sus plantillas, sus reglas y las herramientas del pipeline. Las claves de acceso y sus valores no se guardan en incidencias ni informes.

## Escenario de análisis M01: dato confirmado y plantilla

El caso previsto en la primera parte comprueba que un puerto confirmado llegue de forma coherente al Dockerfile, Compose y las comprobaciones del workflow. Una modificación de plantillas necesita repetir este caso antes de aceptarse.

Para documentarlo se conserva:

1. Entrada de ejemplo y puerto confirmado.
2. Archivo o propiedad donde se observa la diferencia.
3. Prueba que espera el mismo dato en los archivos relacionados.
4. Corrección pequeña y diferencias revisadas.
5. Resultado de la regresión sobre la revisión corregida.

Este escenario conserva la intención de la primera parte: comprobar coherencia antes de aceptar cambios de plantilla. Durante la implementación se observó además una incidencia real de protección de datos que se documenta a continuación. La selección de esa corrección responde al problema reproducido, sin sustituir el caso de coherencia de puertos.

## Registro de incidencias observadas

| Identificador | Hecho observado | Cambio | Evidencia de regresión |
| --- | --- | --- | --- |
| M02 - Protección de lectura | El lector aceptó un JSON con campo `password` y una cadena de prueba con formato de token Docker Hub, aunque ambos casos debían bloquearse. | Ajuste de detección de contenido sensible y regresión correspondiente. | `evidence/local/maintenance-before.json`: ambos permitidos; `maintenance-after.json`: ambos bloqueados y aprobados. |
| M03 - Propagación del resultado de CI | Una tubería de consola podía dejar como resultado el estado de `tee` en lugar del comando de pruebas si no se activaba `pipefail`. | Los workflows y sus plantillas declaran explícitamente el shell Bash de Actions y su comportamiento de fallo. | Prueba de regresión de estructura en `tests/pipeline.test.js`. |
| M04 - Identidad de la respuesta HTTP | Una respuesta HTTP 200 de otro servicio no bastaba para acreditar el ejemplo esperado. | La comprobación del demo exige el contenido JSON que lo identifica, además del estado HTTP favorable. | Casos de respuesta correcta y respuesta de otro servicio en las pruebas del pipeline. |

La reproducción utilizó datos ficticios. El registro conserva el nombre del caso, el resultado esperado y el observado, sin copiar una credencial real. Los dos casos iniciales terminaron `read-allowed` frente a una expectativa `blocked`, por lo que las comprobaciones fallaron. Este fallo no acredita una filtración al proveedor: demuestra que la barrera de lectura no rechazaba esas entradas como se esperaba.

Después de la corrección, los dos casos terminaron `blocked` y sus verificaciones se aprobaron. La ejecución inicial consolidada de Vitest también terminó con 56/56 casos aprobados. Los informes anteriores y posteriores se conservan sin sobrescribir el resultado que reveló el problema.

## M05: archivos sensibles dentro del contexto de Docker

La política de lectura del agente y el contexto de construcción son barreras distintas. Una prueba con archivos ficticios mostró que `credentials.json`, `id_rsa` y `nested/.env` podían terminar dentro de la imagen creada con `COPY . .`, aunque no se enviaran al modelo.

Se añadieron exclusiones recursivas para nombres conocidos de credenciales, claves, configuraciones privadas y resultados. La propuesta del asistente y el ejemplo utilizan la misma política. Después de regenerar los archivos y construir otra imagen, los tres archivos ficticios quedaron ausentes. Los resultados antes y después están en `evidence/local/context-before.json` y `context-after.json`.

La regresión incluye 32 casos de nombres excluidos o conservados, además de una comprobación con Docker real. La suite completa pasó de 56 a 88 casos. Esta política de nombres no detecta todos los secretos posibles: el usuario debe revisar los archivos y el contexto antes de publicar una aplicación.

## Rutina de revisión

- Para cambiar una plantilla: probar datos completos, datos ausentes, archivos existentes y coherencia entre archivos.
- Para cambiar lectura o escritura: repetir casos de ruta externa, enlace simbólico, archivo sensible y cambio posterior al análisis.
- Para cambiar el agente: comprobar respuestas válidas e inválidas del proveedor, errores de herramienta y límite de turnos.
- Para cambiar CI/CD: comprobar que una revisión fallida o distinta no publique y que los informes sobrevivan a un fallo.
- Para cambiar supervisión: repetir nominal, fallo HTTP, muestra ausente y tres fallos consecutivos.

## Organización Kanban

Usar columnas Pendiente, Preparado, En curso, En revisión y Terminado. Cada tarea debe identificar una necesidad, un resultado pequeño y su comprobación. Una tarea con ejecución externa pendiente permanece en revisión o bloqueada por ese acceso; no se cierra solo porque existe el YAML.

El equipo decide prioridad y aceptación. La IA puede proponer una tarjeta y explicar un diagnóstico, conservando la distinción entre hechos e hipótesis.
