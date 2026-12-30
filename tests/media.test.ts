import { afterAll, expect, test } from 'bun:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startMock } from './mock-receiver.ts';

const dir = await mkdtemp(join(tmpdir(), 'yamaha-remote-'));
const mock = startMock();
Object.assign(process.env, {
  YAMAHA_HOST: `localhost:${mock.server.port}`, PORT: '0', DATA_DIR: dir, ALLOW_LOCAL_LINKS: '1', WATCH_MS: '60', MEDIA_MAX_GB: '0.001',
});
const song = new Uint8Array(200_000).map((_, i) => i % 251);
// Fremder Server mit Radiostream, Datei, Playlist, Webseite und Weiterleitung
const web: Bun.Server<undefined> = Bun.serve({
  port: 0,
  fetch(req): Response {
    const { pathname } = new URL(req.url);
    if (pathname === '/radio') {
      let timer: Timer;
      return new Response(new ReadableStream({
        start(c) { timer = setInterval(() => c.enqueue(new Uint8Array(20_000)), 5); },
        cancel() { clearInterval(timer); },
      }), { headers: { 'content-type': 'audio/aacp', 'icy-name': 'Hafen & Radio <3' } });
    }
    if (pathname === '/lied.mp3') {
      const m = req.headers.get('range')?.match(/bytes=(\d+)-(\d+)/);
      if (!m) return new Response(song, { headers: { 'content-type': 'audio/mpeg' } });
      return new Response(song.slice(+m[1]!, +m[2]! + 1), { status: 206, headers: { 'content-type': 'audio/mpeg', 'content-range': `bytes ${m[1]}-${m[2]}/${song.length}` } });
    }
    if (pathname === '/sender.m3u') return new Response(`#EXTM3U\n#EXTINF:-1,Sender\n${web.url}radio\n`, { headers: { 'content-type': 'audio/x-mpegurl' } });
    if (pathname === '/hls.m3u8') return new Response('#EXTM3U\n#EXT-X-VERSION:3\n', { headers: { 'content-type': 'application/vnd.apple.mpegurl' } });
    if (pathname === '/weiter') return Response.redirect('/lied.mp3', 302);
    if (pathname === '/schleife') return Response.redirect('/schleife', 302);
    return new Response('<html>', { headers: { 'content-type': 'text/html' } });
  },
});
const { server } = await import('../server/index.ts');
const { isBlocked } = await import('../server/media.ts');
const base = `http://localhost:${server.port}`;
afterAll(async () => {
  for (const s of [server, mock.server, web]) s.stop(true);
  await rm(dir, { recursive: true, force: true });
});

const list = async (): Promise<any[]> => (await fetch(`${base}/api/media`)).json() as any;
const upload = (name: string, body: BodyInit = song, headers = {}) =>
  fetch(`${base}/api/media?name=${encodeURIComponent(name)}`, { method: 'POST', body, headers });
const command = async (body: object) => {
  const res = await fetch(`${base}/api/command`, { method: 'POST', body: JSON.stringify(body) });
  return { status: res.status, error: ((await res.json()) as any)?.error as string | undefined };
};
const state = async (): Promise<any> => (await fetch(`${base}/api/state`)).json();
const until = async (check: () => unknown) => {
  for (let i = 0; i < 60; i++) { if (await check()) return; await Bun.sleep(25); }
  throw new Error('Zeit abgelaufen');
};

test('Dateien hochladen, unpassende und zu große ablehnen', async () => {
  for (const name of ['01 Auf & Ab <live>.mp3', '02 Mitte.FLAC', '03 Ende.m4a']) expect((await upload(name)).status).toBe(200);
  expect((await upload('virus.exe')).status).toBe(502);
  expect((await upload('leer.mp3', '')).status).toBe(502);
  expect((await upload('../../böse.mp3', song, { origin: 'https://evil.example' })).status).toBe(403);
  expect((await upload('riesig.wav', new Uint8Array(900_000))).status).toBe(502); // Grenze liegt bei rund 1 MB
  expect((await list()).map((i) => i.title)).toEqual(['01 Auf & Ab <live>', '02 Mitte', '03 Ende']);
  expect((await readdir(dir)).filter((f) => !/^[0-9a-f]{32}\.audio$|^media\.json$/.test(f))).toEqual([]);
});

