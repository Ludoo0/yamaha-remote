// Client für die Yamaha Extended Control API (MusicCast), getestet mit dem R-N803D.

import * as renderer from './renderer.ts';
import { currentDevice, registry, YamahaError } from './devices.ts';

const CODES: Record<number, string> = {
  1: 'Der Receiver startet gerade noch.',
  2: 'Der Receiver meldet einen internen Fehler.',
  3: 'Der Receiver kennt diese Funktion nicht.',
  4: 'Der Receiver lehnt diesen Wert ab.',
  5: 'Das geht im aktuellen Zustand nicht (falsche Quelle oder Gerät im Standby).',
  6: 'Zeitüberschreitung im Receiver.',
};

const PAGE = 8; // mehr Listeneinträge liefert der Receiver pro Anfrage nicht
const STALE = 'Die Liste hat sich inzwischen geändert. Bitte neu laden.';

type Raw = Record<string, any>;
type Params = Record<string, string | number | boolean>;

async function call(path: string, params: Params = {}): Promise<Raw> {
  const { host, room } = currentDevice();
  const search = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
  const url = `http://${host}/YamahaExtendedControl/v1/${path}${search && `?${search}`}`; // ein leeres „?“ lehnt der Receiver ab
  let data: Raw;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(String(res.status));
    data = (await res.json()) as Raw;
  } catch {
    void registry.refresh().catch(() => {}); // vielleicht hat er nur eine neue IP-Adresse bekommen
    throw new YamahaError(`Der Receiver „${room}“ antwortet nicht. Ist er am Strom und im Netz?`);
  }
  if (data.response_code !== 0) {
    throw new YamahaError(CODES[data.response_code] ?? `Der Receiver meldet Fehler ${data.response_code}.`);
  }
  return data;
}

// ---------- Status ----------

export type Source = { id: string; name: string; kind: 'netusb' | 'tuner' | 'none' };
export type Playback = 'play' | 'pause' | 'stop';
export type State = {
  model: string;
  room: string;
  power: boolean;
  volume: number;
  maxVolume: number;
  mute: boolean;
  sleep: number;
  source: Source;
  sources: Source[];
  speakers: { a: boolean; b: boolean };
  /** Was dieses Modell überhaupt kann; der Rest wird ausgeblendet. */
  has: { speakers: boolean; dab: boolean };
  signal: string;
  playback: Playback;
  title: string;
  artist: string;
  album: string;
  elapsed: number;
  duration: number;
  art: string | null;
  repeat: string;
  shuffle: string;
  can: { play: boolean; pause: boolean; skip: boolean; repeat: boolean; shuffle: boolean; browse: boolean };
  tuner: { band: string; freqKhz: number } | null;
  /** ID des laufenden Titels aus der eigenen Musik */
  media: string | null;
};

const BROWSABLE = new Set(['usb', 'server', 'net_radio']);
const STREAMING = ['napster', 'juke', 'qobuz', 'tidal', 'deezer'];

type Info = Pick<State, 'model' | 'room' | 'sources' | 'has'> & { commonPresets: boolean };

async function getInfo(): Promise<Info> {
  const { memo } = currentDevice();
  const info = memo.info as { value: Info; at: number } | undefined;
  if (info && Date.now() - info.at < 5 * 60_000) return info.value;
  const [device, features, names] = await Promise.all([
    call('system/getDeviceInfo'),
    call('system/getFeatures'),
    call('system/getNameText'),
  ]);
  // Streamingdienste ohne hinterlegtes Konto blenden wir aus, sie führen nur in Fehlermeldungen.
  const accounts = await call('netusb/getAccountStatus').catch((): Raw => ({ service_list: [] }));
  const loggedIn = new Set(
    accounts.service_list.filter((s: Raw) => s.login_status === 'logged_in').map((s: Raw) => s.id),
  );
  const label = new Map<string, string>(names.input_list.map((i: Raw) => [i.id, i.text]));
  const value: Info = {
    model: device.model_name,
    room: names.zone_list?.find((z: Raw) => z.id === 'main')?.text ?? '',
    has: {
      speakers: !!features.system.func_list?.includes('speaker_a'),
      dab: !!features.tuner?.func_list?.includes('dab'),
    },
    commonPresets: features.tuner?.preset?.type === 'common',
    sources: features.system.input_list
      .filter((i: Raw) => i.id !== 'mc_link' && (!STREAMING.includes(i.id) || loggedIn.has(i.id)))
      .map((i: Raw) => ({ id: i.id, name: label.get(i.id) ?? i.id, kind: i.play_info_type })),
  };
  memo.info = { value, at: Date.now() };
  return value;
}

