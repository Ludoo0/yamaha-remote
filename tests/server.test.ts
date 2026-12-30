import { afterAll, beforeAll, expect, test } from 'bun:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startMock } from './mock-receiver.ts';

const mock = startMock();
process.env.YAMAHA_HOST = `localhost:${mock.server.port}`;
process.env.PORT = '0';
const { server } = await import('../server/index.ts');
const base = `http://localhost:${server.port}`;
const client = new Client({ name: 'test', version: '1.0.0' });

const command = (body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/command`, { method: 'POST', body: JSON.stringify(body), headers });
const tool = async (name: string, args: Record<string, unknown> = {}) => {
  const r: any = await client.callTool({ name, arguments: args });
  return { error: !!r.isError, text: r.content[0].text as string, get data() { return JSON.parse(r.content[0].text); } };
};

beforeAll(() => client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`))));
afterAll(async () => { await client.close(); server.stop(true); mock.server.stop(true); });

test('Status ist lesbar und blendet Dienste ohne Konto aus', async () => {
  const s: any = await (await fetch(`${base}/api/state`)).json();
  expect(s).toMatchObject({ power: true, volume: 60, title: 'Lighthouse Keeper', signal: 'FLAC 44.1 kHz' });
  expect(s.can).toEqual({ play: true, pause: true, skip: true, repeat: true, shuffle: true, browse: true });
  expect(s.sources.map((x: any) => x.id)).not.toContain('napster');
});

test('Befehle landen beim Receiver', async () => {
  for (const c of [
    { do: 'volume', level: 42 }, { do: 'mute', on: true }, { do: 'mute', on: false }, { do: 'sleep', minutes: 30 }, { do: 'speakers', b: true },
    { do: 'transport', action: 'pause' }, { do: 'repeat', mode: 'all' }, { do: 'shuffle', on: true }, { do: 'savePreset' },
  ]) expect((await command(c)).status).toBe(200);
  expect(mock.state).toMatchObject({ volume: 42, sleep: 30, a: true, b: true, playback: 'pause', repeat: 'all', shuffle: 'on' });
  expect(await (await fetch(`${base}/api/presets`)).json()).toHaveLength(1);
});

test('Ungültige und fremde Anfragen werden abgelehnt', async () => {
  expect((await command({ do: 'volume', level: 999 })).status).toBe(502);
  expect((await command({ do: 'volume', level: 1.5 })).status).toBe(400);
  expect((await command({ do: 'reboot' })).status).toBe(400);
  expect((await command({ do: 'mute', on: true }, { origin: 'https://evil.example' })).status).toBe(403);
  expect((await command({ do: 'mute', on: true }, { host: 'evil.example' })).status).toBe(403);
  expect((await fetch(`${base}/mcp`, { method: 'POST', headers: { origin: 'https://evil.example' } })).status).toBe(403);
  expect((await fetch(`${base}/..%2fpackage.json`)).status).toBe(404);
  expect(mock.state.mute).toBe(false);
});

test('Ordner öffnen, blättern, abspielen und zurück', async () => {
  const folder: any = await (await command({ do: 'open', index: 1, text: 'Lena Voss - Low Tide' })).json();
  expect(folder).toMatchObject({ layer: 1, total: 53 });
  expect(folder.items).toHaveLength(40);
  const rest: any = await (await fetch(`${base}/api/list?offset=40`)).json();
  expect(rest.items.map((i: any) => i.index)).toEqual(Array.from({ length: 13 }, (_, i) => i + 40));
  expect((await command({ do: 'open', index: 49, text: 'veraltet' })).status).toBe(502);
  expect((await command({ do: 'open', index: 49, text: '50 Track 50' })).status).toBe(200);
  expect(mock.state.track).toBe('50 Track 50');
  expect(await (await command({ do: 'back' })).json()).toMatchObject({ layer: 0 });
});

