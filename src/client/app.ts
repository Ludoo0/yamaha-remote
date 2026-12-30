import { texts } from '../texts.ts';
import type { Command } from '../../server/commands.ts';
import type { DeviceInfo } from '../../server/devices.ts';
import type { MediaItem } from '../../server/media.ts';
import type { Lang } from '../../server/messages.ts';
import type { Listing, Preset, State } from '../../server/yamaha.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const text = (id: string, value: string) => { const el = $(id); if (el.textContent !== value) el.textContent = value; };
const press = (el: Element, on: boolean) => el.setAttribute('aria-pressed', String(on));
const icon = (el: Element, name: string) => el.querySelector('use')!.setAttribute('href', `#i-${name}`);

/** Die Sprache hat index.astro schon festgelegt, bevor die Seite sichtbar wurde. */
const lang = document.documentElement.lang as Lang;
const t = texts[lang];

let state: State | null = null;

// ---------- Verbindung ----------

let noticeTimer: ReturnType<typeof setTimeout> | undefined;
let offline = false;

function notice(message: string, sticky = false) {
  clearTimeout(noticeTimer);
  offline = sticky;
  text('notice', message);
  $('notice').hidden = !message;
  if (message && !sticky) noticeTimer = setTimeout(() => notice(''), 9000);
}

/** Gewählter Receiver. Leer heißt: der Server nimmt den ersten gefundenen. */
let device = localStorage.getItem('device') ?? '';
/** Der Server antwortet in der Sprache der Anfrage. */
const withContext = (url: string) =>
  `${url}${url.includes('?') ? '&' : '?'}${new URLSearchParams(device ? { lang, device } : { lang })}`;

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(withContext(url), init).catch(() => { throw new Error(t.serverUnreachable); });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? t.failed);
  return data as T;
}

async function send<T = null>(command: Command): Promise<T | undefined> {
  try {
    return await request<T>('/api/command', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(command) });
  } catch (e) {
    notice((e as Error).message);
  }
}

function connect() {
  const events = new EventSource(withContext('/api/events'));
  events.onmessage = (e) => {
    const data = JSON.parse(e.data) as { state?: State; error?: string };
    if (data.error) {
      document.body.dataset.state = 'offline';
      notice(data.error, true);
      if (!state) text('title', t.noConnection);
      return;
    }
    if (offline) notice('');
    render(data.state!);
  };
  events.onerror = () => {
    document.body.dataset.state = 'offline';
    notice(t.connectionLost, true);
  };
}

// ---------- Anzeige ----------

let elapsedAt = 0;

