// Eigene Musik: hochgeladene Dateien und Links. Der Receiver holt sich beides über /media/<id> von hier ab.
import { mkdir, rename, rm } from 'node:fs/promises';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { YamahaError } from './devices.ts';

export type MediaItem = { id: string; title: string; type: 'file' | 'link'; mime: string; size: number; url?: string };

/** Formate, die MusicCast-Geräte per DLNA annehmen. OGG und Opus gehören nicht dazu. */
const FORMATS: Record<string, string> = {
  mp3: 'audio/mpeg', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav',
  aif: 'audio/aiff', aiff: 'audio/aiff', dsf: 'audio/x-dsf', dff: 'audio/x-dff', wma: 'audio/x-ms-wma',
};
const ALIASES: Record<string, string> = {
  'audio/mp3': 'audio/mpeg', 'audio/x-mpeg': 'audio/mpeg', 'audio/x-flac': 'audio/flac', 'audio/x-m4a': 'audio/mp4',
  'audio/m4a': 'audio/mp4', 'audio/aacp': 'audio/aac', 'audio/x-aac': 'audio/aac', 'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav', 'audio/vnd.wave': 'audio/wav', 'audio/x-aiff': 'audio/aiff',
};
export const EXTENSIONS = Object.keys(FORMATS);
export const MAX_FILE_BYTES = 1024 ** 3;
const MAX_TOTAL_BYTES = (Number(process.env.MEDIA_MAX_GB) || 10) * 1024 ** 3;

function dataDir(): string {
  if (process.env.DATA_DIR) return process.env.DATA_DIR;
  if (!process.env.STANDALONE) return join(import.meta.dir, '../data');
  if (process.platform === 'win32') return join(process.env.LOCALAPPDATA ?? homedir(), 'yamaha-remote');
  if (process.platform === 'darwin') return join(homedir(), 'Library/Application Support/yamaha-remote');
  return join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local/share'), 'yamaha-remote');
}
const DIR = dataDir();
const INDEX = join(DIR, 'media.json');
const pathOf = (item: MediaItem) => join(DIR, `${item.id}.audio`);

let items: MediaItem[] | null = null;
let saving: Promise<unknown> = Promise.resolve();

export async function listMedia(): Promise<MediaItem[]> {
  if (!items) {
    const file = Bun.file(INDEX);
    const loaded = (await file.exists()) ? ((await file.json()) as MediaItem[]) : [];
    items ??= loaded;
  }
  return items;
}

/** Erst daneben schreiben, dann umbenennen: Ein Absturz hinterlässt nie eine halbe Liste. */
function save(): Promise<unknown> {
  const write = async () => {
    await mkdir(DIR, { recursive: true });
    await Bun.write(`${INDEX}.neu`, JSON.stringify(items, null, 2));
    await rename(`${INDEX}.neu`, INDEX);
  };
  const run = saving.then(write, write);
  saving = run.catch(() => {});
  return run;
}

async function add(item: MediaItem): Promise<MediaItem> {
  (await listMedia()).push(item);
  await save();
  return item;
}

const newId = () => crypto.randomUUID().replaceAll('-', '');
const cleanTitle = (title: string) => title.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200);
const extensionOf = (name: string) => name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? '';

// ---------- Dateien ----------

let reserved = 0; // laufende Uploads zählen mit, sonst reißen mehrere gleichzeitig die Grenze

export async function addFile(name: string, body: ReadableStream<Uint8Array> | null): Promise<MediaItem> {
  const ext = extensionOf(name);
  const mime = FORMATS[ext];
  if (!mime) throw new YamahaError('badFormat', name, EXTENSIONS.join(', '));
  if (!body) throw new YamahaError('fileEmpty');
  const item: MediaItem = { id: newId(), title: cleanTitle(name.slice(0, -ext.length - 1)) || cleanTitle(name), type: 'file', mime, size: 0 };
  await mkdir(DIR, { recursive: true });
  const part = `${pathOf(item)}.teil`;
  const writer = Bun.file(part).writer();
  try {
    const used = (await listMedia()).reduce((sum, i) => sum + i.size, 0);
    for await (const chunk of body) {
      item.size += chunk.byteLength;
      reserved += chunk.byteLength;
      if (item.size > MAX_FILE_BYTES) throw new YamahaError('fileTooBig');
      if (used + reserved > MAX_TOTAL_BYTES) throw new YamahaError('storageFull');
      writer.write(chunk);
      await writer.flush();
    }
    await writer.end();
    if (!item.size) throw new YamahaError('fileEmpty');
    await rename(part, pathOf(item));
    return await add(item);
  } catch (e) {
    await Promise.resolve(writer.end()).catch(() => {});
    await rm(part, { force: true });
    throw e;
  } finally {
    reserved -= item.size;
  }
}

export async function removeMedia(id: string) {
  const all = await listMedia();
  const item = all.find((i) => i.id === id);
  if (!item) throw new YamahaError('mediaDeleted');
  all.splice(all.indexOf(item), 1);
  await save();
  if (item.type === 'file') await rm(pathOf(item), { force: true });
}

// ---------- Links ----------

// Der Server ruft fremde Adressen ab. Dienste auf diesem Rechner selbst bleiben dabei tabu,
// Geräte im Heimnetz (z. B. ein NAS) sind erlaubt.
const blocked = new BlockList();
blocked.addSubnet('0.0.0.0', 8);
blocked.addSubnet('127.0.0.0', 8);
blocked.addSubnet('169.254.0.0', 16);
blocked.addSubnet('224.0.0.0', 3);
blocked.addAddress('::', 'ipv6');
blocked.addAddress('::1', 'ipv6');
blocked.addSubnet('fe80::', 10, 'ipv6');
blocked.addSubnet('ff00::', 8, 'ipv6');

