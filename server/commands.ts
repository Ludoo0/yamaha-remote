import * as z from 'zod/v4';
import { addLink, removeMedia } from './media.ts';
import * as yamaha from './yamaha.ts';

/** Alles, was die Oberfläche auslösen darf. Unbekanntes lehnt zod ab. */
export const Command = z.discriminatedUnion('do', [
  z.object({ do: z.literal('power'), on: z.boolean() }),
  z.object({ do: z.literal('volume'), level: z.int().min(0) }),
  z.object({ do: z.literal('mute'), on: z.boolean() }),
  z.object({ do: z.literal('source'), id: z.string() }),
  z.object({ do: z.literal('transport'), action: z.enum(['play', 'pause', 'stop', 'next', 'previous']) }),
  z.object({ do: z.literal('repeat'), mode: z.enum(['off', 'one', 'all']) }),
  z.object({ do: z.literal('shuffle'), on: z.boolean() }),
  z.object({ do: z.literal('sleep'), minutes: z.literal([0, 30, 60, 90, 120]) }),
  z.object({ do: z.literal('speakers'), a: z.boolean().optional(), b: z.boolean().optional() }),
  z.object({ do: z.literal('band'), band: z.enum(['fm', 'dab']) }),
  z.object({ do: z.literal('preset'), number: z.int().min(1).max(40) }),
  z.object({ do: z.literal('savePreset') }),
  z.object({ do: z.literal('clearPreset'), number: z.int().min(1).max(40), title: z.string() }),
  z.object({ do: z.literal('frequency'), khz: z.int().min(87500).max(108000).multipleOf(50) }),
  z.object({ do: z.literal('station'), band: z.enum(['fm', 'dab']), number: z.int().min(1).max(40) }),
  z.object({ do: z.literal('saveStation') }),
  z.object({ do: z.literal('clearStation'), band: z.enum(['fm', 'dab']), number: z.int().min(1).max(40), title: z.string() }),
  z.object({ do: z.literal('recent'), number: z.int().min(1).max(40), title: z.string() }),
  z.object({ do: z.literal('queue'), index: z.int().min(0), text: z.string() }),
  z.object({ do: z.literal('open'), index: z.int().min(0), text: z.string() }),
  z.object({ do: z.literal('back') }),
  z.object({ do: z.literal('playMedia'), id: z.string() }),
  z.object({ do: z.literal('removeMedia'), id: z.string() }),
  z.object({ do: z.literal('addLink'), url: z.string().max(2000), title: z.string().max(200).optional() }),
]);
export type Command = z.infer<typeof Command>;

export async function run(c: Command): Promise<unknown> {
  switch (c.do) {
    case 'power': return yamaha.setPower(c.on);
    case 'volume': return yamaha.setVolume(c.level);
    case 'mute': return yamaha.setMute(c.on);
    case 'source': return yamaha.setSource(c.id);
    case 'transport': return yamaha.transport(c.action);
    case 'repeat': return yamaha.setRepeat(c.mode);
    case 'shuffle': return yamaha.setShuffle(c.on);
    case 'sleep': return yamaha.setSleep(c.minutes);
    case 'speakers': return yamaha.setSpeakers(c);
    case 'band': return yamaha.setBand(c.band);
    case 'preset': return yamaha.playPreset(c.number);
    case 'savePreset': return yamaha.savePreset();
    case 'clearPreset': return yamaha.clearPreset(c.number, c.title);
    case 'frequency': return yamaha.setFrequency(c.khz);
    case 'station': return yamaha.playStation(c.band, c.number);
    case 'saveStation': return yamaha.saveStation();
    case 'clearStation': return yamaha.clearStation(c.band, c.number, c.title);
    case 'recent': return yamaha.playRecent(c.number, c.title);
    case 'queue': return yamaha.playQueueItem(c.index, c.text);
    case 'open': return yamaha.openItem(c.index, c.text);
    case 'back': return yamaha.goBack();
    case 'playMedia': return yamaha.playMedia(c.id);
    case 'removeMedia': return removeMedia(c.id);
    case 'addLink': return addLink(c.url, c.title);
  }
}
