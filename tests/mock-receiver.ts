// Nachgebauter R-N803D mit Zustand, damit Tests nie die echte Anlage anfassen.
type Dir = { name: string; items: (Dir | string)[] };
const track = (n: number) => `${String(n).padStart(2, '0')} Track ${n}`;
const root: Dir = {
  name: 'USB',
  items: [
    { name: 'Paper Harbour - Night Ferry', items: ['01 Paper Harbour - Casting Off', '02 Paper Harbour - Lighthouse Keeper', '03 Paper Harbour - Morning Fog'] },
    { name: 'Lena Voss - Low Tide', items: Array.from({ length: 53 }, (_, i) => track(i + 1)) },
    { name: 'Empty Folder', items: [] },
  ],
};

export function startMock(port = 0, id = 'MOCK1', room = 'Wohnzimmer', simple = false, common = false) {
  const s = { power: 'on', volume: 60, mute: false, sleep: 0, input: 'usb', playback: 'play', track: 'Lighthouse Keeper', queueIndex: 2, repeat: 'off', shuffle: 'off', a: true, b: false, band: 'fm', freq: 98100, presets: [] as string[], stations: { fm: ['Bremen 2'], dab: [] } as Record<string, string[]> };
  let path: Dir[] = [root];
  const log: string[] = [];
  const inputs = ['napster', 'spotify', 'airplay', 'mc_link', 'server', 'net_radio', 'bluetooth', 'usb', 'tuner', 'optical1', 'optical2', 'coaxial1', 'coaxial2', 'line1', 'line2', 'line3', 'line_cd', 'phono'];
  const names: Record<string, string> = { usb: 'USB', net_radio: 'Net Radio', line_cd: 'CD', airplay: 'AirPlay' };
  const cap = (x: string) => names[x] ?? x[0]!.toUpperCase() + x.slice(1);

  const handle = (p: string, q: Record<string, string>): object | number => {
    const dir = path.at(-1)!;
    switch (p) {
      case 'system/getDeviceInfo': return { model_name: 'R-N803D', device_id: id };
      case 'system/getFeatures': return { ...(simple ? {} : { tuner: { func_list: ['fm', 'rds', 'dab'], preset: { type: common ? 'common' : 'separate', num: 40 } } }), system: { func_list: simple ? [] : ['speaker_a', 'speaker_b'], input_list: inputs.map((id) => ({ id, play_info_type: id === 'tuner' ? 'tuner' : /^(opt|coax|line|phono)/.test(id) ? 'none' : 'netusb' })) } };
      case 'system/getNameText': return { zone_list: [{ id: 'main', text: room }], input_list: inputs.map((id) => ({ id, text: cap(id) })) };
      case 'system/getFuncStatus': if (simple) return 3; return { speaker_a: s.a, speaker_b: s.b };
      case 'main/getStatus': return { power: s.power, volume: s.volume, max_volume: 161, mute: s.mute, sleep: s.sleep, input: s.input };
      case 'main/getSignalInfo': return { audio: { error: 0, format: 'FLAC', fs: '44.1 kHz' } };
      case 'netusb/getAccountStatus': return { service_list: [{ id: 'napster', login_status: 'logged_out' }] };
      case 'netusb/getPlayInfo': return { input: s.input, playback: s.playback, repeat: s.repeat, shuffle: s.shuffle, play_time: 97, total_time: 258, artist: 'Paper Harbour', album: 'Night Ferry', track: s.track, albumart_url: '/art.jpg', attribute: 83886495 };
      case 'tuner/getPlayInfo': { const tuned = s.freq !== 108000; // auf 108 MHz sendet niemand
        return { band: s.band, fm: { freq: s.freq, tuned }, rds: tuned ? { program_service: 'Bremen 2', radio_text_a: 'Klassik am Abend' } : {}, dab: { service_label: 'Bremen Zwei', dls: '', ensemble_label: 'Radio Bremen' } }; }
      case 'netusb/getPresetInfo': return { preset_info: Array.from({ length: 40 }, (_, i) => (s.presets[i] ? { input: 'usb', text: s.presets[i] } : { input: 'unknown', text: '' })) };
      case 'netusb/getRecentInfo': return { recent_info: [{ input: 'usb', text: s.track }, { input: 'net_radio', text: 'Radio Paradise' }, { input: 'usb', text: '' }] };
      case 'tuner/getPresetInfo':
        if (common !== (q.band === 'common')) return 4;
        if (common) return { preset_info: [{ band: 'dab', number: 1, text: 'Bremen Zwei' }, { band: 'fm', number: 98100, text: 'Bremen 2' }, { band: 'unknown', number: 0, text: '' }] };
        return { preset_info: Array.from({ length: 40 }, (_, i) => (s.stations[q.band!]![i] ? { band: q.band, number: s.freq, text: s.stations[q.band!]![i] } : { band: 'unknown', number: 0, text: '' })) };
      case 'netusb/getPlayQueue': { const all = Array.from({ length: 9 }, (_, i) => ({ input: 'usb', text: track(i + 1) })); return { max_line: 9, playing_index: s.queueIndex, track_info: all.slice(+q.index!, +q.index! + 8) }; }
      case 'netusb/getListInfo': return { menu_layer: path.length - 1, max_line: dir.items.length, index: +q.index!, menu_name: dir.name, list_info: dir.items.slice(+q.index!, +q.index! + 8).map((i) => (typeof i === 'string' ? { text: i, attribute: 125829124 } : { text: i.name, attribute: 2 })) };
    }
    log.push(`${p}?${new URLSearchParams(q)}`);
    switch (p) {
      case 'main/setPower': s.power = q.power!; return {};
      case 'main/setVolume': s.volume = +q.volume!; return {};
      case 'main/setMute': s.mute = q.enable === 'true'; return {};
      case 'main/setSleep': s.sleep = +q.sleep!; return {};
      case 'main/setInput': s.input = q.input!; return {};
      case 'system/setSpeakerA': s.a = q.enable === 'true'; return {};
      case 'system/setSpeakerB': s.b = q.enable === 'true'; return {};
      case 'netusb/setPlayback': if (['play', 'pause', 'stop'].includes(q.playback!)) s.playback = q.playback!; if (q.playback === 'next' && s.queueIndex < 8) s.queueIndex++; return {};
      case 'netusb/setRepeat': s.repeat = q.mode!; return {};
      case 'netusb/setShuffle': s.shuffle = q.mode!; return {};
      case 'netusb/storePreset': s.presets[+q.num! - 1] = s.track; return {};
      case 'netusb/recallPreset': return {};
      case 'netusb/clearPreset': delete s.presets[+q.num! - 1]; return {};
      case 'netusb/recallRecentItem': return {};
      case 'netusb/managePlayQueue': s.queueIndex = +q.index!; s.track = track(+q.index! + 1); return {};
      case 'tuner/recallPreset': s.input = 'tuner'; s.band = q.band!; return {};
      case 'tuner/storePreset': s.stations[s.band]![+q.num! - 1] = s.band === 'fm' ? `UKW ${s.freq / 1000}` : 'Bremen Zwei'; return {};
      case 'tuner/clearPreset': delete s.stations[q.band!]![+q.num! - 1]; return {};
      case 'tuner/setBand': s.band = q.band!; return {};
      case 'tuner/setDabService': return {};
      case 'tuner/setFreq': if (q.tuning === 'direct') s.freq = +q.num!; else s.freq += 300; return {};
      case 'netusb/setListControl': {
        if (q.type === 'return') { path = path.slice(0, -1); return {}; }
        const item = dir.items[+q.index!];
        if (q.type === 'select' && typeof item === 'object') { path = [...path, item]; return {}; }
        if (q.type === 'play' && typeof item === 'string') { s.track = item; s.playback = 'play'; return {}; }
        return 4;
      }
    }
    return 3;
  };

  // DLNA: Der Mock holt die Musik wie das echte Gerät selbst beim Server ab.
  const dlna = { uri: '', meta: '', next: '', nextMeta: '', state: 'NO_MEDIA_PRESENT', bytes: 0, type: '' };
  const decode = (x: string) => x.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));
  const encode = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  async function playUri() {
    const res = await fetch(dlna.uri);
    dlna.type = `${res.status} ${res.headers.get('content-type')}`;
    dlna.bytes = 0;
    for await (const chunk of res.body ?? []) if ((dlna.bytes += chunk.length) > 50_000) break;
    s.input = 'server';
    s.playback = 'play';
    s.track = decode(dlna.meta.match(/<dc:title>([^<]*)/)?.[1] ?? '');
    dlna.state = 'PLAYING';
  }
  /** Tut so, als wäre der Titel zu Ende: Der Receiver spielt dann den angekündigten nächsten. */
  async function finishTrack() {
    if (!dlna.next) { dlna.state = 'STOPPED'; s.playback = 'stop'; return; }
    Object.assign(dlna, { uri: dlna.next, meta: dlna.nextMeta, next: '', nextMeta: '' });
    await playUri();
  }
  async function soap(req: Request): Promise<Response> {
    const name = req.headers.get('soapaction')!.match(/#(\w+)/)![1]!;
    const body = await req.text();
    const arg = (n: string) => decode(body.match(new RegExp(`<${n}>([^<]*)`))?.[1] ?? '');
    let out = '';
    if (name === 'SetAVTransportURI') Object.assign(dlna, { uri: arg('CurrentURI'), meta: arg('CurrentURIMetaData'), next: '', nextMeta: '' });
    else if (name === 'SetNextAVTransportURI') Object.assign(dlna, { next: arg('NextURI'), nextMeta: arg('NextURIMetaData') });
    else if (name === 'Play') await playUri();
    else if (name === 'GetMediaInfo') out = `<CurrentURI>${encode(dlna.uri)}</CurrentURI>`;
    else if (name === 'GetTransportInfo') out = `<CurrentTransportState>${dlna.state}</CurrentTransportState>`;
    else return new Response('<errorCode>401</errorCode>', { status: 500 });
    return new Response(`<s:Envelope><s:Body><u:${name}Response>${out}</u:${name}Response></s:Body></s:Envelope>`);
  }

  const server = Bun.serve({
    port,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === '/MediaRenderer/desc.xml') {
        return new Response('<root><service><serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType><controlURL>/RC</controlURL></service><service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><SCPDURL>/x</SCPDURL><controlURL>/AVTransport/ctrl</controlURL></service></root>');
      }
      if (url.pathname === '/AVTransport/ctrl') return soap(req);
      if (url.pathname === '/art.jpg') {
        return new Response(Bun.file(new URL('./cover.png', import.meta.url)));
      }
      if (req.url.endsWith('?')) return Response.json({ response_code: 4 }); // wie das echte Gerät
      const r = handle(url.pathname.replace('/YamahaExtendedControl/v1/', ''), Object.fromEntries(url.searchParams));
      return Response.json(typeof r === 'number' ? { response_code: r } : { response_code: 0, ...r });
    },
  });
  return { server, state: s, log, dlna, finishTrack };
}

if (import.meta.main) {
  const port = Number(process.env.MOCK_PORT ?? 4399);
  startMock(port, 'MOCK1', 'Living Room');
  startMock(port + 1, 'MOCK2', 'Kitchen');
  console.log(`Two simulated receivers: YAMAHA_HOST=localhost:${port},localhost:${port + 1}`);
}
