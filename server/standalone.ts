// Einstieg der fertigen Programmdatei: startet den Server und öffnet die Seite im Browser.
import { networkInterfaces } from 'node:os';
import { parseArgs } from 'node:util';
import { HEALTH, start } from './app.ts';
import { VERSION } from './version.ts';

const HELP = `Yamaha Remote ${VERSION}

  --port <number>  Port of the web interface (default 4320)
  --no-open        Don't open the browser
  --version        Show the version
  --help           Show this help`;

function openBrowser(url: string) {
  const command =
    process.platform === 'win32' ? ['rundll32', 'url.dll,FileProtocolHandler', url]
    : process.platform === 'darwin' ? ['open', url]
    : process.env.DISPLAY || process.env.WAYLAND_DISPLAY ? ['xdg-open', url]
    : null; // Linux ohne Bildschirm, z. B. ein Server
  if (!command) return;
  try {
    Bun.spawn(command, { stdio: ['ignore', 'ignore', 'ignore'] }).unref();
  } catch {
    console.log('Could not open the browser. Please open the address above yourself.');
  }
}

const alreadyRunning = (port: number) =>
  fetch(`http://localhost:${port}/health`, { signal: AbortSignal.timeout(1500) })
    .then(async (r) => (await r.text()) === HEALTH, () => false);

/** Ist der Port von einem anderen Programm belegt, nehmen wir einen der nächsten. */
function startOnFreePort(first: number) {
  for (let port = first; ; port++) {
    try {
      return start(port);
    } catch (e) {
      if ((e as { code?: string }).code !== 'EADDRINUSE' || port >= first + 10) throw e;
      console.log(`Port ${port} is in use, trying ${port + 1}.`);
    }
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      port: { type: 'string' },
      'no-open': { type: 'boolean' },
      version: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.version) return console.log(VERSION);
  if (values.help) return console.log(HELP);

  const port = Number(values.port ?? process.env.PORT ?? 4320);
  if (!Number.isInteger(port) || port < 1 || port > 65525) throw new Error('The port must be a number between 1 and 65525.');
  const open = values['no-open'] ? () => {} : openBrowser;

  if (await alreadyRunning(port)) {
    console.log(`Yamaha Remote is already running: http://localhost:${port}`);
    return open(`http://localhost:${port}`);
  }

  const server = startOnFreePort(port);
  const lan = Object.entries(networkInterfaces())
    .filter(([name]) => !/^(docker|br-|veth|vEthernet)/.test(name))
    .flatMap(([, list]) => list ?? [])
    .filter((a) => a.family === 'IPv4' && !a.internal);
  for (const { address } of lan) console.log(`On your phone, same Wi-Fi: http://${address}:${server.port}`);
  console.log('To quit, close this window or press Ctrl+C.');
  open(`http://localhost:${server.port}`);
}

try {
  await main();
} catch (e) {
  console.error(`Error: ${(e as Error).message}`);
  // Per Doppelklick gestartet wäre das Fenster sonst weg, bevor man etwas lesen kann.
  if (process.platform === 'win32' && process.stdin.isTTY) prompt('Press Enter to close.');
  process.exit(1);
}