function render(s: State) {
  const before = state;
  state = s;
  elapsedAt = Date.now();
  document.body.dataset.state = s.power ? 'on' : 'standby';

  text('room', s.room || 'Yamaha');
  text('model', s.model);
  press($('power'), s.power);
  text('powerLabel', s.power ? t.turnOff : t.turnOn);
  text('source', s.source.name);
  text('signal', s.power && s.playback === 'play' ? s.signal : '');

  const idle = s.source.kind === 'none' ? s.source.name : t.nothingSelected;
  text('title', s.power ? s.title || idle : t.standby);
  text('artist', s.power ? s.artist || (s.source.kind === 'none' ? t.externalInput : '') : t.standbyHint);
  text('album', s.power ? (s.tuner?.noStation ? t.noStation : s.album) : '');
  document.title = s.power && s.title ? `${s.title} · ${s.room || 'Yamaha'}` : 'Yamaha Remote';

  const art = $<HTMLImageElement>('art');
  if (!s.power || !s.art) { art.hidden = true; art.removeAttribute('src'); }
  else if (art.getAttribute('src') !== s.art) { art.hidden = true; art.src = s.art; }

  const playing = s.playback === 'play';
  icon($('play'), playing ? (s.can.pause ? 'pause' : 'stop') : 'play');
  $('play').setAttribute('aria-label', playing ? (s.can.pause ? t.pause : t.stop) : t.play);
  const enable = (id: string, on: boolean) => { $<HTMLButtonElement>(id).disabled = !s.power || !on; };
  enable('play', s.source.kind === 'netusb');
  enable('previous', s.can.skip);
  enable('next', s.can.skip);
  enable('shuffle', s.can.shuffle);
  enable('repeat', s.can.repeat);
  enable('save', s.source.kind === 'netusb' && !!s.title);
  press($('shuffle'), s.shuffle !== 'off');
  press($('repeat'), s.repeat !== 'off');
  $('one').hidden = s.repeat !== 'one';
  $('repeat').setAttribute('aria-label', { one: t.repeatOne, all: t.repeatAll }[s.repeat] ?? t.repeatOff);

  press($('mute'), s.mute);
  if (!volumeBusy()) showVolume(s.volume);

  renderSources(s);
  for (const b of $('sleep').children as HTMLCollectionOf<HTMLElement>) press(b, Number(b.dataset.min) === s.sleep);
  $('speakerBox').hidden = !s.has.speakers;
  $('bands').hidden = !s.has.dab;
  press($('speakers').children[0]!, s.speakers.a);
  press($('speakers').children[1]!, s.speakers.b);
  for (const b of $('bands').children as HTMLCollectionOf<HTMLElement>) press(b, b.dataset.band === s.tuner?.band);

  $('freq').hidden = s.tuner?.band !== 'fm';
  $('music').hidden = !s.power;
  if (s.power) {
    const moved = !before?.power || before.source.id !== s.source.id;
    setTabs(s, moved);
    if (moved && s.can.browse) void loadList(true);
    if (s.tuner && s.tuner.band !== before?.tuner?.band) void loadStations();
    if (tab === 'media' && before?.media !== s.media) void loadTab();
    if (!moved && before.title !== s.title && (tab === 'queue' || tab === 'recent')) void loadTab();
  }
  markPlaying();
  tick();
}

function tick() {
  if (!state) return;
  const running = state.playback === 'play' ? (Date.now() - elapsedAt) / 1000 : 0;
  const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
  const { duration } = state;
  const now = state.elapsed + running;
  $('time').hidden = !state.power || state.source.kind !== 'netusb' || !state.title;
  text('elapsed', clock(duration ? Math.min(now, duration) : now));
  text('duration', duration ? clock(duration) : '');
  $('progress').hidden = !duration;
  if (duration) $<HTMLProgressElement>('progress').value = Math.min(1, now / duration);
}
setInterval(tick, 500);

let sourceKey = '';
function renderSources(s: State) {
  const key = s.sources.map((x) => x.id + x.name).join();
  if (key !== sourceKey) {
    sourceKey = key;
    $('sources').replaceChildren(...s.sources.map((src) => {
      const b = document.createElement('button');
      b.className = 'source';
      b.dataset.id = src.id;
      b.textContent = src.name;
      return b;
    }));
  }
  for (const b of $('sources').children as HTMLCollectionOf<HTMLElement>) press(b, s.power && b.dataset.id === s.source.id);
}

// ---------- Lautstärke ----------

const SWEEP = 270;
let level = 0;
let dragging = false;
let touchedAt = 0;
let sending = false;
let wanted: number | null = null;

const max = () => state?.maxVolume ?? 161;
const volumeBusy = () => dragging || sending || Date.now() - touchedAt < 1200;

const ticks = Array.from({ length: 41 }, (_, i) => {
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  const major = i % 5 === 0;
  line.setAttribute('y1', major ? '-97' : '-95');
  line.setAttribute('y2', '-88');
  line.setAttribute('transform', `rotate(${-SWEEP / 2 + (SWEEP * i) / 40})`);
  if (major) line.classList.add('major');
  return line;
});
$('ticks').append(...ticks);

