# Asistente para preparar y publicar aplicaciones con Docker

Proyecto de automatización · Docker Login Action

**Institución:** Universidad Tecnológica de Ciudad Juárez  
**Alumno:** Ramírez Carmona Roberto  
**Grupo:** IDSM41  
**Profesor:** Elizondo Luna Francisco Javier  
**Fecha de implementación:** diciembre de 2026

Este archivo explica la implementación y distingue los resultados locales y remotos de las pruebas contra Gemini real, diferenciadas de las simulaciones. Los registros saneados se conservan en evidence/local y evidence/remote.

## Índice

1. Introducción y alcance
2. Aplicación de CI y CD
3. Proceso de desarrollo
4. Herramientas y pruebas
5. Imagen automatizada y registro
6. Ejecución desde el repositorio
7. Mantenimiento
8. Correspondencia con la primera parte
9. Resultados y limitaciones
10. Conclusión
11. Referencias

## 1. Introducción y alcance

El proyecto implementa un asistente local para preparar una aplicación Node.js HTTP sencilla. La persona selecciona una carpeta; el agente analiza archivos permitidos y pregunta lo que falta. El resultado es una propuesta revisable de configuración Docker y de automatización. La escritura de esos cambios se realiza después de la decisión del usuario.

Docker Login Action conserva su responsabilidad original: iniciar sesión en el registro desde GitHub Actions. La lógica nueva pertenece al asistente y a sus workflows. No se modifica el repositorio oficial para iniciar al agente ni para añadir un servidor de aplicaciones.

El primer alcance se limita a una aplicación sin base de datos indispensable. No se promete compatibilidad automática con cualquier proyecto. Una configuración aceptada todavía debe construirse y probarse. El arranque de demostración es temporal y no equivale a alojamiento público permanente.

## 2. Aplicación de CI y CD

La integración continua y la entrega continua se encuentran en archivos separados. El workflow CI comprueba cambios del repositorio del asistente. CD se inicia manualmente y revisa que exista CI favorable para la misma revisión de la rama autorizada antes de utilizar credenciales de publicación.

```mermaid
flowchart LR
  A[Push o pull request] --> B[ci.yml]
  B --> C[Pruebas y comprobaciones]
  C --> D[Resultado ligado al commit]
  E[Solicitud manual] --> F[cd.yml]
  D --> G{Misma revisión con CI aceptado}
  F --> G
  G -->|Sí| H[Build y comprobación local]
  G -->|No| I[Detener publicación]
  H --> J[Login y push]
  J --> K[Recuperación por digest en otro job]
```

**Figura 1. Separación de CI y CD.** Diagrama del diseño implementado. Las ejecuciones se acreditan mediante las evidencias del workflow; el dibujo por sí solo no demuestra su resultado.

CI no utiliza el token de Docker Hub para publicar. En CD, construir y comprobar la imagen ocurre antes de la autenticación. Después del login, Docker publica el mismo objeto local. El segundo job recupera la imagen pública mediante su digest y utiliza Compose para iniciar la aplicación.