export async function getState(): Promise<State> {
  const { commonPresets, ...base } = await getInfo();
  const [status, speakers, signal] = await Promise.all([
    call('main/getStatus'),
    call('system/getFuncStatus').catch((): Raw => ({})),
    call('main/getSignalInfo').catch((): Raw => ({})),
  ]);
  const source: Source = base.sources.find((s) => s.id === status.input) ?? {
    id: status.input,
    name: status.input,
    kind: 'netusb',
  };
  const state: State = {
    ...base,
    power: status.power === 'on',
    volume: status.volume,
    maxVolume: status.max_volume,
    mute: status.mute,
    sleep: status.sleep ?? 0,
    source,
    speakers: { a: !!speakers.speaker_a, b: !!speakers.speaker_b },
    signal: [signal.audio?.format, signal.audio?.fs].filter((x) => x && !/^-+$/.test(x)).join(' '),
    playback: 'stop',
    title: '',
    artist: '',
    album: '',
    elapsed: 0,
    duration: 0,
    art: null,
    repeat: 'off',
    shuffle: 'off',
    can: { play: false, pause: false, skip: false, repeat: false, shuffle: false, browse: BROWSABLE.has(source.id) },
    tuner: null,
    media: null,
  };
  const device = currentDevice();
  device.memo.art = null;

  if (source.kind === 'netusb') {
    const p = await call('netusb/getPlayInfo');
    const media = source.id === 'server' ? renderer.playingMedia() : null;
    state.media = media?.id ?? null;
    // Nach einem Quellenwechsel meldet der Receiver kurz noch die alte Quelle.
    if (p.input === source.id) {
      const bit = (n: number) => ((p.attribute >> n) & 1) === 1;
      state.playback = p.playback === 'play' ? 'play' : p.playback === 'pause' ? 'pause' : 'stop';
      Object.assign(state, {
        title: p.track,
        artist: p.artist,
        album: p.album,
        elapsed: Math.max(0, p.play_time),
        duration: Math.max(0, p.total_time),
        repeat: p.repeat,
        shuffle: p.shuffle,
      });
      state.can = { ...state.can, play: bit(0), pause: bit(2), skip: bit(3) || bit(4), repeat: bit(7), shuffle: bit(8) };
      state.can.skip ||= !!media?.more;
      if (p.albumart_url) {
        const artUrl = new URL(p.albumart_url, `http://${device.host}`).href;
        device.memo.art = artUrl;
        state.art = `/api/art?device=${device.id}&v=${Bun.hash(artUrl).toString(36)}`;
      }
    }
  } else if (source.kind === 'tuner') {
    const t = await call('tuner/getPlayInfo');
    const freqKhz = t[t.band]?.freq ?? 0;
    state.tuner = { band: t.band, freqKhz };
    state.can.skip = true;
    if (t.band === 'dab') {
      state.title = t.dab.service_label || 'DAB';
      state.artist = t.dab.dls ?? '';
      state.album = t.dab.ensemble_label ?? '';
    } else {
      state.title = t.rds?.program_service?.trim() || `${(freqKhz / 1000).toFixed(2)} MHz`;
      state.artist = [t.rds?.radio_text_a, t.rds?.radio_text_b].filter(Boolean).join(' ').trim();
      state.album = t.fm?.tuned ? '' : 'Kein Sender auf dieser Frequenz';
    }
  }
  return state;
}