function showVolume(value: number) {
  level = value;
  const share = value / max();
  $('knob').style.setProperty('--angle', `${-SWEEP / 2 + SWEEP * share}deg`);
  $('knob').setAttribute('aria-valuenow', String(Math.round(value)));
  $('knob').setAttribute('aria-valuemax', String(max()));
  text('level', String(Math.round(value)));
  ticks.forEach((line, i) => line.classList.toggle('lit', i / 40 <= share + 0.001));
}

/** Zeigt den Wert sofort und schickt immer nur den neuesten, nie einen Stau alter Werte. */
async function changeVolume(value: number) {
  if (!state?.power) return;
  showVolume(Math.min(max(), Math.max(0, value)));
  touchedAt = Date.now();
  wanted = Math.round(level);
  if (sending) return;
  sending = true;
  while (wanted !== null) {
    const next: number = wanted;
    wanted = null;
    await send({ do: 'volume', level: next });
    await new Promise((r) => setTimeout(r, 80));
  }
  sending = false;
  touchedAt = Date.now();
}

const knob = $('knob');
let lastAngle = 0;
const angleOf = (e: PointerEvent) => {
  const r = knob.getBoundingClientRect();
  return (Math.atan2(e.clientY - r.top - r.height / 2, e.clientX - r.left - r.width / 2) * 180) / Math.PI;
};
knob.addEventListener('pointerdown', (e) => {
  if (!state?.power) return;
  knob.setPointerCapture(e.pointerId);
  dragging = true;
  lastAngle = angleOf(e);
});
// Nur die Drehbewegung zählt: Antippen lässt die Lautstärke nie springen.
knob.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const angle = angleOf(e);
  const delta = ((angle - lastAngle + 540) % 360) - 180;
  lastAngle = angle;
  void changeVolume(level + (delta / SWEEP) * max());
});
for (const type of ['pointerup', 'pointercancel'] as const) knob.addEventListener(type, () => { dragging = false; });
knob.addEventListener('keydown', (e) => {
  const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5 }[e.key];
  if (!step) return;
  e.preventDefault();
  void changeVolume(Math.round(level) + step);
});
$('up').onclick = () => changeVolume(Math.round(level) + 2);
$('down').onclick = () => changeVolume(Math.round(level) - 2);

// ---------- Musik durchsuchen ----------

let listing: Listing | null = null;
let listRun = 0;

function markPlaying() {
  const title = state?.title;
  for (const b of $('list').querySelectorAll<HTMLElement>('button[data-type=track]')) {
    b.toggleAttribute('aria-current', !!title && b.dataset.text!.endsWith(title));
  }
}

function showList(l: Listing, append = false) {
  listing = append && listing ? { ...l, offset: 0, items: [...listing.items, ...l.items] } : l;
  text('menu', l.layer === 0 ? (state?.source.name ?? l.menu) : l.menu);
  text('count', l.total ? t.items(l.total) : '');
  $('back').hidden = l.layer === 0;
  $('empty').hidden = l.total > 0;
  $('more').hidden = listing.items.length >= l.total;
  const rows = l.items.map((item) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.dataset.index = String(item.index);
    b.dataset.text = item.text;
    b.dataset.type = item.type;
    b.disabled = item.type === 'other';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', item.type === 'folder' ? '#i-folder' : '#i-track');
    svg.append(use);
    const label = document.createElement('span');
    label.textContent = item.text;
    b.append(svg, label);
    li.append(b);
    return li;
  });
  if (append) $('list').append(...rows);
  else $('list').replaceChildren(...rows);
  markPlaying();
}

async function busy(work: () => Promise<void>) {
  const run = ++listRun;
  $('library').setAttribute('aria-busy', 'true');
  try { await work(); } catch (e) { notice((e as Error).message); }
  if (run === listRun) $('library').removeAttribute('aria-busy');
}

const loadList = (fresh: boolean) => busy(async () => {
  const offset = fresh ? 0 : (listing?.items.length ?? 0);
  showList(await request<Listing>(`/api/list?offset=${offset}`), !fresh);
});

