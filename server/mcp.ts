import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { registry, withDevice } from './devices.ts';
import { addLink, listMedia } from './media.ts';
import { VERSION } from './version.ts';
import * as yamaha from './yamaha.ts';

/** Größter Lautstärkesprung nach oben pro Aufruf, damit eine KI niemanden vom Sofa bläst. */
const MAX_VOLUME_STEP_UP = 15;

const json = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] });

async function status() {
  const { art, can, has, sources, ...rest } = await yamaha.getState();
  return { ...rest, sources: sources.map((s) => s.id) };
}

/** Kurz warten, damit der zurückgegebene Status die Änderung schon enthält. */
async function done() {
  await Bun.sleep(500);
  return json(await status());
}

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const SET = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const ACT = { ...SET, idempotentHint: false };

function createServer(): McpServer {
  const s = new McpServer(
    { name: 'yamaha-remote', version: VERSION },
    {
      instructions:
        'Controls a real Yamaha hi-fi receiver that people are listening to. Call yamaha_get_status first. ' +
        'To play something from USB, Server or Net Radio: yamaha_select_source, then yamaha_browse, then yamaha_open_item ' +
        'on folders until you reach a track or station, and yamaha_open_item on that to play it.',
    },
  );

  s.registerTool('yamaha_list_devices', {
    title: 'List receivers', description: 'All MusicCast receivers found on the network. Use "id" as the "device" argument of the other tools.',
    inputSchema: z.object({}), annotations: READ,
  }, async () => json((await registry.list()).map(({ id, model, room }) => ({ id, model, room }))));

  /** Jedes Werkzeug bekommt zusätzlich `device` und läuft dann gegen diesen Receiver. */
  const device = z.string().optional().describe('Receiver id from yamaha_list_devices. Only needed if there is more than one.');
  function tool<S extends z.ZodRawShape>(
    name: string,
    { inputSchema, ...config }: { title: string; description: string; inputSchema: z.ZodObject<S>; annotations: typeof SET },
    run: (args: z.infer<z.ZodObject<S>>) => Promise<ReturnType<typeof json>>,
  ) {
    s.registerTool(name, { ...config, inputSchema: inputSchema.extend({ device }) as z.ZodObject }, async (args) => {
      const { device: id, ...rest } = args as { device?: string };
      return withDevice(await registry.resolve(id, true), () => run(rest as z.infer<z.ZodObject<S>>));
    });
  }

  tool('yamaha_get_status', {
    title: 'Get status',
    description: 'Power, volume (0 to maxVolume), source, available sources, speakers, sleep timer and what is playing.',
    inputSchema: z.object({}), annotations: READ,
  }, async () => json(await status()));

  tool('yamaha_set_power', {
    title: 'Power on or standby',
    description: 'Switch the receiver on, or put it in standby (stops the music).',
    inputSchema: z.object({ on: z.boolean() }), annotations: SET,
  }, async ({ on }) => { await yamaha.setPower(on); return done(); });

  tool('yamaha_set_volume', {
    title: 'Set volume',
    description:
      `Set an absolute level or change it relatively; pass exactly one. The scale is 0 to maxVolume (161) in 0.5 dB steps, ` +
      `so "a bit louder" is about +4. One call raises the volume by at most ${MAX_VOLUME_STEP_UP} steps.`,
    inputSchema: z.object({
      level: z.int().min(0).optional().describe('Absolute level, 0 to maxVolume'),
      change: z.int().optional().describe('Relative steps, e.g. 4 or -6'),
    }), annotations: ACT,
  }, async ({ level, change }) => {
    if ((level === undefined) === (change === undefined)) throw new Error('Pass exactly one of level or change.');
    const { volume, maxVolume } = await yamaha.getState();
    const target = Math.min(maxVolume, Math.max(0, level ?? volume + change!));
    if (target - volume > MAX_VOLUME_STEP_UP) {
      throw new Error(`Volume is ${volume}. ${target} would be a jump of more than ${MAX_VOLUME_STEP_UP} steps; raise it gradually and only if the user wants it that loud.`);
    }
    await yamaha.setVolume(target);
    return done();
  });

  tool('yamaha_set_mute', {
    title: 'Mute', description: 'Mute or unmute the receiver.',
    inputSchema: z.object({ on: z.boolean() }), annotations: SET,
  }, async ({ on }) => { await yamaha.setMute(on); return done(); });

  tool('yamaha_select_source', {
    title: 'Select source',
    description: 'Switch the input, e.g. usb, net_radio, tuner, phono. Valid ids are in "sources" of yamaha_get_status. Powers the receiver on if needed.',
    inputSchema: z.object({ source: z.string() }), annotations: SET,
  }, async ({ source }) => { await yamaha.setSource(source); return done(); });

  tool('yamaha_playback', {
    title: 'Playback control',
    description: 'Play, pause, stop or skip. On the tuner, next and previous search for the next station.',
    inputSchema: z.object({ action: z.enum(['play', 'pause', 'stop', 'next', 'previous']) }), annotations: ACT,
  }, async ({ action }) => { await yamaha.transport(action); return done(); });

  tool('yamaha_set_play_mode', {
    title: 'Repeat and shuffle', description: 'Set repeat and/or shuffle for network and USB sources.',
    inputSchema: z.object({ repeat: z.enum(['off', 'one', 'all']).optional(), shuffle: z.boolean().optional() }), annotations: SET,
  }, async ({ repeat, shuffle }) => {
    if (repeat !== undefined) await yamaha.setRepeat(repeat);
    if (shuffle !== undefined) await yamaha.setShuffle(shuffle);
    return done();
  });

  tool('yamaha_browse', {
    title: 'Browse current folder',
    description: 'List the current folder of the active source (usb, server or net_radio only). layer 0 is the top level.',
    inputSchema: z.object({ offset: z.int().min(0).default(0), limit: z.int().min(1).max(80).default(40) }), annotations: READ,
  }, async ({ offset, limit }) => json(await yamaha.browse(offset, limit)));

  tool('yamaha_open_item', {
    title: 'Open folder or play track',
    description: 'Open a folder (returns its contents) or play a track or station. Pass index and text exactly as yamaha_browse returned them.',
    inputSchema: z.object({ index: z.int().min(0), text: z.string() }), annotations: ACT,
  }, async ({ index, text }) => { const list = await yamaha.openItem(index, text); return list ? json(list) : done(); });

  tool('yamaha_browse_back', {
    title: 'Go up one folder', description: 'Leave the current folder and return the contents of the parent folder.',
    inputSchema: z.object({}), annotations: ACT,
  }, async () => json(await yamaha.goBack()));

  tool('yamaha_get_queue', {
    title: 'Get play queue', description: 'Tracks in the current play queue (up to 200). playingIndex is zero-based.',
    inputSchema: z.object({}), annotations: READ,
  }, async () => json(await yamaha.getQueue()));

  tool('yamaha_play_queue_item', {
    title: 'Jump to queue item', description: 'Play a track of the current queue. index is the zero-based position in "items" of yamaha_get_queue, text the exact entry.',
    inputSchema: z.object({ index: z.int().min(0), text: z.string() }), annotations: ACT,
  }, async ({ index, text }) => { await yamaha.playQueueItem(index, text); return done(); });

  tool('yamaha_list_recent', {
    title: 'Recently played', description: 'The last tracks and stations played from network and USB sources, newest first.',
    inputSchema: z.object({}), annotations: READ,
  }, async () => json(await yamaha.getRecent()));

  tool('yamaha_play_recent', {
    title: 'Play recent item', description: 'Play an entry of yamaha_list_recent. Pass number and title exactly as returned.',
    inputSchema: z.object({ number: z.int().min(1).max(40), title: z.string() }), annotations: ACT,
  }, async ({ number, title }) => { await yamaha.playRecent(number, title); return done(); });

  tool('yamaha_list_media', {
    title: 'List own music', description: 'Files uploaded to this server and saved links, in playing order.',
    inputSchema: z.object({}), annotations: READ,
  }, async () => json((await listMedia()).map(({ id, title, type }) => ({ id, title, type }))));

  tool('yamaha_play_media', {
    title: 'Play own music', description: 'Play an entry of yamaha_list_media by id; the entries after it follow automatically. Powers the receiver on if needed.',
    inputSchema: z.object({ id: z.string() }), annotations: ACT,
  }, async ({ id }) => { await yamaha.playMedia(id); return done(); });

  tool('yamaha_add_link', {
    title: 'Save a link', description: 'Save a direct link to an audio file or radio stream (MP3, AAC, FLAC ..., also .m3u or .pls). Does not play it; use yamaha_play_media with the returned id. Web pages such as YouTube do not work.',
    inputSchema: z.object({ url: z.string().max(2000), title: z.string().max(200).optional() }), annotations: { ...ACT, openWorldHint: true },
  }, async ({ url, title }) => { const { id, title: name } = await addLink(url, title); return json({ id, title: name }); });

  tool('yamaha_list_radio_presets', {
    title: 'List radio presets', description: 'Stored radio stations for FM or DAB.',
    inputSchema: z.object({ band: z.enum(['fm', 'dab']) }), annotations: READ,
  }, async ({ band }) => json(await yamaha.getStations(band)));

  tool('yamaha_play_radio_preset', {
    title: 'Play radio preset', description: 'Play a stored station by band and number. Switches the receiver to the tuner.',
    inputSchema: z.object({ band: z.enum(['fm', 'dab']), number: z.int().min(1).max(40) }), annotations: ACT,
  }, async ({ band, number }) => { await yamaha.playStation(band, number); return done(); });

  tool('yamaha_list_presets', {
    title: 'List favourites', description: 'Favourites stored on the receiver.',
    inputSchema: z.object({}), annotations: READ,
  }, async () => json(await yamaha.getPresets()));

  tool('yamaha_play_preset', {
    title: 'Play favourite', description: 'Play a stored favourite by its number from yamaha_list_presets.',
    inputSchema: z.object({ number: z.int().min(1).max(40) }), annotations: ACT,
  }, async ({ number }) => { await yamaha.playPreset(number); return done(); });

  tool('yamaha_tune_fm', {
    title: 'Tune FM', description: 'Tune to an FM frequency. Switches to the tuner first if needed.',
    inputSchema: z.object({ mhz: z.number().min(87.5).max(108).describe('e.g. 98.1') }), annotations: SET,
  }, async ({ mhz }) => {
    if ((await yamaha.getState()).source.id !== 'tuner') { await yamaha.setSource('tuner'); await Bun.sleep(800); }
    await yamaha.setBand('fm');
    await yamaha.setFrequency(Math.round((mhz * 1000) / 50) * 50);
    return done();
  });

  tool('yamaha_set_sleep_timer', {
    title: 'Sleep timer', description: 'Go to standby after the given minutes. 0 turns the timer off.',
    inputSchema: z.object({ minutes: z.literal([0, 30, 60, 90, 120]) }), annotations: SET,
  }, async ({ minutes }) => { await yamaha.setSleep(minutes); return done(); });

  tool('yamaha_set_speakers', {
    title: 'Speaker pairs', description: 'Turn speaker pair A and/or B on or off. With both off there is no sound.',
    inputSchema: z.object({ a: z.boolean().optional(), b: z.boolean().optional() }), annotations: SET,
  }, async (speakers) => { await yamaha.setSpeakers(speakers); return done(); });

  return s;
}

export const mcp = createMcpHandler(createServer);
