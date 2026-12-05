import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
export function app(req, res) {
  if (req.url === '/salud') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', application: 'docker-assistant-example' }));
  } else if (req.url === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html lang="es"><meta charset="utf-8"><title>Ejemplo Docker</title><h1>Aplicación preparada para Docker</h1><p>La imagen ejecuta el proyecto de ejemplo.</p><a href="/salud">Comprobar salud</a></html>');
  } else { res.writeHead(404); res.end('No encontrado'); }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 3000);
  createServer(app).listen(port, '0.0.0.0', () => console.log(`Aplicación en puerto ${port}`));
}
