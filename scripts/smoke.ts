// Prüft eine fertige Programmdatei: bun scripts/smoke.ts <datei>
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startMock } from '../tests/mock-receiver.ts';
import { VERSION } from '../server/version.ts';

const file = process.argv[2];
if (!file) throw new Error('Aufruf: bun scripts/smoke.ts <datei>');
const check = (name: string, ok: unknown) => {
  if (!ok) throw new Error(`Fehlgeschlagen: ${name}`);
  console.log(`ok  ${name}`);
};
const once = (...args: string[]) => Bun.spawnSync([file, ...args], { timeout: 20_000 });
const PORT = 4377;
const base = `http://localhost:${PORT}`;

check('zeigt die richtige Version', once('--version').stdout.toString().trim() === VERSION);
check('lehnt unsinnigen Port ab', once('--port', 'abc', '--no-open').exitCode === 1);

const mock = startMock();
const data = mkdtempSync(join(tmpdir(), 'yamaha-remote-'));
const app = Bun.spawn([file, '--port', String(PORT), '--no-open'], {
  env: { ...process.env, YAMAHA_HOST: `localhost:${mock.server.port}`, DATA_DIR: data },
  stdio: ['ignore', 'inherit', 'inherit'],
});
try {
  for (let i = 0; i < 60 && !(await fetch(`${base}/health`).then((r) => r.ok, () => false)); i++) await Bun.sleep(250);
  const page = await fetch(base);
  const html = await page.text();
  check('liefert die Seite', page.headers.get('content-type')?.startsWith('text/html') && html.includes('Yamaha Remote'));
  const files = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]!);
  check('Seite verweist auf Skript und Stil', files.some((f) => f.endsWith('.css')));
  for (const path of files) {
    const res = await fetch(base + path);
    const type = res.headers.get('content-type') ?? '';
    const want = path.endsWith('.css') ? 'text/css' : path.endsWith('.js') ? 'text/javascript' : path.endsWith('.svg') ? 'image/svg' : '';
    check(`${path} (${type})`, res.ok && type.startsWith(want) && (await res.arrayBuffer()).byteLength > 0);
  }
  check('gibt keine anderen Dateien heraus', (await fetch(`${base}/..%2fpackage.json`)).status === 404);
  const devices: any = await (await fetch(`${base}/api/devices`)).json();
  check('findet den Receiver', devices[0]?.id === 'MOCK1');
  const send = (body: object) => fetch(`${base}/api/command`, { method: 'POST', body: JSON.stringify(body) });
  const upload = await fetch(`${base}/api/media?name=test.mp3`, { method: 'POST', body: new Uint8Array(100_000) });
  const [song]: any = await (await fetch(`${base}/api/media`)).json();
  check('nimmt Musik an', upload.ok && song?.title === 'test');
  check('Receiver holt die Musik ab', (await send({ do: 'playMedia', id: song.id })).ok && mock.dlna.bytes > 50_000);
  check('löscht Musik wieder', (await send({ do: 'removeMedia', id: song.id })).ok);
  const again = once('--port', String(PORT), '--no-open');
  check('zweiter Start erkennt das laufende Programm', again.exitCode === 0 && again.stdout.toString().includes('already running'));
} finally {
  app.kill();
  mock.server.stop(true);
}
await app.exited;
rmSync(data, { recursive: true, force: true });

// Fremdes Programm auf dem Port: der nächste freie wird genommen.
const other = Bun.serve({ port: PORT, fetch: () => new Response('etwas anderes') });
const moved = Bun.spawn([file, '--port', String(PORT), '--no-open'], { env: { ...process.env, YAMAHA_HOST: 'localhost:1' }, stdio: ['ignore', 'ignore', 'inherit'] });
let ok = false;
for (let i = 0; i < 40 && !ok; i++) {
  await Bun.sleep(250);
  ok = await fetch(`http://localhost:${PORT + 1}/health`).then(async (r) => (await r.text()) === 'yamaha-remote', () => false);
}
moved.kill();
other.stop(true);
check('weicht auf einen freien Port aus', ok);
process.exit(0);
