import { afterAll, expect, test } from 'bun:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { texts } from '../src/texts.ts';
import { startMock } from './mock-receiver.ts';

const mock = startMock();
process.env.YAMAHA_HOST = `localhost:${mock.server.port}`;
process.env.PORT = '0';
const { server } = await import('../server/index.ts');
const base = `http://localhost:${server.port}`;
afterAll(() => { server.stop(true); mock.server.stop(true); });

const errorOf = async (query: string, headers: Record<string, string> = {}, body: object = { do: 'volume', level: 999 }) => {
  const res = await fetch(`${base}/api/command${query}`, { method: 'POST', body: JSON.stringify(body), headers });
  return ((await res.json()) as any).error as string;
};
const EN = 'The volume must be between 0 and 161.';
const DE = 'Lautstärke muss zwischen 0 und 161 liegen.';

test('Fehler kommen in der Sprache der Anfrage, auch gleichzeitig', async () => {
  expect(await Promise.all([errorOf('?lang=de'), errorOf('?lang=en'), errorOf('?lang=de'), errorOf('')])).toEqual([DE, EN, DE, EN]);
  expect(await errorOf('', { 'accept-language': 'de-AT,de;q=0.9,en;q=0.8' })).toBe(DE);
  expect(await errorOf('', { 'accept-language': 'fr-FR,de;q=0.5' })).toBe(EN);
  expect(await errorOf('?lang=en', { 'accept-language': 'de' })).toBe(EN);
  expect(await errorOf('?lang=de', {}, { do: 'quatsch' })).toBe('Ungültiger Befehl.');
  expect(await errorOf('?lang=de', { origin: 'https://evil.example' })).toStartWith('Zugriff nur');
});

test('Live-Status meldet Fehler je Browser in dessen Sprache', async () => {
  const events = async (lang: string) => {
    const reader = (await fetch(`${base}/api/events?device=WEG&lang=${lang}`)).body!.getReader();
    const { value } = await reader.read();
    await reader.cancel();
    return new TextDecoder().decode(value);
  };
  const [de, en] = await Promise.all([events('de'), events('en')]);
  expect(de).toContain('Dieser Receiver ist nicht mehr im Netz.');
  expect(en).toContain('This receiver is no longer on the network.');
});

test('MCP antwortet immer auf Englisch', async () => {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { 'accept-language': 'de' } } }));
  const r: any = await client.callTool({ name: 'yamaha_select_source', arguments: { source: 'tape' } });
  expect([r.isError, r.content[0].text]).toEqual([true, expect.stringContaining('Unknown source “tape”')]);
  await client.close();
});

test('Die Seite verweist nur auf vorhandene Texte und enthält selbst keine', async () => {
  const page = await Bun.file(new URL('../src/pages/index.astro', import.meta.url)).text();
  const keys = [...page.matchAll(/data-t(?:-label|-placeholder)?="(\w+)"/g)].map((m) => m[1]!);
  expect(keys.length).toBeGreaterThan(40);
  for (const lang of ['en', 'de'] as const) {
    expect(keys.filter((k) => typeof (texts[lang] as Record<string, unknown>)[k] !== 'string')).toEqual([]);
  }
  expect([...page.matchAll(/(?:aria-label|placeholder)="([^"]*)"/g)].map((m) => m[1]).filter((v) => !keys.includes(v!))).toEqual(['Receiver']);
});