test('MCP: Werkzeuge, Lautstärkeschutz, Ordner und Tuner', async () => {
  expect((await client.listTools()).tools).toHaveLength(25);
  expect((await tool('yamaha_set_volume', { change: 4 })).data.volume).toBe(46);
  expect((await tool('yamaha_set_volume', { level: 120 })).error).toBe(true);
  expect((await tool('yamaha_set_volume', {})).error).toBe(true);
  expect(mock.state.volume).toBe(46);
  expect((await tool('yamaha_open_item', { index: 0, text: 'Paper Harbour - Night Ferry' })).data.total).toBe(3);
  expect((await tool('yamaha_get_queue')).data.items).toHaveLength(9);
  expect((await tool('yamaha_tune_fm', { mhz: 88.3 })).data.tuner).toEqual({ band: 'fm', freqKhz: 88300, noStation: false });
  expect((await tool('yamaha_tune_fm', { mhz: 108 })).data).toMatchObject({ title: '108.00 MHz', tuner: { noStation: true } });
  expect((await tool('yamaha_browse')).text).toContain('USB');
  expect((await tool('yamaha_select_source', { source: 'kassette' })).error).toBe(true);
});

test('Warteschlange, zuletzt gespielt, Favoriten und Senderspeicher', async () => {
  const get = async (p: string): Promise<any> => (await fetch(`${base}/api/${p}`)).json();
  const ok = async (c: unknown) => expect((await command(c)).status).toBe(200);
  const stale = async (c: unknown) => { const n = mock.log.length; expect((await command(c)).status).toBe(502); expect(mock.log).toHaveLength(n); };

  await stale({ do: 'queue', index: 8, text: 'veraltet' });
  await stale({ do: 'queue', index: 9999, text: '09 Track 9' });
  await ok({ do: 'queue', index: 8, text: '09 Track 9' });
  expect((await get('queue')).playingIndex).toBe(8);

  for (const c of [{ do: 'source', id: 'usb' }, { do: 'repeat', mode: 'off' }, { do: 'shuffle', on: false }]) await ok(c);
  await ok({ do: 'transport', action: 'next' }); // letzter Titel: zurück zum ersten
  expect((await get('queue')).playingIndex).toBe(0);
  await ok({ do: 'transport', action: 'next' });
  expect((await get('queue')).playingIndex).toBe(1);
  await ok({ do: 'queue', index: 8, text: '09 Track 9' });

  expect(await get('recent')).toEqual([{ number: 1, source: 'USB', title: '09 Track 9' }, { number: 2, source: 'Net Radio', title: 'Radio Paradise' }]);
  await stale({ do: 'recent', number: 1, title: 'Radio Paradise' });
  await ok({ do: 'recent', number: 2, title: 'Radio Paradise' });
  expect(mock.log.at(-1)).toBe('netusb/recallRecentItem?zone=main&num=2');

  const [fav] = await get('presets');
  await stale({ do: 'clearPreset', number: fav.number, title: 'anderer' });
  await ok({ do: 'clearPreset', number: fav.number, title: fav.title });
  expect(await get('presets')).toEqual([]);

  await ok({ do: 'station', band: 'fm', number: 1 });
  await stale({ do: 'station', band: 'dab', number: 1 });
  await ok({ do: 'frequency', khz: 101200 });
  expect((await command({ do: 'frequency', khz: 50000 })).status).toBe(400);
  await ok({ do: 'saveStation' });
  expect((await get('stations?band=fm')).map((x: any) => x.title)).toEqual(['Bremen 2', 'UKW 101.2']);
  await ok({ do: 'clearStation', band: 'fm', number: 2, title: 'UKW 101.2' });
  expect(await get('stations?band=fm')).toHaveLength(1);
});

test('Live-Status kommt per SSE', async () => {
  const res = await fetch(`${base}/api/events`);
  const reader = res.body!.getReader();
  const { value } = await reader.read();
  expect(new TextDecoder().decode(value)).toStartWith('data: {"state"');
  await reader.cancel();
});
