# Correspondencia entre análisis e implementación

El producto es un asistente local para una aplicación Node.js HTTP sencilla y sin estado indispensable. Se conserva Docker Login Action como dependencia oficial de autenticación. El asistente, la aplicación del usuario y la acción oficial son componentes distintos.

## Requisitos de la segunda parte

| Requisito del profesor | Implementación que lo atiende | Evidencia que permite darlo por comprobado |
| --- | --- | --- |
| 1. Aplicar CI/CD al proyecto asignado | `ci.yml` y `cd.yml` separados; la publicación usa Docker Login Action. | Ejecuciones de CI y CD, commit de cada una y resultado del gate. |
| 2. Explicar el desarrollo con imágenes | Código del asistente, herramientas, propuestas, diferencias y pruebas. | Capturas propias y explicadas del recorrido; diagrama identificado como diseño. |
| 3. Pruebas, automatización, pull y push | Vitest, Git, pull requests y GitHub Actions. | Reportes de pruebas y evidencia del historial, push, revisión e integración. |
| 4. Mostrar la imagen automatizada en un repositorio | Repositorio Docker Hub público; etiqueta vinculada al commit y digest. | URL del registro, resultado de push y digest observado. Un Dockerfile por sí solo no cumple este punto. |
| 5. Ejecutar desde el repositorio | Checkout de código y ejecución de la imagen publicada por digest mediante Compose. | Comando, referencia utilizada, salida HTTP y logs de una ejecución real. |
| 6. Mantenimiento | Caso de defecto, corrección pequeña y prueba de regresión. | Resultado anterior, diferencia de código y resultado posterior sobre la revisión correspondiente. |
| 7. Coincidir con la documentación | Alcance conservado y matriz F01–F09. | Contraste entre archivos, comprobaciones y decisiones del reporte inicial. |

La portada, el índice, las imágenes explicadas, la conclusión y las referencias son requisitos del reporte. El texto de apoyo en `SEGUNDA_PARTE.md` no sustituye las capturas ni los resultados pendientes.

## Propuestas de la primera parte

| Propuesta | Responsabilidad conservada | Comprobación |
| --- | --- | --- |
| F01. Desarrollo continuo | Analizar datos permitidos, preguntar y preparar archivos revisables. | Casos de entrada completa, dato ausente y archivo existente. |
| F02. Pruebas continuas | Evaluar reglas locales, respuestas del agente y herramientas. | Pruebas unitarias con proveedor simulado y una integración real identificada por separado. |
| F03. Integración continua | Revisar cambios y conservar estados por tarea. | CI y reportes vinculados al commit. |
| F04. Entrega continua | Construir y publicar la misma imagen local comprobada. | Identidad antes de publicar, push y digest remoto. |
| F05. Puesta en marcha | Recuperar y ejecutar en otro job la imagen publicada. | Compose y respuesta HTTP por referencia inmutable. |
| F06. Supervisión | Observar temporalmente y explicar un informe depurado. | Doce muestras, tiempos, cobertura, avisos y diagnóstico. |
| F07. Infraestructura como código | Describir servicio y red con Compose. | Validación, arranque, recursos propios y cierre. |
| F08. Mantenimiento | Preparar una corrección y una regresión verificable. | Caso M01 y registros de antes/después. |
| F09. Metodología ágil | Kanban y criterios de aceptación por etapa. | Lista de tareas y decisiones revisadas; no se atribuye al agente autoridad para cerrar trabajo. |

## Casos y fronteras

| Identificador | Qué significa | Qué no demuestra por sí solo |
| --- | --- | --- |
| R01 / C01 | Preparar una aplicación Node.js compatible sin archivos Docker, preguntando datos faltantes. | Que cualquier aplicación o lenguaje sea compatible. |
| E01 | Prueba y publicación autorizada del mismo candidato. | Que la aplicación esté ya ejecutándose. |
| PM01 | Arranque temporal de la imagen recuperada por digest. | Alojamiento público permanente. |
| S01 | Doce observaciones nominales; prioridad crítica tras tres fallos consecutivos. | Supervisión las 24 horas o disponibilidad mensual. |
| IAC01 | Servicio y red de la aplicación mediante Compose en un host disponible. | Aprovisionamiento de máquinas externas. |
| M01 | Coherencia de datos confirmados y archivos preparados, con prueba de regresión. | Que una recomendación de IA sea una corrección comprobada. |

## CI frente a CD

CI puede construir y probar una imagen sin distribuirla. CD comprueba primero que la misma revisión de la rama autorizada tenga CI aceptado, y después realiza la publicación. No basta con mostrar un indicador favorable de una ejecución anterior o de otra rama.

El workflow consumidor que prepara el asistente debe poder funcionar en el repositorio de la aplicación del usuario. No puede depender de rutas locales de la computadora donde se generó la propuesta.