$('list').onclick = (e) => {
  const b = (e.target as Element).closest('button');
  if (!b || $('library').hasAttribute('aria-busy')) return;
  void busy(async () => {
    b.classList.add('loading');
    const l = await send<Listing | null>({ do: 'open', index: Number(b.dataset.index), text: b.dataset.text! });
    b.classList.remove('loading');
    if (l) showList(l);
    else if (l === undefined) showList(await request<Listing>('/api/list'));
  });
};
$('back').onclick = () => busy(async () => { const l = await send<Listing>({ do: 'back' }); if (l) showList(l); });
$('more').onclick = () => loadList(false);

// ---------- Reiter ----------

type Tab = 'library' | 'tuner' | 'queue' | 'media' | 'recent';
let tab: Tab | null = null;

function setTabs(s: State, reset: boolean) {
  const available: Tab[] = [];
  if (s.can.browse) available.push('library');
  if (s.tuner) available.push('tuner');
  if (s.source.kind === 'netusb') available.push('queue');
  available.push('media', 'recent');
  for (const b of $('tabs').children as HTMLCollectionOf<HTMLElement>) b.hidden = !available.includes(b.getAttribute('aria-controls') as Tab);
  // Wer gerade eigene Musik startet, soll dort bleiben, obwohl die Quelle wechselt.
  if ((reset && !(tab === 'media' && s.media)) || !tab || !available.includes(tab)) showTab(available[0]!);
}

function showTab(next: Tab) {
  tab = next;
  for (const b of $('tabs').children as HTMLCollectionOf<HTMLElement>) {
    const on = b.getAttribute('aria-controls') === next;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
    $(b.getAttribute('aria-controls')!).hidden = !on;
  }
  void loadTab();
}
$('tabs').onclick = (e) => { const b = target(e); if (b) showTab(b.getAttribute('aria-controls') as Tab); };
$('tabs').onkeydown = (e) => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!step) return;
  const open = ([...$('tabs').children] as HTMLElement[]).filter((b) => !b.hidden);
  const next = open[(open.findIndex((b) => b.tabIndex === 0) + step + open.length) % open.length]!;
  next.focus();
  next.click();
};

type Row = { title: string; note?: string; current?: boolean; play: () => unknown; remove?: () => Promise<unknown> };

function showRows(id: string, emptyId: string | null, rows: Row[]) {
  if (emptyId) $(emptyId).hidden = rows.length > 0;
  $(id).replaceChildren(...rows.map((row) => {
    const li = document.createElement('li');
    const play = document.createElement('button');
    const label = document.createElement('span');
    label.textContent = row.title;
    play.append(label);
    if (row.note) {
      const note = document.createElement('small');
      note.textContent = row.note;
      play.append(note);
    }
    play.toggleAttribute('aria-current', !!row.current);
    play.onclick = row.play;
    li.append(play);
    if (row.remove) li.append(removeButton(row.title, row.remove));
    return li;
  }));
}

/** Löschen braucht zwei Klicks: Der erste fragt nach, nach 4 Sekunden ist alles wie vorher. */
function removeButton(title: string, remove: () => Promise<unknown>) {
  const b = document.createElement('button');
  b.className = 'remove';
  let armed: ReturnType<typeof setTimeout> | undefined;
  const reset = () => {
    armed = undefined;
    b.innerHTML = '<svg><use href="#i-trash" /></svg>';
    b.setAttribute('aria-label', t.remove(title));
  };
  reset();
  b.onclick = async () => {
    if (!armed) {
      b.textContent = t.removeSure;
      b.setAttribute('aria-label', t.removeSureLabel(title));
      armed = setTimeout(reset, 4000);
      return;
    }
    clearTimeout(armed);
    b.disabled = true;
    await remove();
  };
  return b;
}

