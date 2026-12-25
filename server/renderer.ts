// Spielt eigene Musik per DLNA (UPnP AVTransport): Der Receiver bekommt eine Adresse und holt den Ton selbst ab.
import { createSocket } from 'node:dgram';
import { currentDevice, rendererUrl, withDevice, YamahaError, type Device } from './devices.ts';
import { listMedia, type MediaItem } from './media.ts';

const SERVICE = 'urn:schemas-upnp-org:service:AVTransport:1';
const WATCH_MS = Number(process.env.WATCH_MS) || 3000;

/** Was wir gerade abspielen lassen. Der Receiver selbst kennt nur den laufenden und den nächsten Titel. */
type Session = { ids: string[]; index: number; base: string; timer?: Timer; misses: number };
const sessions = new Map<string, Session>();

let port = 4320;
export const setMediaPort = (p: number) => { port = p; };

const escape = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
const unescape = (s: string) =>
  s.replace(/&(?:#(\d+)|(lt|gt|quot|apos|amp));/g, (_, n, name) =>
    n ? String.fromCharCode(Number(n)) : { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[name as 'lt']);

async function controlUrl(device: Device): Promise<string> {
  const known = device.memo.renderer as { host: string; url: string } | undefined;
  if (known?.host === device.host) return known.url;
  const description = rendererUrl(device.host);
  const xml = await fetch(description, { signal: AbortSignal.timeout(5000) }).then((r) => (r.ok ? r.text() : ''), () => '');
  const service = xml.match(/<service>(?:(?!<\/service>)[\s\S])*?AVTransport:1[\s\S]*?<\/service>/)?.[0];
  const path = service?.match(/<controlURL>\s*([^<\s]+)/)?.[1];
  if (!path) throw new YamahaError('Dieses Gerät nimmt keine eigene Musik an (kein DLNA).');
  const url = new URL(path, description);
  url.host = new URL(description).host; // nie an ein anderes Gerät schicken
  device.memo.renderer = { host: device.host, url: url.href };
  return url.href;
}

async function action(name: string, args: Record<string, string> = {}): Promise<string> {
  const url = await controlUrl(currentDevice());
  const body = Object.entries({ InstanceID: '0', ...args }).map(([k, v]) => `<${k}>${escape(v)}</${k}>`).join('');
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'text/xml; charset="utf-8"', soapaction: `"${SERVICE}#${name}"` },
    body:
      '<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" ' +
      `s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${name} xmlns:u="${SERVICE}">${body}</u:${name}></s:Body></s:Envelope>`,
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  const text = (await res?.text().catch(() => '')) ?? '';
  if (!res?.ok) {
    const code = text.match(/<errorCode>(\d+)/)?.[1];
    throw new YamahaError(code === '714' ? 'Dieses Format nimmt der Receiver nicht an.' : `Der Receiver spielt das nicht ab${code ? ` (DLNA-Fehler ${code})` : ''}.`);
  }
  return text;
}
const field = (xml: string, name: string) => unescape(xml.match(new RegExp(`<${name}>([^<]*)`))?.[1] ?? '');

/** Unsere Adresse aus Sicht des Receivers: die Netzwerkkarte, über die wir ihn erreichen. */
async function baseUrl(device: Device): Promise<string> {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  const { hostname } = new URL(`http://${device.host}`);
  const address = await new Promise<string>((resolve, reject) => {
    const socket = createSocket('udp4');
    socket.once('error', reject);
    socket.connect(1900, hostname, () => { const { address } = socket.address(); socket.close(); resolve(address); });
  });
  return `http://${address}:${port}`;
}

const uri = (s: Session, id: string) => `${s.base}/media/${id}`;

function metadata(s: Session, item: MediaItem): string {
  const kind = item.type === 'link' ? 'audioItem' : 'audioItem.musicTrack';
  return (
    '<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
    'xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">' +
    `<item id="${item.id}" parentID="0" restricted="1"><dc:title>${escape(item.title)}</dc:title>` +
    `<upnp:class>object.item.${kind}</upnp:class>` +
    `<res protocolInfo="http-get:*:${item.mime}:*"${item.size ? ` size="${item.size}"` : ''}>${uri(s, item.id)}</res></item></DIDL-Lite>`
  );
}

function end(id: string) {
  clearTimeout(sessions.get(id)?.timer);
  sessions.delete(id);
}

/** Meldet dem Receiver den Titel danach, damit er selbst weiterspielt. Gelöschte werden übersprungen. */
async function announceNext(s: Session) {
  const all = await listMedia();
  s.ids = s.ids.filter((id, i) => i <= s.index || all.some((m) => m.id === id));
  const next = all.find((m) => m.id === s.ids[s.index + 1]);
  await action('SetNextAVTransportURI', { NextURI: next ? uri(s, next.id) : '', NextURIMetaData: next ? metadata(s, next) : '' }).catch(() => {});
}

function watch(device: Device, s: Session) {
  s.timer = setTimeout(async () => {
    try {
      await withDevice(device, async () => {
        const current = field(await action('GetMediaInfo'), 'CurrentURI');
        const state = field(await action('GetTransportInfo'), 'CurrentTransportState');
        if (sessions.get(device.id) !== s) return;
        const position = s.ids.findIndex((id) => uri(s, id) === current);
        // Zweimal hintereinander gestoppt oder etwas Fremdes: Dann hat jemand anderes übernommen.
        s.misses = position < 0 || state === 'STOPPED' || state === 'NO_MEDIA_PRESENT' ? s.misses + 1 : 0;
        if (position >= 0 && position !== s.index) {
          s.index = position;
          await announceNext(s);
        }
      });
    } catch {
      s.misses++;
    }
    if (sessions.get(device.id) !== s) return;
    if (s.misses >= 2) end(device.id);
    else watch(device, s);
  }, WATCH_MS);
}

/** Spielt einen Eintrag und danach die folgenden der Liste. */
export async function playMedia(id: string, ids?: string[]) {
  const device = currentDevice();
  const all = await listMedia();
  const item = all.find((m) => m.id === id);
  if (!item) throw new YamahaError('Diesen Titel gibt es nicht mehr.');
  const list = ids ?? all.map((m) => m.id);
  const s: Session = { ids: list, index: list.indexOf(id), base: await baseUrl(device), misses: 0 };
  end(device.id);
  await action('SetAVTransportURI', { CurrentURI: uri(s, id), CurrentURIMetaData: metadata(s, item) });
  await action('Play', { Speed: '1' });
  sessions.set(device.id, s);
  await announceNext(s);
  watch(device, s);
}

/** Der laufende eigene Titel, falls es einen gibt. */
export function playingMedia(): { id: string; more: boolean } | null {
  const s = sessions.get(currentDevice().id);
  return s ? { id: s.ids[s.index]!, more: s.ids.length > 1 } : null;
}

export async function skipMedia(step: 1 | -1) {
  const s = sessions.get(currentDevice().id);
  if (!s) return;
  const all = await listMedia();
  const ids = s.ids.filter((id) => all.some((m) => m.id === id));
  if (!ids.length) throw new YamahaError('Die Liste ist leer.');
  const at = ids.indexOf(s.ids[s.index]!);
  await playMedia(ids[(at + step + ids.length) % ids.length]!, ids);
}