La [ejecución CI](https://github.com/Maberick2/docker-publish-assistant/actions/runs/47713262888) y la [ejecución CD](https://github.com/Maberick2/docker-publish-assistant/actions/runs/47713412774) terminaron correctamente sobre la revisión registrada en evidence/remote/latest/provenance.json. El gate y el informe remoto se conservan como JSON.

## 3. Proceso de desarrollo

Se separaron la lectura del proyecto, la interacción con el modelo, la validación de propuestas y la escritura. Esta división permite probar reglas sin depender de consultas continuas al proveedor. Las herramientas ofrecidas al agente tienen operaciones limitadas; no se expone un ejecutor general de comandos.

El análisis distingue un dato encontrado en un archivo de una pregunta pendiente. El comando de inicio y el puerto deben proceder de información permitida o de una respuesta del usuario. La propuesta describe archivos, motivos y el estado original esperado, para evitar escribir sobre un cambio que ocurrió después del análisis.

La aplicación de una propuesta constituye un paso independiente. El programa muestra las diferencias, valida el alcance y solicita confirmación. Los archivos existentes se conservan mediante el mecanismo de respaldo del asistente. Si aparece un conflicto, la operación debe informar que hace falta analizar de nuevo en lugar de atribuirse una actualización correcta.

```mermaid
sequenceDiagram
  participant U as Usuario
  participant A as Programa local
  participant M as Gemini
  participant F as Carpeta autorizada
  U->>A: Selecciona la aplicación
  A->>M: Contexto permitido y herramientas
  M->>A: Solicita lectura o pregunta
  A->>F: Valida ruta y lee lo permitido
  A->>M: Resultado de herramienta
  M->>A: Propone archivos
  A->>A: Comprueba contrato y límites
  A->>U: Presenta preguntas y diferencias
  U->>A: Revisa y autoriza
  A->>F: Aplica cambios comprobados
```

**Figura 2. Interacción prevista por las interfaces del programa.** El modelo solicita operaciones, mientras el programa controla su ejecución y el usuario decide sobre la escritura. La evidencia de una llamada real se registra por separado de los casos con proveedor simulado.

Para la demostración se incluye una aplicación de ejemplo con una ruta de salud. Esta aplicación permite estudiar preparación, construcción y ejecución sin incorporar información privada ni una dependencia de base de datos.

**Capturas propias que corresponden a este apartado:** estructura de carpetas; pregunta por un dato ausente; propuesta; diferencias; aceptación; archivos resultantes.

## 4. Herramientas y pruebas

| Herramienta | Responsabilidad |
| --- | --- |
| Node.js | Ejecutar el asistente, la aplicación y las comprobaciones HTTP. |
| Vitest | Ejecutar los casos del núcleo y las reglas del pipeline. |
| Gemini | Analizar contexto mediante llamadas a funciones y preparar propuestas. |
| Git y GitHub | Conservar cambios, revisar propuestas y vincular resultados a una revisión. |
| GitHub Actions | Ejecutar CI y CD con eventos y permisos separados. |
| Docker y Compose | Construir, ejecutar y administrar el entorno temporal. |
| Docker Login Action | Autenticación con Docker Hub en el job autorizado. |

Las pruebas del asistente utilizan respuestas controladas del proveedor para estudiar decisiones del programa y situaciones de error. Se necesita distinguirlas de una prueba real contra Gemini: el uso de una simulación no demuestra que la clave, la cuota o el modelo externo estén disponibles.

Los casos deben cubrir entrada completa, datos ausentes, archivos existentes, conflictos, rutas externas, archivos sensibles y respuestas inválidas. Para el pipeline se comprueban aceptación de CI, identidad del commit, interpretación de resultados de monitorización y propagación de fallos. Los resultados concretos se conservan en los reportes de la ejecución.

Git aporta el historial local. El requisito de pull, push y pull request se demuestra en el repositorio remoto, con sus revisiones y sus registros. No se considera cumplido únicamente por incluir los comandos en este documento.

La revisión publicada se identifica en el repositorio y en los registros de CI/CD. La primera ejecución local consolidada aprobó 56 pruebas. La corrección M05 se revisó mediante el [pull request 2](https://github.com/Maberick2/docker-publish-assistant/pull/2), con CI favorable, y se integró antes de la entrega final. La ampliación de regresión terminó con 88 casos aprobados.

## 5. Imagen automatizada y registro

El candidato se construye para una plataforma conocida. Se inicia localmente y se comprueba la respuesta esperada antes de publicarlo. La imagen probada y la que se envía al registro corresponden al mismo objeto local; no se introduce una reconstrucción entre ambos pasos.

Docker Login Action inicia sesión utilizando los secretos del contexto de publicación. Un paso posterior realiza el push. El informe diferencia autenticación aceptada, publicación aceptada y digest obtenido. Una cuenta puede autenticarse correctamente y carecer de permisos para el destino seleccionado.

La etiqueta relaciona la imagen con la revisión de origen. El digest remoto permite referirse al contenido publicado al recuperarlo en otro trabajo. Los valores concretos de etiqueta, identidad local y digest se añaden después de observarlos; no se inventan para completar el texto.

La [imagen publicada](https://hub.docker.com/r/makalister2/docker-publish-assistant-demo) quedó identificada por el digest registrado en evidence/remote/latest/published-image.txt. El segundo job pudo recuperarla públicamente sin heredar las credenciales del job de publicación.

## 6. Ejecución desde el repositorio

El código de la aplicación de ejemplo se conserva en Git. La prueba local utiliza los archivos de esa copia identificada; la prueba remota obtiene el contenido mediante checkout. Después de publicar, otro job recupera la imagen por digest y la ejecuta con Compose.

La definición Compose organiza el servicio y su red en un host Ubuntu proporcionado por GitHub. La dirección HTTP local solo se consulta dentro del entorno de comprobación. No queda una instancia pública al terminar el workflow.

Se realizan doce observaciones nominales y se registran sus tiempos y resultados. La aceptación nominal requiere todas las respuestas favorables. Tres fallos consecutivos determinan un aviso crítico; esa regla no elimina fallos aislados ni convierte las muestras ausentes en respuestas correctas. Antes del cierre se conservan los logs y se intenta retirar el proyecto temporal.

**Evidencias registradas:** referencia por digest, Compose aplicado, respuesta HTTP, informe de muestras, logs y cierre. La ejecución local de la imagen y la recuperación desde Docker Hub se acreditan por separado.

## 7. Mantenimiento

El recorrido de mantenimiento parte de un problema observado, una expectativa y una reproducción. La corrección debe ser pequeña y acompañarse de una prueba que vuelva a detectar el problema si se introduce de nuevo. El caso M01 relaciona el puerto confirmado con los archivos que utilizan ese dato.

Las incidencias reales de implementación y su regresión se mantienen en `MANTENIMIENTO.md`. No se utiliza una corrección hipotética como si hubiera ocurrido. Cambios en el modelo, sus instrucciones, las herramientas y las plantillas también requieren repetir los casos pertinentes.

La comprobación M05 utilizó archivos canario ficticios para revisar el contexto de construcción. Las exclusiones anteriores permitían incorporar credentials.json, id_rsa y nested/.env a una imagen de prueba del caso consumidor. Se añadieron patrones recursivos de nombres conocidos y casos de regresión. La imagen posterior excluyó los tres canarios y conservó package.json y server.js. La política no se presenta como detector universal de secretos.

## 8. Correspondencia con la primera parte

La matriz de `REQUIREMENTS.md` relaciona F01–F09 con los archivos y comprobaciones. Se conserva el agente local, la preparación de propuestas y la autorización del usuario. También se mantienen CI propio, publicación controlada de una imagen comprobada, arranque por digest, Compose y observación temporal.

La organización usa tareas pequeñas con criterios de aceptación. Una propuesta de código, una ejecución local y una publicación remota son estados diferentes. El equipo decide cuándo existe evidencia suficiente para cerrar cada tarea.

## 9. Resultados y limitaciones

El inventario `EVIDENCIAS.md` contiene el estado real de cada comprobación. La ejecución final aprobó 88 pruebas y las ejecuciones remotas CI y CD terminaron correctamente sobre la revisión corregida. La primera ejecución histórica había aprobado 56 casos antes de ampliar la regresión. El segundo job de CD recuperó la imagen por digest y registró doce observaciones favorables. También se repitió el recorrido desde una clonación limpia de la revisión corregida: instalación, 88 pruebas, comprobación real del contexto y doce respuestas favorables con Compose. El código disponible no se presenta como evidencia de una operación remota que todavía no se ha realizado.

Las fronteras de la demostración son una aplicación Node.js sencilla, una plataforma de imagen, un destino de publicación y un entorno de ejecución temporal. La disponibilidad del proveedor de IA, del motor Docker, de GitHub y del registro debe comprobarse en cada integración.

### Verificación real de Gemini

Gemini real fue comprobado con gemini-4-hydrogen en dos escenarios: análisis de una aplicación y pregunta por el puerto ausente. La propuesta de cinco archivos se aplicó con autorización, se construyó y se ejecutó con Compose, obteniendo doce respuestas favorables. Las evidencias saneadas están en evidence/live/. La función auxiliar de explicación de informes encontró HTTP 503 y tiempos de espera del proveedor; no se considera aprobada en vivo. No se guardó la clave en el repositorio.

La suite actual tiene 91 pruebas aprobadas. El modo offline y las pruebas con respuestas controladas siguen identificados por separado.

## 10. Conclusión

La implementación permite separar el análisis asistido por IA de las operaciones que verifican y distribuyen la aplicación. La propuesta de archivos se revisa antes de escribir y su funcionamiento se comprueba mediante herramientas. CI valida cambios del repositorio y CD organiza la publicación y ejecución sobre una revisión aceptada.

Docker Login Action conserva una función concreta dentro del recorrido: autenticar con el registro. El agente aporta preparación y explicación, mientras las pruebas y los registros aportan evidencia técnica. El cierre completo de la entrega exige conservar tanto los resultados locales como los de publicación y recuperación externas.

La aplicación preparada durante la prueba real de Gemini está en `examples/gemini-prepared/`. Sus archivos reproducen la propuesta validada y aplicada; las trazas saneadas del modelo están en `evidence/live/`.


## 11. Referencias

- Docker. [Docker Login Action](https://github.com/docker/login-action).
- Docker. [Docker Compose](https://docs.docker.com/compose/).
- GitHub. [GitHub Actions](https://docs.github.com/en/actions).
- Google. [Function calling con Gemini](https://ai.google.dev/gemini-api/docs/function-calling).
- Vitest. [Documentación](https://vitest.dev/guide/).
- Reporte de análisis del proyecto Docker Login Action, primera parte del mismo equipo. Se utiliza para contrastar alcance y criterios, no como prueba de ejecución.

Los reportes de otros equipos se consultaron únicamente como ejemplos de organización y explicación de evidencias. Sus capturas, cifras y ejecuciones no acreditan este proyecto.