/** Lädt das aktuelle Cover. Die Adresse kommt immer vom Receiver, nie vom Browser. */
export async function getArt(): Promise<Response | null> {
  const { memo } = currentDevice();
  if (!memo.art) await getState();
  const artUrl = memo.art as string | null;
  if (!artUrl) return null;
  const res = await fetch(artUrl, { signal: AbortSignal.timeout(8000) }).catch(() => null);
  const type = res?.headers.get('content-type') ?? '';
  if (!res?.ok || !type.startsWith('image/') || type.includes('svg')) return null;
  return new Response(res.body, {
    headers: { 'content-type': type, 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' },
  });
}

// ---------- Steuerung ----------

export const setPower = (on: boolean) => call('main/setPower', { power: on ? 'on' : 'standby' });
export const setMute = (enable: boolean) => call('main/setMute', { enable });
export const setSleep = (sleep: number) => call('main/setSleep', { sleep });

export async function setVolume(volume: number) {
  const { max_volume } = await call('main/getStatus');
  if (volume < 0 || volume > max_volume) throw new YamahaError(`Lautstärke muss zwischen 0 und ${max_volume} liegen.`);
  return call('main/setVolume', { volume });
}

export async function setSource(id: string) {
  const { sources } = await getInfo();
  if (!sources.some((s) => s.id === id)) {
    throw new YamahaError(`Unbekannte Quelle „${id}“. Verfügbar: ${sources.map((s) => s.id).join(', ')}`);
  }
  await wake();
  return call('main/setInput', { input: id });
}

async function wake() {
  if ((await call('main/getStatus')).power === 'on') return;
  await setPower(true);
  await Bun.sleep(1500);
}

export async function playMedia(id: string) {
  await wake();
  return renderer.playMedia(id);
}

export async function setSpeakers(speakers: { a?: boolean; b?: boolean }) {
  if (speakers.a !== undefined) await call('system/setSpeakerA', { enable: speakers.a });
  if (speakers.b !== undefined) await call('system/setSpeakerB', { enable: speakers.b });
}

export type Transport = 'play' | 'pause' | 'stop' | 'next' | 'previous';

export async function transport(action: Transport) {
  const { source, tuner, repeat, shuffle, media } = await getState();
  if (media && (action === 'next' || action === 'previous')) return renderer.skipMedia(action === 'next' ? 1 : -1);
  if (source.kind === 'netusb') {
    // Beim letzten Titel bestätigt der Receiver „Weiter“, tut aber nichts. Dann von vorn beginnen.
    if (action === 'next' && repeat === 'off' && shuffle === 'off') {
      const q = await call('netusb/getPlayQueue', { index: 0 }).catch((): Raw => ({}));
      if (q.track_info?.[0]?.input === source.id && q.playing_index === q.max_line - 1) {
        return call('netusb/managePlayQueue', { type: 'play', index: 0, zone: 'main' });
      }
    }
    return call('netusb/setPlayback', { playback: action });
  }
  if (tuner && (action === 'next' || action === 'previous')) return seek(action === 'next' ? 'up' : 'down');
  throw new YamahaError(`Die Quelle ${source.name} lässt sich nicht fernsteuern.`);
}

export const setRepeat = (mode: 'off' | 'one' | 'all') => call('netusb/setRepeat', { mode });
export const setShuffle = (on: boolean) => call('netusb/setShuffle', { mode: on ? 'on' : 'off' });

export async function seek(direction: 'up' | 'down') {
  const { band } = await call('tuner/getPlayInfo');
  return band === 'dab'
    ? call('tuner/setDabService', { dir: direction === 'up' ? 'next' : 'previous' })
    : call('tuner/setFreq', { band, tuning: `auto_${direction}` });
}
export const setBand = (band: 'fm' | 'dab') => call('tuner/setBand', { band });
export const setFrequency = (khz: number) => call('tuner/setFreq', { band: 'fm', tuning: 'direct', num: khz });

// ---------- Favoriten ----------

export type Preset = { number: number; source: string; title: string };

export async function getPresets(): Promise<Preset[]> {
  const { preset_info } = await call('netusb/getPresetInfo');
  return preset_info
    .map((p: Raw, i: number) => ({ number: i + 1, source: p.input, title: p.text }))
    .filter((p: Preset) => p.source !== 'unknown');
}
export const playPreset = (number: number) => call('netusb/recallPreset', { zone: 'main', num: number });

/** Speichert die laufende Wiedergabe auf dem ersten freien Platz, überschreibt also nie etwas. */
export async function savePreset() {
  const { preset_info } = await call('netusb/getPresetInfo');
  const free = preset_info.findIndex((p: Raw) => p.input === 'unknown');
  if (free < 0) throw new YamahaError('Alle Favoritenplätze sind belegt.');
  return call('netusb/storePreset', { num: free + 1 });
}

/** Löscht nur, wenn auf dem Platz noch der erwartete Eintrag liegt. */
export async function clearPreset(number: number, title: string) {
  if (!(await getPresets()).some((p) => p.number === number && p.title === title)) throw new YamahaError(STALE);
  return call('netusb/clearPreset', { num: number });
}

// ---------- Senderspeicher (UKW und DAB haben je eigene Plätze) ----------

export type Band = 'fm' | 'dab';

/** Manche Modelle haben eine gemeinsame Senderliste für alle Bänder, der R-N803D je Band eine eigene. */
const presetBand = async (band: Band) => ((await getInfo()).commonPresets ? 'common' : band);
const stationRows = async (band: Band) =>
  (await call('tuner/getPresetInfo', { band: await presetBand(band) })).preset_info as Raw[];

export async function getStations(band: Band): Promise<Preset[]> {
  return (await stationRows(band))
    .map((p, i) => ({
      number: i + 1,
      source: p.band as string,
      title: p.text?.trim() || (band === 'fm' ? `${(p.number / 1000).toFixed(2)} MHz` : `Sender ${i + 1}`),
    }))
    .filter((p) => p.source === band);
}

export async function playStation(band: Band, number: number) {
  if (!(await getStations(band)).some((p) => p.number === number)) throw new YamahaError(`Senderplatz ${number} ist leer.`);
  return call('tuner/recallPreset', { zone: 'main', band: await presetBand(band), num: number });
}

/** Speichert den laufenden Sender auf dem ersten freien Platz seines Bandes. */
export async function saveStation() {
  if ((await call('main/getStatus')).input !== 'tuner') throw new YamahaError('Dafür muss das Radio laufen.');
  const { band } = await call('tuner/getPlayInfo');
  const free = (await stationRows(band)).findIndex((p) => p.band === 'unknown');
  if (free < 0) throw new YamahaError('Alle Senderplätze sind belegt.');
  return call('tuner/storePreset', { num: free + 1 });
}

export async function clearStation(band: Band, number: number, title: string) {
  if (!(await getStations(band)).some((p) => p.number === number && p.title === title)) throw new YamahaError(STALE);
  return call('tuner/clearPreset', { band: await presetBand(band), num: number });
}

// ---------- Zuletzt gespielt und Warteschlange ----------

export async function getRecent(): Promise<Preset[]> {
  const [{ recent_info }, { sources }] = await Promise.all([call('netusb/getRecentInfo'), getInfo()]);
  return recent_info
    .map((r: Raw, i: number) => ({ number: i + 1, source: sources.find((s) => s.id === r.input)?.name ?? r.input, title: r.text }))
    .filter((r: Preset) => r.title);
}

export async function playRecent(number: number, title: string) {
  if (!(await getRecent()).some((r) => r.number === number && r.title === title)) throw new YamahaError(STALE);
  return call('netusb/recallRecentItem', { zone: 'main', num: number });
}

/** Der Receiver nimmt hier auch ungültige Nummern an und springt dann irgendwohin, also vorher prüfen. */
export async function playQueueItem(index: number, text: string) {
  const start = Math.floor(index / PAGE) * PAGE;
  const page = await call('netusb/getPlayQueue', { index: start });
  if (page.track_info[index - start]?.text !== text) throw new YamahaError(STALE);
  return call('netusb/managePlayQueue', { type: 'play', index, zone: 'main' });
}

export async function getQueue() {
  const first = await call('netusb/getPlayQueue', { index: 0 });
  const items: string[] = first.track_info.map((t: Raw) => t.text);
  while (items.length < Math.min(first.max_line, 200)) {
    const page = await call('netusb/getPlayQueue', { index: items.length });
    if (!page.track_info.length) break;
    items.push(...page.track_info.map((t: Raw) => t.text));
  }
  return { playingIndex: first.playing_index as number, total: first.max_line as number, items };
}

// ---------- Ordner durchsuchen ----------

export type ListItem = { index: number; text: string; type: 'folder' | 'track' | 'other' };
export type Listing = { menu: string; layer: number; total: number; offset: number; items: ListItem[] };


/** Der Receiver hat nur einen einzigen Menü-Cursor, deshalb laufen Listenzugriffe nacheinander. */
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const device = currentDevice();
  const run = device.lock.then(fn, fn);
  device.lock = run.catch(() => {});
  return run;
}