test('Dateien ausliefern, auch in Teilen', async () => {
  const [first] = await list();
  const full = await fetch(`${base}/media/${first.id}`);
  expect(full.headers.get('content-type')).toBe('audio/mpeg');
  expect(new Uint8Array(await full.arrayBuffer())).toEqual(song);
  const part = await fetch(`${base}/media/${first.id}`, { headers: { range: 'bytes=100-199' } });
  expect([part.status, (await part.arrayBuffer()).byteLength]).toEqual([206, 100]);
  expect((await fetch(`${base}/media/media.json`)).status).toBe(404);
  expect((await fetch(`${base}/media/..%2fmedia.json`)).status).toBe(404);
});

test('Receiver holt den Titel ab und spielt die Liste weiter', async () => {
  const [a, b, c] = await list();
  expect(await command({ do: 'playMedia', id: a.id })).toEqual({ status: 200, error: undefined });
  expect(mock.dlna).toMatchObject({ type: '200 audio/mpeg', state: 'PLAYING' });
  expect(await state()).toMatchObject({ title: '01 Auf & Ab <live>', media: a.id, source: { id: 'server' } });
  await until(() => mock.dlna.next.endsWith(b.id));
  await mock.finishTrack();
  await until(async () => (await state()).media === b.id && mock.dlna.next.endsWith(c.id));
  await command({ do: 'transport', action: 'next' });
  expect((await state()).media).toBe(c.id);
  await command({ do: 'transport', action: 'next' }); // am Ende geht es vorne weiter
  expect((await state()).media).toBe(a.id);
  await command({ do: 'transport', action: 'previous' });
  expect((await state()).media).toBe(c.id);
  await mock.finishTrack();
  await until(async () => (await state()).media === null);
});

test('Links: Radio, Playlist, Weiterleitung und verständliche Fehler', async () => {
  const before = (await list()).length;
  for (const path of ['radio', 'sender.m3u', 'weiter']) expect(await command({ do: 'addLink', url: `${web.url}${path}` })).toEqual({ status: 200, error: undefined });
  expect((await list()).slice(before).map((i) => i.title)).toEqual(['Hafen & Radio <3', 'Hafen & Radio <3', 'lied']);
  expect((await command({ do: 'addLink', url: `${web.url}hls.m3u8` })).error).toContain('HLS');
  expect((await command({ do: 'addLink', url: `${web.url}seite` })).error).toContain('direct link');
  expect((await command({ do: 'addLink', url: `${web.url}schleife` })).error).toContain('too many times');
  expect((await command({ do: 'addLink', url: 'file:///etc/passwd' })).error).toContain('http');
  for (const url of ['https://youtu.be/abc?si=x', 'https://music.youtube.com/watch?v=abc']) expect((await command({ do: 'addLink', url })).error).toContain('YouTube links don’t work here');
  expect((await command({ do: 'addLink', url: 'https://open.spotify.com/track/abc' })).error).toContain('Spotify Connect');
  const [radio, , song2] = (await list()).slice(before);
  await command({ do: 'playMedia', id: radio.id });
  expect(mock.dlna.type).toBe('200 audio/aac');
  expect(mock.dlna.bytes).toBeGreaterThan(50_000);
  const part = await fetch(`${base}/media/${song2.id}`, { headers: { range: 'bytes=0-9' } });
  expect([part.status, (await part.arrayBuffer()).byteLength]).toEqual([206, 10]);
});

test('Gelöschtes verschwindet auch von der Platte', async () => {
  const [a] = await list();
  expect((await command({ do: 'removeMedia', id: a.id })).status).toBe(200);
  expect((await fetch(`${base}/media/${a.id}`)).status).toBe(404);
  expect(await readdir(dir)).not.toContain(`${a.id}.audio`);
  expect((await command({ do: 'playMedia', id: a.id })).status).toBe(502);
});

test('Adressen dieses Rechners sind gesperrt, das Heimnetz nicht', () => {
  for (const a of ['127.0.0.1', '127.9.9.9', '0.0.0.0', '169.254.169.254', '::1', '::', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1']) expect([a, isBlocked(a)]).toEqual([a, true]);
  for (const a of ['192.168.0.20', '10.0.0.5', '93.184.216.34', '2606:4700::1111']) expect([a, isBlocked(a)]).toEqual([a, false]);
});
