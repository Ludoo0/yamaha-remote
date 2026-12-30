// Findet MusicCast-Receiver im Heimnetz per SSDP. Erkannt werden sie an ihrer Geräte-ID,
// deshalb darf sich ihre IP-Adresse jederzeit ändern.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import { message, type Args, type Key, type Lang } from './messages.ts';

/** `message` ist immer Englisch (für MCP und Konsole), `in` liefert die Sprache der Anfrage. */
export class YamahaError<K extends Key = Key> extends Error {
  readonly in: (lang: Lang) => string;
  constructor(key: K, ...args: Args<K>) {
    super(message('en', key, ...args));
    this.in = (lang) => message(lang, key, ...args);
  }
}

export type DeviceInfo = { id: string; model: string; room: string };
/** `memo` und `lock` gehören yamaha.ts: Zwischenspeicher und Listensperre je Gerät. */
export type Device = DeviceInfo & { host: string; memo: Record<string, any>; lock: Promise<unknown> };

const SSDP = { address: '239.255.255.250', port: 1900 };
const RETRY_MS = 15_000;

/** Beschreibungsadresse des DLNA-Abspielers, wie sie der Receiver bei der Suche nennt. */
const descriptions = new Map<string, string>();
export const rendererUrl = (host: string) =>
  descriptions.get(host) ?? `http://${host.includes(':') ? host : `${host}:49154`}/MediaRenderer/desc.xml`;

/** Fragt auf allen echten Netzwerkkarten nach Medienabspielern und sammelt deren IP-Adressen. */
async function searchNetwork(waitMs = 2500): Promise<string[]> {
  const found = new Set<string>();
  const query = Buffer.from(
    `M-SEARCH * HTTP/1.1\r\nHOST: ${SSDP.address}:${SSDP.port}\r\nMAN: "ssdp:discover"\r\nMX: 1\r\n` +
      'ST: urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n',
  );
  const cards = Object.entries(networkInterfaces())
    .filter(([name]) => !/^(docker|br-|veth)/.test(name))
    .flatMap(([, list]) => list ?? [])
    .filter((a) => a.family === 'IPv4' && !a.internal);
  await Promise.all(cards.map((card) => new Promise<void>((resolve) => {
    const socket = createSocket('udp4');
    const send = () => socket.send(query, SSDP.port, SSDP.address, () => {});
    const end = () => { try { socket.close(); } catch {} resolve(); };
    socket.on('error', end);
    socket.on('message', (message, from) => {
      found.add(from.address);
      const location = message.toString().match(/^location:\s*(\S+)/im)?.[1];
      if (location && URL.canParse(location) && new URL(location).hostname === from.address) descriptions.set(from.address, location);
    });
    // Zweimal fragen, weil UDP-Pakete im WLAN gern verloren gehen.
    socket.bind(0, card.address, () => { send(); setTimeout(send, 500).unref(); });
    setTimeout(end, waitMs);
  })));
  return [...found];
}

/** Prüft, ob unter der Adresse wirklich ein MusicCast-Gerät antwortet. */
async function identify(host: string): Promise<(DeviceInfo & { host: string }) | null> {
  const get = async (path: string): Promise<any> => {
    const res = await fetch(`http://${host}/YamahaExtendedControl/v1/${path}`, { signal: AbortSignal.timeout(4000), redirect: 'error' });
    const data: any = await res.json();
    if (data.response_code !== 0) throw new Error();
    return data;
  };
  try {
    const { device_id, model_name } = await get('system/getDeviceInfo');
    if (typeof device_id !== 'string' || !device_id) return null;
    const names = await get('system/getNameText').catch(() => null);
    const room = names?.zone_list?.find((z: any) => z.id === 'main')?.text;
    return { id: device_id, model: String(model_name), room: room || String(model_name), host };
  } catch {
    return null;
  }
}

export function createRegistry(search: () => Promise<string[]>) {
  const devices = new Map<string, Device>();
  let running: Promise<void> | null = null;
  let last = -Infinity;

  /** Sucht neu, höchstens alle 15 Sekunden. Verschwundene Geräte bleiben bekannt, falls sie nur kurz weg sind. */
  function refresh(force = false): Promise<void> {
    if (running) return running;
    if (!force && Date.now() - last < RETRY_MS) return Promise.resolve();
    running = (async () => {
      const results = await Promise.all((await search()).map(identify));
      for (const r of results) {
        if (!r) continue;
        const known = devices.get(r.id);
        if (known) Object.assign(known, r);
        else {
          devices.set(r.id, { ...r, memo: {}, lock: Promise.resolve() });
          console.log(`Receiver found: ${r.room} (${r.model}) at ${r.host}`);
        }
      }
    })().finally(() => { running = null; last = Date.now(); });
    return running;
  }

  async function list(): Promise<Device[]> {
    if (!devices.size) await refresh();
    return [...devices.values()].sort((a, b) => a.room.localeCompare(b.room, 'de') || a.id.localeCompare(b.id));
  }

  /** Ohne ID gilt der erste Receiver; mit `strict` muss bei mehreren einer genannt werden. */
  async function resolve(id?: string | null, strict = false): Promise<Device> {
    let all = await list();
    if (id && !devices.has(id)) { await refresh(); all = await list(); }
    if (!all.length) throw new YamahaError('noReceiver');
    if (id) {
      const device = devices.get(id);
      if (!device) throw new YamahaError('receiverGone');
      return device;
    }
    if (strict && all.length > 1) {
      throw new YamahaError('severalReceivers', all.map((d) => `${d.id} (${d.room}, ${d.model})`).join('; '));
    }
    return all[0]!;
  }

  return { refresh, list, resolve };
}

const fixed = (process.env.YAMAHA_HOST ?? '').split(',').map((h) => h.trim()).filter(Boolean);
export const registry = createRegistry(fixed.length ? async () => fixed : searchNetwork);

const active = new AsyncLocalStorage<Device>();

/** Alle Yamaha-Aufrufe innerhalb von `fn` gehen an dieses Gerät. */
export const withDevice = <T>(device: Device, fn: () => T): T => active.run(device, fn);
export function currentDevice(): Device {
  const device = active.getStore();
  if (!device) throw new Error('Called without a selected receiver');
  return device;
}
