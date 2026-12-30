import { isIP } from 'node:net';
import { join, posix } from 'node:path';
import type { Server } from 'bun';
import { Command, run } from './commands.ts';
import { registry, withDevice, YamahaError } from './devices.ts';
import { mcp } from './mcp.ts';
import { addFile, listMedia, MAX_FILE_BYTES, serveMedia } from './media.ts';
import { langOf, message, type Lang } from './messages.ts';
import { setMediaPort } from './renderer.ts';
import { VERSION } from './version.ts';
import * as yamaha from './yamaha.ts';

/** In der fertigen Programmdatei liegt die Oberfläche eingebettet neben dem Code. */
const DIST = join(import.meta.dir, process.env.STANDALONE ? 'dist' : '../dist');
/** Daran erkennt ein zweiter Start, dass das Programm schon läuft. */
export const HEALTH = 'yamaha-remote';
const POLL_MS = 2000;
const extraHosts = (process.env.ALLOWED_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);

/**
 * Es gibt keinen Login. Damit trotzdem keine fremde Webseite über den Browser die Anlage steuert,
 * lassen wir nur Heimnetz-Adressen zu (gegen DNS-Rebinding) und nur Anfragen von der eigenen Seite.
 */
function trusted(req: Request): boolean {
  const host = req.headers.get('host') ?? '';
  const name = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  const local = isIP(name) > 0 || !name.includes('.') || /\.(local|lan|home|internal|box)$/.test(name);
  if (!local && !extraHosts.includes(name)) return false;
  const origin = req.headers.get('origin');
  return !origin || (URL.canParse(origin) && new URL(origin).host === host);
}

// ---------- Live-Status: je Receiver ein Poll für alle offenen Browser ----------

/** `last` ist die letzte Nachricht, je nach Sprache des Browsers. */
type Hub = { clients: Map<ReadableStreamDefaultController<string>, Lang>; timer?: Timer; last?: (lang: Lang) => string };
const hubs = new Map<string, Hub>();

const event = (data: object) => `data: ${JSON.stringify(data)}\n\n`;

async function poll(id: string, hub: Hub) {
  clearTimeout(hub.timer);
  const last = await registry.resolve(id).then((d) => withDevice(d, yamaha.getState)).then(
    (state) => { const data = event({ state }); return () => data; },
    (e: Error) => (lang: Lang) => event({ error: e instanceof YamahaError ? e.in(lang) : e.message }),
  );
  hub.last = last;
  for (const [c, lang] of hub.clients) {
    try { c.enqueue(last(lang)); } catch { hub.clients.delete(c); }
  }
  clearTimeout(hub.timer);
  if (hub.clients.size) hub.timer = setTimeout(poll, POLL_MS, id, hub);
  else if (hubs.get(id) === hub) hubs.delete(id);
}

function events(req: Request, id: string, lang: Lang, server: Server<undefined>) {
  server.timeout(req, 0);
  const hub: Hub = hubs.get(id) ?? { clients: new Map() };
  hubs.set(id, hub);
  let self: ReadableStreamDefaultController<string>;
  const stream = new ReadableStream<string>({
    start(c) {
      self = c;
      hub.clients.set(c, lang);
      if (hub.last && hub.clients.size > 1) c.enqueue(hub.last(lang));
      void poll(id, hub);
    },
    cancel() { hub.clients.delete(self); },
  });
  return new Response(stream, {
    headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'x-accel-buffering': 'no' },
  });
}

// ---------- Routen ----------

const fail = (error: string, status: number) => Response.json({ error }, { status });

async function api(req: Request, url: URL, lang: Lang, server: Server<undefined>): Promise<Response> {
  const route = `${req.method} ${url.pathname}`;
  const id = url.searchParams.get('device') ?? '';
  try {
    if (route === 'GET /api/events') return events(req, id, lang, server);
    if (route === 'GET /api/devices') {
      return Response.json((await registry.list()).map(({ id, model, room }) => ({ id, model, room })));
    }
    if (route === 'GET /api/media') return Response.json((await listMedia()).map(({ id, title, type }) => ({ id, title, type })));
    if (route === 'POST /api/media') {
      server.timeout(req, 0); // große Dateien über WLAN dauern
      const { title } = await addFile(url.searchParams.get('name') ?? '', req.body);
      return Response.json({ title });
    }
    return await withDevice(await registry.resolve(id), () => handle(req, url, route, lang));
  } catch (e) {
    if (e instanceof YamahaError) return fail(e.in(lang), 502);
    console.error(e);
    return fail(message(lang, 'unexpected'), 500);
  }
}

async function handle(req: Request, url: URL, route: string, lang: Lang): Promise<Response> {
  switch (route) {
    case 'GET /api/state': return Response.json(await yamaha.getState());
    case 'GET /api/art': return (await yamaha.getArt()) ?? new Response(null, { status: 404 });
    case 'GET /api/presets': return Response.json(await yamaha.getPresets());
    case 'GET /api/recent': return Response.json(await yamaha.getRecent());
    case 'GET /api/queue': return Response.json(await yamaha.getQueue());
    case 'GET /api/stations': return Response.json(await yamaha.getStations(url.searchParams.get('band') === 'dab' ? 'dab' : 'fm'));
    case 'GET /api/list': return Response.json(await yamaha.browse(Math.max(0, Number(url.searchParams.get('offset')) || 0)));
    case 'POST /api/command': {
      const command = Command.safeParse(await req.json().catch(() => null));
      if (!command.success) return fail(message(lang, 'badCommand'), 400);
      const result = await run(command.data);
      for (const [id, hub] of hubs) {
        clearTimeout(hub.timer);
        hub.timer = setTimeout(poll, 250, id, hub);
      }
      return Response.json(command.data.do === 'open' || command.data.do === 'back' ? result : null);
    }
    default: return fail(message(lang, 'notFound'), 404);
  }
}

async function asset(pathname: string, lang: Lang): Promise<Response> {
  let path: string;
  try {
    path = posix.normalize(decodeURIComponent(pathname)); // das normale normalize() macht unter Windows Backslashes daraus
  } catch {
    return new Response(null, { status: 400 });
  }
  const file = Bun.file(join(DIST, path === '/' ? 'index.html' : path));
  if (path.includes('..') || !(await file.exists())) return new Response(message(lang, 'notFound'), { status: 404 });
  const cache = path.startsWith('/_astro/') ? 'public, max-age=31536000, immutable' : 'no-cache';
  return new Response(file, { headers: { 'cache-control': cache } });
}

export function start(port: number) {
  const server = Bun.serve({
    port,
    idleTimeout: 60,
    maxRequestBodySize: MAX_FILE_BYTES + 1024,
    async fetch(req, server) {
      const url = new URL(req.url);
      if (url.pathname === '/health') return new Response(HEALTH);
      const lang = langOf(req, url);
      if (!trusted(req)) return fail(message(lang, 'forbidden'), 403);
      if (url.pathname === '/mcp') return mcp.fetch(req);
      if (url.pathname.startsWith('/media/') && (req.method === 'GET' || req.method === 'HEAD')) {
        server.timeout(req, 0); // bei Pause ruht die Verbindung lange
        return serveMedia(req, url.pathname.slice('/media/'.length));
      }
      if (url.pathname.startsWith('/api/')) return api(req, url, lang, server);
      return asset(url.pathname, lang);
    },
  });
  setMediaPort(server.port!);
  console.log(`Yamaha Remote ${VERSION}: http://localhost:${server.port}  (MCP at /mcp)`);
  void registry.refresh().catch((e) => console.error('Receiver discovery failed:', e));
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => process.exit(0));
  return server;
}
