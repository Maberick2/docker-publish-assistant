# Asistente para preparar aplicaciones Node.js con Docker

Este programa local ayuda a revisar una aplicación HTTP sencilla, pregunta por los datos que faltan y prepara una propuesta de Dockerfile, `.dockerignore`, Compose y dos workflows separados. La persona revisa la propuesta antes de escribirla en su proyecto.

Repositorio del proyecto: [Maberick2/docker-publish-assistant](https://github.com/Maberick2/docker-publish-assistant). El destino de imagen configurado para la demostración es `makalister2/docker-publish-assistant-demo` en Docker Hub; su publicación se acredita con la ejecución CD y el digest correspondiente.

El agente usa Gemini mediante herramientas limitadas. No necesita modificar el repositorio oficial de Docker Login Action. La línea `uses: docker/login-action` aparece después, en el workflow de publicación, para iniciar sesión en Docker Hub. Esa acción no inicia al agente, no construye y no publica la imagen por sí sola.

## Abrir el asistente con un solo comando

En la carpeta del asistente ejecuta:

```powershell
npm start
```

En Windows también puedes abrir `Iniciar_Asistente.cmd` con doble clic. Necesitas Node.js 22 o superior y Docker Desktop con contenedores Linux para construir y ejecutar.

El asistente pide la carpeta de tu aplicación (también acepta rutas entre comillas), ofrece Gemini o una práctica offline, carga la clave guardada o la solicita de forma oculta si no está configurada, detecta el puerto o pregunta por él y prepara cinco archivos. Puedes revisar el contenido antes de autorizar su escritura. Después construye la imagen, arranca Compose con un puerto local disponible y realiza doce comprobaciones HTTP. Muestra el enlace de la aplicación; al pulsar Enter o cancelar retira únicamente los recursos de esa prueba. Los archivos y el resultado JSON quedan en tu proyecto.

Si Gemini devuelve un error temporal, puedes reintentar, salir o elegir explícitamente la práctica offline. Para HTTP 429 se distingue cuota cero, cuota diaria, límite por minuto o causa no especificada según lo informado por Google. Si la cuota es cero o diaria, no se ofrece un reintento inmediato; el asistente muestra el enlace para consultar las cuotas del proyecto en AI Studio. No se sustituye la IA sin avisarte. En Windows puedes recordar la clave: se guarda cifrada con DPAPI para tu usuario en el almacenamiento local de la aplicación, fuera del repositorio. Se recupera automáticamente en las próximas sesiones. Si eliges no recordarla, solo se usa durante la sesión. No se introduce en el Dockerfile ni se transmite al contenedor. Para reemplazarla usa `npm start -- config`; para eliminar la copia guardada usa `npm start -- forget-key`. Las variables de entorno tienen prioridad cuando están configuradas.

La ruta HTTP elegida debe existir en la aplicación: no crea un endpoint nuevo. En el tablero de tareas funcionan `/` y `/salud`; una ruta inventada como `/prueba` devuelve 404. El asistente valida el formato de las respuestas, reutiliza datos conocidos y registra el estado HTTP y la etapa del fallo en el informe de ejecución.

El alcance sigue siendo Node.js HTTP sencillo con `package.json`, `package-lock.json` y `npm start`. La publicación en Docker Hub se realiza después mediante los workflows CI y CD separados, con las credenciales de Actions configuradas en el repositorio de la aplicación. El modo guiado no publica por sí solo.

## Recorrido

```mermaid
flowchart TD
  A[Usuario selecciona una carpeta local] --> B[Agente lee archivos permitidos y pregunta]
  B --> C[Propuesta y diferencias]
  C --> D[Usuario autoriza la escritura]
  D --> E[Archivos en el repositorio de la aplicación]
  E --> F[CI: comprobaciones sin credenciales de publicación]
  F --> G[CD manual: verifica CI de la misma revisión]
  G --> H[Construye y prueba una imagen local]
  H --> I[Login Action autentica]
  I --> J[Docker publica la misma imagen]
  J --> K[Otro job recupera por digest y ejecuta con Compose]
  K --> L[Doce observaciones, informes y cierre]
```

## Antes de empezar

- Node.js compatible con el campo `engines` de `package.json` y npm.
- Docker Desktop con el motor Linux en funcionamiento para las pruebas de contenedores.
- Una aplicación Node.js HTTP sin base de datos indispensable, con `package.json`, archivo de bloqueo y comando de inicio.
- Para IA real: acceso a Gemini, mediante la configuración protegida del asistente o las variables de entorno `GEMINI_API_KEY` y `GEMINI_MODEL`. No pegues esas claves en los archivos del proyecto.
- Para publicar: repositorio propio de GitHub, cuenta Docker Hub y repositorio de imagen público.

## Instalación y comprobaciones

Abre una terminal en esta carpeta:

```powershell
npm ci
npm test
npm run check
```

Con Docker iniciado, `npm run test:docker` comprueba dentro de una imagen real que tres archivos ficticios sensibles queden excluidos y que los archivos de la aplicación permanezcan presentes. Esta comprobación también se ejecuta en CI. Las exclusiones cubren nombres conocidos; revisa siempre el contexto antes de publicar.

Los casos con respuestas simuladas comprueban el programa sin llamar al proveedor. Una prueba simulada aprobada no acredita que una petición real a Gemini haya funcionado.

## Modelo configurado y límites

El modelo predeterminado es `gemini-3.1-flash-lite`, compatible con llamadas a funciones y disponible en el nivel gratuito de Google. Puedes consultar [sus capacidades](https://aistudio.google.com/docs/models/gemini-3.1-flash-lite) y [la disponibilidad del nivel gratuito](https://aistudio.google.com/docs/pricing#gemini-3.1-flash-lite). El inicio guiado muestra el modelo que utiliza. Una configuración guardada o una variable de entorno explícita tiene prioridad sobre el modelo predeterminado.

Se comprobó en vivo el recorrido con Flash-Lite: análisis de la aplicación de tareas, propuesta de cinco archivos, aplicación en una copia, construcción y ejecución con Docker y Compose y doce respuestas favorables. La evidencia está en `evidence/live/gemini-lite-live.json`. Durante el diagnóstico, Hydrogen devolvió cuota diaria agotada y Flash 3.8 devolvió indisponibilidad temporal; no son errores de las credenciales ni de Docker. Los modelos gratuitos también tienen cuotas: una ejecución del agente puede hacer varias solicitudes. El cambio de modelo no garantiza disponibilidad ilimitada ni activa facturación.

## Dos modos que conviene distinguir

**Gemini:** el modelo participa en el análisis mediante llamadas a funciones. El programa controla las rutas y las operaciones permitidas. Las respuestas del modelo se validan antes de considerarse propuestas. El modelo propone datos y explica sus decisiones; el programa compone los cinco archivos mediante plantillas controladas, sin aceptar código arbitrario redactado por el modelo.

**Offline:** genera una referencia determinista para practicar y probar las herramientas. Sus resultados se identifican como `offline`; no son evidencia de uso real de IA.

Las instrucciones exactas del CLI se pueden consultar con:

```powershell
node src/cli.js --help
```

Para empezar desde una aplicación sin configuración Docker, prepara una copia que contenga solo su código y manifiestos:

```powershell
New-Item -ItemType Directory -Path demo-usuario
Copy-Item examples/node-http/package.json, examples/node-http/package-lock.json, examples/node-http/server.js, examples/node-http/server.test.js -Destination demo-usuario
node src/cli.js analyze demo-usuario --offline --port 3000 --health-path /salud
node src/cli.js apply demo-usuario --proposal demo-usuario/.docker-assistant/proposal.json
```

El último comando muestra los cambios y solicita escribir `APLICAR`. Esta práctica es offline: no atribuyas su propuesta a Gemini. Para el recorrido real, configura las variables del proveedor y analiza otra copia omitiendo `--offline`:

```powershell
node src/cli.js analyze demo-usuario --port 3000 --health-path /salud
```

El análisis y la aplicación de la propuesta son operaciones distintas. Examina las preguntas pendientes y las diferencias antes de escribir. No uses una aplicación con datos privados para la primera demostración. Si vuelves a analizar una carpeta ya preparada, el programa debe distinguir archivos nuevos, existentes e idénticos.

## CI y CD separados

| Archivo | Inicio | Responsabilidad |
| --- | --- | --- |
| `.github/workflows/ci.yml` | Push, pull request o solicitud manual | Pruebas del asistente y comprobaciones de la aplicación de ejemplo. |
| `.github/workflows/cd.yml` | Solicitud manual sobre la rama principal | Comprobar CI de la misma revisión, construir, probar, autenticar, publicar y ejecutar la imagen. |

En CD configura estas variables de Actions:

| Tipo | Nombre | Contenido |
| --- | --- | --- |
| Variable | `DOCKERHUB_USERNAME` | Usuario de Docker Hub. |
| Variable | `DOCKERHUB_IMAGE` | Destino `usuario/nombre-de-imagen`, público para el segundo trabajo. |
| Secret | `DOCKERHUB_TOKEN` | Token con permiso de publicación en ese destino. |

El token de Docker Hub pertenece al job que publica; no se envía al modelo. La clave de Gemini pertenece al asistente local; no se introduce en el Dockerfile ni en la imagen de la aplicación.

## Construcción y ejecución locales de la aplicación de ejemplo

Estos comandos prueban la aplicación y las herramientas de observación. No publican una imagen:

```powershell
docker build -t docker-assistant-demo:local examples/node-http
docker run -d --name docker-assistant-demo -p 127.0.0.1:18080:3000 docker-assistant-demo:local
node scripts/smoke.js http://127.0.0.1:18080/salud
node scripts/monitor.js http://127.0.0.1:18080/salud evidence/local-monitor.json
docker logs docker-assistant-demo
docker rm -f docker-assistant-demo
```

El nombre del contenedor es exclusivo de este ejemplo. Si ya existe, revisa a qué ejecución pertenece antes de retirarlo. En CI/CD el proyecto Compose usa un nombre asociado a la ejecución.

## Qué se comprueba al publicar

La publicación se vincula al commit aceptado. Primero se construye una imagen local de una plataforma y se comprueba su respuesta. Luego Docker Login Action autentica y Docker publica ese mismo objeto, sin reconstruirlo entre prueba y publicación. Se conserva la identidad local y el digest remoto.

En un job distinto, Compose recupera la imagen pública por digest. Las doce observaciones nominales deben ser favorables. Tres fallos consecutivos generan un aviso crítico; esa regla no convierte los otros fallos en éxitos. Los registros se guardan antes de intentar el cierre.

La dirección local del runner sirve durante la prueba. No queda un sitio público permanente al terminar el workflow.

## Documentación y evidencia

- [Correspondencia con la primera parte y los requisitos](docs/REQUIREMENTS.md).
- [Inventario de evidencias y capturas](docs/EVIDENCIAS.md).
- [Mantenimiento y regresión](docs/MANTENIMIENTO.md).
- [Texto base para el reporte de implementación](docs/SEGUNDA_PARTE.md).

Los resultados deben leerse en el inventario de evidencias. La existencia de estos archivos no demuestra una ejecución remota ni una publicación en Docker Hub.

Una comprobación anterior aprobó 88 pruebas de Vitest. La primera ejecución histórica había aprobado 56, antes de ampliar los casos de exclusión del contexto Docker. También se ejecutó el ejemplo en Docker y se obtuvieron doce observaciones favorables. Los archivos saneados se conservan en `evidence/local/`; la integración principal con Gemini real ya está comprobada en dos escenarios. Las pruebas del transporte simulado se identifican como `mocked-provider` y la práctica determinista como `offline`.

## Ejecuciones remotas comprobadas

- [CI aprobada](https://github.com/Maberick2/docker-publish-assistant/actions/runs/47713262888).
- [CD aprobada](https://github.com/Maberick2/docker-publish-assistant/actions/runs/47713412774), con publicación y recuperación por digest en un runner distinto.
- [Imagen en Docker Hub](https://hub.docker.com/r/makalister2/docker-publish-assistant-demo).

La revisión de código comprobada y su digest se conservan en `evidence/remote/latest/provenance.json`. El job de recuperación registró doce respuestas favorables. Estos enlaces corresponden a esa revisión; un commit posterior necesita sus propias comprobaciones. Gemini real fue comprobado con gemini-4-hydrogen en dos escenarios: análisis de una aplicación y pregunta por el puerto ausente. La propuesta de cinco archivos se aplicó con autorización, se construyó y se ejecutó con Compose, obteniendo doce respuestas favorables. Las evidencias saneadas están en evidence/live/. La función auxiliar de explicación de informes encontró HTTP 503 y tiempos de espera del proveedor; no se considera aprobada en vivo. No se guardó la clave en el repositorio.

La última revisión de código comprobada es `e8671de98208364e59aaa370022f21ee2f9a25f1`. Se reprodujo desde una clonación limpia: instalación, 88 pruebas, comprobación real de aislamiento del contexto Docker y ejecución de la imagen publicada con doce respuestas favorables. El caso M05 y la regresión se revisaron en el [pull request de corrección](https://github.com/Maberick2/docker-publish-assistant/pull/2).


## Verificación real de Gemini

Gemini real fue comprobado con gemini-4-hydrogen en dos escenarios: análisis de una aplicación y pregunta por el puerto ausente. La propuesta de cinco archivos se aplicó con autorización, se construyó y se ejecutó con Compose, obteniendo doce respuestas favorables. Las evidencias saneadas están en evidence/live/. La función auxiliar de explicación de informes encontró HTTP 503 y tiempos de espera del proveedor; no se considera aprobada en vivo. No se guardó la clave en el repositorio.

La suite actual tiene 127 pruebas aprobadas. El modo offline y las pruebas con respuestas controladas siguen identificados por separado.


La aplicación preparada durante la prueba real de Gemini está en `examples/gemini-prepared/`. Sus archivos reproducen la propuesta validada y aplicada; las trazas saneadas del modelo están en `evidence/live/`.
