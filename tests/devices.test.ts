import { afterAll, expect, test } from 'bun:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startMock } from './mock-receiver.ts';

// Läuft in einem eigenen Prozess, weil der Server seine Einstellungen beim Laden liest.
const living = startMock(0, 'A1', 'Wohnzimmer');
const kitchen = startMock(0, 'B2', 'Küche');
const other = Bun.serve({ port: 0, fetch: () => new Response('ein Fernseher') });
const hosts = [living, kitchen].map((m) => `localhost:${m.server.port}`);
process.env.YAMAHA_HOST = [...hosts, `localhost:${other.port}`].join(',');
process.env.PORT = '0';
const { server } = await import('../server/index.ts');
const { createRegistry } = await import('../server/devices.ts');
const base = `http://localhost:${server.port}`;
afterAll(() => { for (const s of [server, living.server, kitchen.server, other]) s.stop(true); });

test('Findet mehrere Receiver und ignoriert andere Geräte', async () => {
  expect(await (await fetch(`${base}/api/devices`)).json()).toEqual([
    { id: 'B2', model: 'R-N803D', room: 'Küche' },
    { id: 'A1', model: 'R-N803D', room: 'Wohnzimmer' },
  ]);
});

test('Befehle gehen nur an den gewählten Receiver', async () => {
  const set = (device: string, level: number) =>
    fetch(`${base}/api/command?device=${device}`, { method: 'POST', body: JSON.stringify({ do: 'volume', level }) });
  const [a, b] = await Promise.all([set('A1', 31), set('B2', 22)]);
  expect([a.status, b.status, living.state.volume, kitchen.state.volume]).toEqual([200, 200, 31, 22]);
  expect((await set('GIBTSNICHT', 5)).status).toBe(502);
  expect([living.state.volume, kitchen.state.volume]).toEqual([31, 22]);
});

test('Kommt mit anderer Ausstattung zurecht', async () => {
  const { withDevice } = await import('../server/devices.ts');
  const yamaha = await import('../server/yamaha.ts');
  const speaker = startMock(0, 'C3', 'Bad', true);
  const avr = startMock(0, 'D4', 'Kino', false, true);
  const registry = createRegistry(async () => [speaker, avr].map((m) => `localhost:${m.server.port}`));
  const box = await withDevice(await registry.resolve('C3'), yamaha.getState);
  expect(box).toMatchObject({ room: 'Bad', has: { speakers: false, dab: false } });
  await withDevice(await registry.resolve('D4'), async () => {
    expect(await yamaha.getStations('fm')).toEqual([{ number: 2, source: 'fm', title: 'Bremen 2' }]);
    await yamaha.playStation('fm', 2);
  });
  expect(avr.log.at(-1)).toBe('tuner/recallPreset?zone=main&band=common&num=2');
  speaker.server.stop(true);
  avr.server.stop(true);
});

test('MCP verlangt bei mehreren Receivern eine Auswahl', async () => {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
  const mute = (args: object): Promise<any> => client.callTool({ name: 'yamaha_set_mute', arguments: { on: true, ...args } });
  const unclear = await mute({});
  expect(unclear.isError).toBe(true);
  expect(unclear.content[0].text).toContain('B2 (Küche');
  expect((await mute({ device: 'B2' })).isError).toBeFalsy();
  expect([living.state.mute, kitchen.state.mute]).toEqual([false, true]);
  await client.close();
});

test('Ein Receiver mit neuer IP-Adresse bleibt derselbe', async () => {
  let host = hosts[0]!;
  const registry = createRegistry(async () => [host]);
  const before = await registry.resolve('A1');
  const moved = startMock(0, 'A1', 'Wohnzimmer');
  host = `localhost:${moved.server.port}`;
  await registry.refresh(true);
  expect(await registry.list()).toHaveLength(1);
  expect(await registry.resolve('A1')).toBe(before);
  expect(before.host).toBe(host);
  moved.server.stop(true);
});