async function loadTab() {
  try {
    if (tab === 'queue') {
      const q = await request<{ playingIndex: number; items: string[] }>('/api/queue');
      showRows('queueList', 'noqueue', q.items.map((title, index) => ({
        title, current: index === q.playingIndex, play: () => send({ do: 'queue', index, text: title }),
      })));
    } else if (tab === 'media') {
      const items = await request<Pick<MediaItem, 'id' | 'title' | 'type'>[]>('/api/media');
      showRows('mediaList', 'nomedia', items.map(({ id, title, type }) => ({
        title, note: type === 'link' ? t.link : '', current: id === state?.media,
        play: () => send({ do: 'playMedia', id }),
        remove: async () => { await send({ do: 'removeMedia', id }); await loadTab(); },
      })));
    } else if (tab === 'recent') {
      const items = await request<Preset[]>('/api/recent');
      showRows('recentList', 'norecent', items.map(({ number, title, source }) => ({
        title, note: source, play: () => send({ do: 'recent', number, title }),
      })));
    }
  } catch (e) { notice((e as Error).message); }
}

// ---------- Eigene Musik ----------

/** XMLHttpRequest, weil fetch keinen Upload-Fortschritt kennt. */
const uploadFile = (file: File, progress: (share: number) => void) => new Promise<void>((resolve, reject) => {
  const xhr = new XMLHttpRequest();
  xhr.upload.onprogress = (e) => { if (e.lengthComputable) progress(e.loaded / e.total); };
  xhr.onerror = () => reject(new Error(t.uploadLost(file.name)));
  xhr.onload = () => {
    if (xhr.status === 200) return resolve();
    let message = '';
    try { message = JSON.parse(xhr.responseText).error; } catch {}
    reject(new Error(message || (xhr.status === 413 ? t.uploadTooBig : t.uploadFailed)));
  };
  xhr.open('POST', withContext(`/api/media?name=${encodeURIComponent(file.name)}`));
  xhr.send(file);
});

let uploading = false;
async function upload(files: File[]) {
  if (uploading || !files.length) return;
  uploading = true;
  const bar = $<HTMLProgressElement>('upload');
  const label = $('dropText').innerHTML;
  const failed: string[] = [];
  bar.hidden = false;
  // Nach Namen sortiert, damit „01 …“, „02 …“ in der richtigen Reihenfolge landen.
  files.sort((a, b) => a.name.localeCompare(b.name, lang, { numeric: true }));
  for (const [i, file] of files.entries()) {
    bar.value = 0;
    text('dropText', t.uploading(file.name, i + 1, files.length));
    try { await uploadFile(file, (share) => { bar.value = share; }); } catch (e) { failed.push((e as Error).message); }
    await loadTab();
  }
  if (failed.length) notice(failed.length === 1 ? failed[0]! : t.uploadsFailed(failed.length, failed[0]!));
  bar.hidden = true;
  $('dropText').innerHTML = label;
  uploading = false;
}
$('files').onchange = () => {
  const input = $<HTMLInputElement>('files');
  void upload([...(input.files ?? [])]);
  input.value = '';
};
$('media').ondragover = (e) => { e.preventDefault(); $('drop').classList.add('over'); };
$('media').ondragleave = () => $('drop').classList.remove('over');
$('media').ondrop = (e) => {
  e.preventDefault();
  $('drop').classList.remove('over');
  void upload([...(e.dataTransfer?.files ?? [])]);
};
$('link').onsubmit = async (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>('linkUrl');
  const button = $('link').querySelector('button')!;
  button.disabled = true;
  if ((await send({ do: 'addLink', url: input.value })) !== undefined) {
    input.value = '';
    await loadTab();
  }
  button.disabled = false;
};

// ---------- Radio ----------