async function currentListSource(): Promise<string> {
  const { input, power } = await call('main/getStatus');
  if (power !== 'on') throw new YamahaError('Der Receiver ist im Standby.');
  if (!BROWSABLE.has(input)) throw new YamahaError('Durchsuchen geht nur bei USB, Server und Net Radio.');
  return input;
}

const listPage = (input: string, index: number) =>
  call('netusb/getListInfo', { input, index, size: PAGE, lang: 'en' });

async function readList(input: string, offset: number, limit: number): Promise<Listing> {
  const start = Math.floor(offset / PAGE) * PAGE;
  const items: ListItem[] = [];
  let index = start;
  let page: Raw;
  do {
    page = await listPage(input, index);
    page.list_info.forEach((e: Raw, i: number) => {
      const type = e.attribute & 2 ? 'folder' : e.attribute & 4 ? 'track' : 'other';
      items.push({ index: index + i, text: e.text, type });
    });
    index += PAGE;
  } while (index < Math.min(page.max_line, offset + limit));
  return {
    menu: page.menu_name,
    layer: page.menu_layer,
    total: page.max_line,
    offset,
    items: items.filter((i) => i.index >= offset && i.index < offset + limit),
  };
}

export const browse = (offset = 0, limit = 40) =>
  locked(async () => readList(await currentListSource(), offset, limit));

