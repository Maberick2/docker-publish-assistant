# Evidencias y estado de comprobación

Este inventario separa código disponible, pruebas con respuestas controladas e integraciones reales. Se actualiza con los resultados de la ejecución, sin trasladar cifras ni capturas de los reportes de otros equipos.

| Evidencia | Qué debe conservarse | Estado inicial de esta implementación |
| --- | --- | --- |
| E01 - Pruebas locales | Comando, revisión y reporte de casos aprobados/fallidos. | Comprobación actual: 91/91 aprobadas; la primera ejecución histórica tuvo 56/56; `evidence/local/unit-test-summary.json`. |
| E02 - Propuesta offline | Carpeta de ejemplo, proveedor `offline`, preguntas y archivos propuestos. | Referencia determinista; nunca se contará como llamada real de IA. |
| E03 - Agente Gemini | Modelo configurado, fecha, contexto permitido, herramientas solicitadas y propuesta validada. | Dos escenarios aprobados contra Gemini real; registros en evidence/live/. |
| E04 - Aplicación de cambios | Diferencias, autorización, originales y comprobación de conflictos. | C01 preparó cinco archivos offline y su aplicación se comprobó con Docker; `evidence/local/c01-runtime.json`. |
| E05 - Imagen local | Build, identidad local, respuesta HTTP y logs. | Build local y respuesta HTTP 200 comprobados; identidad en `evidence/local/local-integration.json`. |
| E06 - Supervisión local | Doce muestras, tiempos y estados; prueba del aviso crítico. | Doce de doce muestras favorables, sin ausencias; informe local y casos unitarios de clasificación. |
| E07 - CI remoto | URL del workflow `CI`, commit, jobs y artefactos. | CI remota aprobada: ejecución 47713262888; commit en `evidence/remote/latest/provenance.json`. |
| E08 - CD remoto | URL del workflow `CD`, resultado del gate y referencia del CI aceptado. | CD remota aprobada: ejecución 47713412774; gate conservado en `evidence/remote/latest/ci-gate.json`. |
| E09 - Publicación | Destino Docker Hub, etiqueta de commit y digest real. | Publicación en Docker Hub comprobada; referencia y digest en `evidence/remote/latest/published-image.txt`. |
| E10 - Recuperación | Otro job, imagen por digest, Compose, respuesta y cierre. | Segundo job recuperó por digest y obtuvo doce respuestas favorables; `evidence/remote/latest/monitor.json`. |
| E11 - Mantenimiento | Incidencia real, prueba que la revela, cambio y regresión. | Dos entradas ficticias pasaron de lectura permitida a bloqueo esperado; `maintenance-before.json` y `maintenance-after.json`. |

## Capturas necesarias para el reporte

1. Estructura del repositorio y los archivos `ci.yml` y `cd.yml` separados.
2. Ejecución local de Vitest con su resumen y la revisión evaluada.
3. Selección de la carpeta de ejemplo y propuesta generada. Mostrar claramente si se utilizó Gemini o el modo offline.
4. Pregunta por información faltante y respuesta; diferencias antes de escribir.
5. Autorización y archivos resultantes, conservando originales cuando corresponda.
6. Ejecución CI en GitHub: eventos, trabajos y reporte descargable.
7. CD aceptando o rechazando una revisión según su CI.
8. Construcción y prueba de la imagen antes de publicar; login y push como pasos diferentes.
9. Página de Docker Hub con la imagen y digest correspondiente.
10. Segundo job descargando por digest y ejecutando con Compose.
11. Informe de doce observaciones y retirada de recursos.
12. Caso de mantenimiento con resultados antes y después.

Cada pie de imagen debe indicar qué muestra, de qué revisión procede y qué permite concluir. Una captura del YAML explica la configuración; la ejecución se acredita con sus registros. No mostrar valores de claves, tokens ni archivos privados.

## Lectura de resultados

- Una respuesta simulada permite estudiar reglas del programa. No comprueba disponibilidad ni comportamiento del proveedor real.
- Un build favorable demuestra que se produjo una imagen; el arranque requiere su propia comprobación.
- Login aceptado no equivale a push aceptado: el destino también requiere permisos.
- Un caso no ejecutado permanece pendiente. La ausencia de registros no cuenta como resultado favorable.
- Una alerta detectada correctamente puede aprobar la prueba del detector aunque el servicio observado haya fallado.

## Reproducción final del 6 de diciembre

La clonación limpia de la revisión corregida aprobó 88 pruebas y la integración real del contexto Docker. Se descargó la imagen publicada por su digest y se obtuvieron doce respuestas favorables con Compose. El registro está en `evidence/local/clone-final-proof.json`. Los archivos iniciales se conservan como evidencia histórica, mientras `evidence/remote/latest/` identifica la entrega final.


## Verificación real de Gemini

Gemini real fue comprobado con gemini-4-hydrogen en dos escenarios: análisis de una aplicación y pregunta por el puerto ausente. La propuesta de cinco archivos se aplicó con autorización, se construyó y se ejecutó con Compose, obteniendo doce respuestas favorables. Las evidencias saneadas están en evidence/live/. La función auxiliar de explicación de informes encontró HTTP 503 y tiempos de espera del proveedor; no se considera aprobada en vivo. No se guardó la clave en el repositorio.

La suite actual tiene 91 pruebas aprobadas. El modo offline y las pruebas con respuestas controladas siguen identificados por separado.


La aplicación preparada durante la prueba real de Gemini está en `examples/gemini-prepared/`. Sus archivos reproducen la propuesta validada y aplicada; las trazas saneadas del modelo están en `evidence/live/`.
