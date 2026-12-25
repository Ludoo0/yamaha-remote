// Baut die fertigen Programmdateien nach release/.
// Aufruf: bun run compile [ziel …]   ohne Ziel werden alle gebaut, z. B. "linux-x64".
import { mkdir, rm } from 'node:fs/promises';
import { VERSION } from '../server/version.ts';

// "baseline" läuft auch auf älteren Prozessoren ohne AVX2.
const TARGETS: Record<string, string> = {
  'linux-x64': 'bun-linux-x64-baseline',
  'linux-arm64': 'bun-linux-arm64',
  'macos-x64': 'bun-darwin-x64',
  'macos-arm64': 'bun-darwin-arm64',
  'windows-x64': 'bun-windows-x64-baseline',
};

const wanted = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(TARGETS);
for (const name of wanted) if (!TARGETS[name]) throw new Error(`Unbekanntes Ziel ${name}. Möglich: ${Object.keys(TARGETS).join(', ')}`);
if (!(await Bun.file('dist/index.html').exists())) throw new Error('dist/ fehlt. Bitte zuerst "bun run build" ausführen.');

await rm('release', { recursive: true, force: true });
await mkdir('release');
for (const name of wanted) {
  const windows = name.startsWith('windows');
  const file = `release/yamaha-remote-${name}${windows ? '.exe' : ''}`;
  await Bun.$`bun build --compile --minify --target=${TARGETS[name]!} --asset=dist --no-compile-autoload-bunfig --define process.env.STANDALONE='"1"' --outfile=${file} server/standalone.ts`.quiet();
  // Unix-Dateien als Archiv, sonst geht beim Herunterladen das Ausführungsrecht verloren.
  if (!windows) {
    await Bun.$`chmod 755 ${file} && tar -czf ${file}.tar.gz --transform=${`s|.*|yamaha-remote|`} ${file}`.quiet();
    await Bun.file(file).delete();
  }
  console.log(`${name} fertig (${VERSION})`);
}
await Bun.$`cd release && sha256sum * > SHA256SUMS.txt`;