/** Wartet, bis der Receiver das neue Menü geladen hat (Netzwerkquellen brauchen etwas). */
async function afterMove(input: string, before: Raw): Promise<Listing> {
  for (let i = 0; i < 20; i++) {
    await Bun.sleep(300);
    const now = await listPage(input, 0).catch(() => null);
    if (now && (now.menu_layer !== before.menu_layer || now.menu_name !== before.menu_name)) {
      return readList(input, 0, 40);
    }
  }
  throw new YamahaError('Der Ordner lädt zu lange. Bitte noch einmal versuchen.');
}

/** Öffnet einen Ordner oder spielt einen Titel. `text` schützt vor veralteten Listen. */
export const openItem = (index: number, text: string) =>
  locked(async (): Promise<Listing | null> => {
    const input = await currentListSource();
    const start = Math.floor(index / PAGE) * PAGE;
    const page = await listPage(input, start);
    const item = page.list_info[index - start];
    if (item?.text !== text) throw new YamahaError(STALE);
    const folder = (item.attribute & 2) !== 0;
    if (!folder && !(item.attribute & 4)) throw new YamahaError(`„${text}“ lässt sich nicht abspielen.`);
    await call('netusb/setListControl', { list_id: 'main', type: folder ? 'select' : 'play', index, zone: 'main' });
    return folder ? afterMove(input, page) : null;
  });

export const goBack = () =>
  locked(async () => {
    const input = await currentListSource();
    const page = await listPage(input, 0);
    if (page.menu_layer === 0) return readList(input, 0, 40);
    await call('netusb/setListControl', { list_id: 'main', type: 'return', zone: 'main' });
    return afterMove(input, page);
  });