export function isBlocked(address: string): boolean {
  const mapped = address.toLowerCase().match(/^::ffff:(.+)$/)?.[1];
  if (mapped && isIP(mapped) === 4) return blocked.check(mapped);
  if (mapped) return true;
  return blocked.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');
}

async function checkAddress(url: URL) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new YamahaError('linkScheme');
  if (process.env.ALLOW_LOCAL_LINKS === '1') return; // nur für Tests
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const found = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!found.length) throw new YamahaError('linkUnknownHost', host);
  if (found.some((a) => isBlocked(a.address))) throw new YamahaError('linkLocal');
}

/** Folgt Weiterleitungen selbst, damit jede Station geprüft wird. */
async function open(link: string, headers: Record<string, string>, signal: AbortSignal): Promise<{ res: Response; url: URL }> {
  if (!URL.canParse(link)) throw new YamahaError('linkInvalid');
  let url = new URL(link);
  for (let hop = 0; hop < 6; hop++) {
    await checkAddress(url);
    const res = await fetch(url, { headers: { 'user-agent': 'yamaha-remote', ...headers }, redirect: 'manual', signal }).catch(() => {
      throw new YamahaError('linkNoAnswer', url.hostname);
    });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!next) return { res, url };
    await res.body?.cancel();
    url = new URL(next, url);
  }
  throw new YamahaError('linkRedirects');
}

function audioType(res: Response, url: URL): string | null {
  const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  const known = ALIASES[type] ?? type;
  if (Object.values(FORMATS).includes(known)) return known;
  // Manche Server kennen den Typ nicht, dann entscheidet die Endung.
  return ['', 'application/octet-stream', 'binary/octet-stream'].includes(type) ? (FORMATS[extensionOf(url.pathname)] ?? null) : null;
}

const isPlaylist = (res: Response, url: URL) =>
  /mpegurl|scpls/i.test(res.headers.get('content-type') ?? '') || /\.(m3u8?|pls)$/i.test(url.pathname);

async function readStart(res: Response, limit = 64 * 1024): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    chunks.push(chunk);
    if ((size += chunk.byteLength) >= limit) break;
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Dienste, bei denen hinter dem Link nur eine Webseite mit Player steckt. */
const PLAYER_SITES: Record<string, string> = {
  'youtube.com': 'YouTube', 'youtu.be': 'YouTube', 'youtube-nocookie.com': 'YouTube', 'spotify.com': 'Spotify', 'spotify.link': 'Spotify',
};

function rejectPlayerSites(link: string) {
  if (!URL.canParse(link)) return;
  const { hostname } = new URL(link);
  const site = Object.entries(PLAYER_SITES).find(([domain]) => hostname === domain || hostname.endsWith(`.${domain}`))?.[1];
  if (site) throw new YamahaError('linkPlayer', site, site === 'Spotify' ? 'Spotify Connect, ' : '');
}

export async function addLink(link: string, title = ''): Promise<MediaItem> {
  rejectPlayerSites(link.trim());
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 10_000);
  try {
    let { res, url } = await open(link.trim(), {}, abort.signal);
    if (res.ok && isPlaylist(res, url)) {
      const text = await readStart(res);
      if (text.includes('#EXT-X-')) throw new YamahaError('linkHls');
      const entry = text.match(/^\s*(?:File\d+=)?(https?:\/\/\S+)/im)?.[1];
      if (!entry) throw new YamahaError('playlistEmpty');
      ({ res, url } = await open(entry, {}, abort.signal));
    }
    if (!res.ok) throw new YamahaError('linkStatus', url.hostname, res.status);
    const mime = audioType(res, url);
    if (!mime) throw new YamahaError('linkNoAudio');
    const last = decodeURIComponent(url.pathname.split('/').pop() ?? '').replace(/\.[a-z0-9]{2,4}$/i, '');
    return await add({
      id: newId(), type: 'link', mime, size: 0, url: url.href,
      title: cleanTitle(title) || cleanTitle(res.headers.get('icy-name') ?? '') || cleanTitle(last) || url.hostname,
    });
  } finally {
    clearTimeout(timer);
    abort.abort(); // Radiostreams enden nie von selbst
  }
}

// ---------- Ausliefern an den Receiver ----------

export async function serveMedia(req: Request, id: string): Promise<Response> {
  const item = (await listMedia()).find((i) => i.id === id);
  if (!item) return new Response(null, { status: 404 });
  const headers: Record<string, string> = {
    'content-type': item.mime,
    'x-content-type-options': 'nosniff',
    'accept-ranges': 'bytes',
    'transferMode.dlna.org': 'Streaming',
  };
  if (item.type === 'file') return new Response(Bun.file(pathOf(item)), { headers }); // Teilabrufe erledigt Bun
  const range = req.headers.get('range');
  let upstream: Awaited<ReturnType<typeof open>>;
  try {
    upstream = await open(item.url!, range ? { range } : {}, req.signal);
  } catch {
    return new Response(null, { status: 502 });
  }
  const { res, url } = upstream;
  if (!res.ok || !audioType(res, url)) {
    await res.body?.cancel();
    return new Response(null, { status: 502 });
  }
  if (res.status !== 206) headers['accept-ranges'] = res.headers.get('accept-ranges') ?? 'none';
  for (const name of ['content-length', 'content-range']) {
    const value = res.headers.get(name);
    if (value) headers[name] = value;
  }
  if (req.method === 'HEAD') {
    await res.body?.cancel();
    return new Response(null, { status: res.status, headers });
  }
  return new Response(res.body, { status: res.status, headers });
}