async function loadStations() {
  const band = state?.tuner?.band === 'dab' ? 'dab' : 'fm';
  const stations = await request<Preset[]>(`/api/stations?band=${band}`).catch(() => [] as Preset[]);
  showRows('stations', 'nostations', stations.map(({ number, title }) => ({
    title,
    play: () => send({ do: 'station', band, number }),
    remove: async () => { await send({ do: 'clearStation', band, number, title }); await loadStations(); },
  })));
}
$('saveStation').onclick = async () => { if ((await send({ do: 'saveStation' })) !== undefined) await loadStations(); };
$('freq').onsubmit = (e) => {
  e.preventDefault();
  const mhz = Number($<HTMLInputElement>('mhz').value.trim().replace(',', '.'));
  if (!(mhz >= 87.5 && mhz <= 108)) return notice(t.frequencyRange);
  void send({ do: 'frequency', khz: Math.round((mhz * 1000) / 50) * 50 });
};

// ---------- Favoriten ----------

async function loadPresets() {
  const presets = await request<Preset[]>('/api/presets').catch(() => [] as Preset[]);
  showRows('presets', null, presets.map(({ number, title }) => ({
    title,
    play: () => send({ do: 'preset', number }),
    remove: async () => { await send({ do: 'clearPreset', number, title }); await loadPresets(); },
  })));
}
$('save').onclick = async () => { if ((await send({ do: 'savePreset' })) !== undefined) await loadPresets(); };

// ---------- Tasten ----------

const target = (e: Event) => (e.target as Element).closest<HTMLElement>('button');
$('power').onclick = () => state && send({ do: 'power', on: !state.power });
$('play').onclick = () => state && send({ do: 'transport', action: state.playback !== 'play' ? 'play' : state.can.pause ? 'pause' : 'stop' });
$('next').onclick = () => send({ do: 'transport', action: 'next' });
$('previous').onclick = () => send({ do: 'transport', action: 'previous' });
$('shuffle').onclick = () => state && send({ do: 'shuffle', on: state.shuffle === 'off' });
$('repeat').onclick = () => state && send({ do: 'repeat', mode: ({ off: 'all', all: 'one' } as const)[state.repeat as 'off' | 'all'] ?? 'off' });
$('mute').onclick = () => state && send({ do: 'mute', on: !state.mute });
$('sources').onclick = (e) => { const b = target(e); if (b) void send({ do: 'source', id: b.dataset.id! }); };
$('sleep').onclick = (e) => { const b = target(e); if (b) void send({ do: 'sleep', minutes: Number(b.dataset.min) as 0 }); };
$('bands').onclick = (e) => { const b = target(e); if (b) void send({ do: 'band', band: b.dataset.band as 'fm' }); };
$('speakers').onclick = (e) => {
  const key = target(e)?.dataset.sp as 'a' | 'b' | undefined;
  if (key && state) void send({ do: 'speakers', [key]: !state.speakers[key] });
};
$('art').onload = () => { $('art').hidden = false; };

// ---------- Sprache ----------

for (const b of $('language').children as HTMLCollectionOf<HTMLElement>) press(b, b.lang === lang);
$('language').onclick = (e) => {
  const chosen = target(e)?.lang;
  if (!chosen || chosen === lang) return;
  localStorage.setItem('lang', chosen);
  location.reload();
};

// ---------- Start ----------

async function chooseDevice() {
  const devices = await request<DeviceInfo[]>('/api/devices').catch(() => [] as DeviceInfo[]);
  if (devices.length && !devices.some((d) => d.id === device)) {
    localStorage.removeItem('device');
    device = devices[0]!.id;
  }
  const select = $<HTMLSelectElement>('device');
  select.replaceChildren(...devices.map((d) => new Option(d.room === d.model ? d.room : `${d.room} (${d.model})`, d.id, false, d.id === device)));
  select.hidden = devices.length < 2;
  $('name').hidden = devices.length >= 2;
  // Neu laden, damit garantiert kein alter Befehl beim neuen Gerät landet.
  select.onchange = () => { localStorage.setItem('device', select.value); location.reload(); };
}

await chooseDevice();
connect();
void loadPresets();
