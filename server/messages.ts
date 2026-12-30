// Alle Meldungen des Servers, die in der Oberfläche landen. Fehlt eine Übersetzung, schlägt der Typecheck fehl.

export type Lang = 'en' | 'de';

const en = {
  // Meldungen des Receivers
  starting: 'The receiver is still starting up.',
  internal: 'The receiver reports an internal error.',
  unsupported: 'The receiver doesn’t support this function.',
  rejected: 'The receiver rejected this value.',
  notNow: 'That isn’t possible right now (wrong source, or the receiver is in standby).',
  timeout: 'The receiver timed out.',
  code: (code: number) => `The receiver reports error ${code}.`,
  noAnswer: (room: string) => `The receiver “${room}” isn’t responding. Is it plugged in and on the network?`,

  // Auswahl des Receivers
  noReceiver: 'No receiver found. Is it plugged in and on the same network? If it is, set YAMAHA_HOST.',
  receiverGone: 'This receiver is no longer on the network.',
  severalReceivers: (list: string) => `Several receivers found, pass "device": ${list}`,

  // Steuerung
  stale: 'The list has changed in the meantime. Please reload.',
  volumeRange: (max: number) => `The volume must be between 0 and ${max}.`,
  unknownSource: (id: string, ids: string) => `Unknown source “${id}”. Available: ${ids}`,
  notControllable: (source: string) => `Playback on ${source} can’t be controlled from here.`,
  presetsFull: 'All favourite slots are taken.',
  stationEmpty: (number: number) => `Station preset ${number} is empty.`,
  stationsFull: 'All station presets are taken.',
  radioOff: 'The radio has to be playing for that.',
  standby: 'The receiver is in standby.',
  notBrowsable: 'Only USB, Server and Net Radio can be browsed.',
  folderSlow: 'The folder is taking too long to load. Please try again.',
  notPlayable: (text: string) => `“${text}” can’t be played.`,

  // Eigene Musik
  badFormat: (name: string, formats: string) => `The receiver can’t play “${name}”. Supported formats: ${formats}.`,
  fileEmpty: 'The file is empty.',
  fileTooBig: 'The file is larger than 1 GB.',
  storageFull: 'The storage for your own music is full. Please delete something first.',
  mediaDeleted: 'This entry has already been deleted.',
  mediaGone: 'This track no longer exists.',
  listEmpty: 'The list is empty.',
  linkScheme: 'The link must start with http:// or https://.',
  linkUnknownHost: (host: string) => `The address ${host} doesn’t exist.`,
  linkLocal: 'Links to this computer itself are not allowed.',
  linkInvalid: 'That isn’t a valid link.',
  linkNoAnswer: (host: string) => `${host} isn’t responding.`,
  linkRedirects: 'The link redirects too many times.',
  linkStatus: (host: string, status: number) => `${host} responds with error ${status}.`,
  linkPlayer: (site: string, connect: string) =>
    `${site} links don’t work here. Play the song in the ${site} app and connect your phone to the receiver via ${connect}Bluetooth or AirPlay.`,
  linkHls: 'The receiver can’t play HLS streams (.m3u8). Is the station also available as MP3 or AAC?',
  playlistEmpty: 'There is no link in this playlist.',
  linkNoAudio: 'There is no music behind this link that the receiver can play. It has to be a direct link to an audio file or radio stream.',
  noDlna: 'This device doesn’t accept your own music (no DLNA).',
  dlnaFormat: 'The receiver doesn’t accept this format.',
  dlnaError: (code: string) => `The receiver won’t play this${code && ` (DLNA error ${code})`}.`,

  // Anfragen
  unexpected: 'Unexpected server error.',
  badCommand: 'Invalid command.',
  notFound: 'Not found.',
  forbidden: 'Access is limited to your home network. To use your own domain, add it to ALLOWED_HOSTS.',
};

type Messages = { [K in keyof typeof en]: (typeof en)[K] extends string ? string : (typeof en)[K] };
export type Key = keyof Messages;
export type Args<K extends Key> = Messages[K] extends (...args: infer A) => string ? A : [];

const de: Messages = {
  starting: 'Der Receiver startet gerade noch.',
  internal: 'Der Receiver meldet einen internen Fehler.',
  unsupported: 'Der Receiver kennt diese Funktion nicht.',
  rejected: 'Der Receiver lehnt diesen Wert ab.',
  notNow: 'Das geht im aktuellen Zustand nicht (falsche Quelle oder Gerät im Standby).',
  timeout: 'Zeitüberschreitung im Receiver.',
  code: (code) => `Der Receiver meldet Fehler ${code}.`,
  noAnswer: (room) => `Der Receiver „${room}“ antwortet nicht. Ist er am Strom und im Netz?`,

  noReceiver: 'Kein Receiver im Netz gefunden. Ist er eingeschaltet und im selben Netz? Sonst YAMAHA_HOST setzen.',
  receiverGone: 'Dieser Receiver ist nicht mehr im Netz.',
  severalReceivers: (list) => `Mehrere Receiver gefunden, bitte „device“ angeben: ${list}`,

  stale: 'Die Liste hat sich inzwischen geändert. Bitte neu laden.',
  volumeRange: (max) => `Lautstärke muss zwischen 0 und ${max} liegen.`,
  unknownSource: (id, ids) => `Unbekannte Quelle „${id}“. Verfügbar: ${ids}`,
  notControllable: (source) => `Die Quelle ${source} lässt sich nicht fernsteuern.`,
  presetsFull: 'Alle Favoritenplätze sind belegt.',
  stationEmpty: (number) => `Senderplatz ${number} ist leer.`,
  stationsFull: 'Alle Senderplätze sind belegt.',
  radioOff: 'Dafür muss das Radio laufen.',
  standby: 'Der Receiver ist im Standby.',
  notBrowsable: 'Durchsuchen geht nur bei USB, Server und Net Radio.',
  folderSlow: 'Der Ordner lädt zu lange. Bitte noch einmal versuchen.',
  notPlayable: (text) => `„${text}“ lässt sich nicht abspielen.`,

  badFormat: (name, formats) => `„${name}“ kann der Receiver nicht abspielen. Möglich sind ${formats}.`,
  fileEmpty: 'Die Datei ist leer.',
  fileTooBig: 'Die Datei ist größer als 1 GB.',
  storageFull: 'Der Speicher für eigene Musik ist voll. Bitte erst etwas löschen.',
  mediaDeleted: 'Dieser Eintrag ist schon gelöscht.',
  mediaGone: 'Diesen Titel gibt es nicht mehr.',
  listEmpty: 'Die Liste ist leer.',
  linkScheme: 'Der Link muss mit http:// oder https:// beginnen.',
  linkUnknownHost: (host) => `Die Adresse ${host} gibt es nicht.`,
  linkLocal: 'Links auf diesen Rechner selbst sind nicht erlaubt.',
  linkInvalid: 'Das ist kein gültiger Link.',
  linkNoAnswer: (host) => `${host} antwortet nicht.`,
  linkRedirects: 'Der Link leitet zu oft weiter.',
  linkStatus: (host, status) => `${host} antwortet mit Fehler ${status}.`,
  linkPlayer: (site, connect) =>
    `${site}-Links gehen hier nicht. Spiel das Lied in der ${site}-App ab und verbinde das Handy per ${connect}Bluetooth oder AirPlay mit der Anlage.`,
  linkHls: 'HLS-Streams (.m3u8) kann der Receiver nicht abspielen. Gibt es den Sender auch als MP3 oder AAC?',
  playlistEmpty: 'In dieser Playlist steht kein Link.',
  linkNoAudio: 'Hinter dem Link steckt keine Musik, die der Receiver abspielen kann. Nötig ist ein direkter Link auf eine Audiodatei oder einen Radiostream.',
  noDlna: 'Dieses Gerät nimmt keine eigene Musik an (kein DLNA).',
  dlnaFormat: 'Dieses Format nimmt der Receiver nicht an.',
  dlnaError: (code) => `Der Receiver spielt das nicht ab${code && ` (DLNA-Fehler ${code})`}.`,

  unexpected: 'Unerwarteter Fehler im Server.',
  badCommand: 'Ungültiger Befehl.',
  notFound: 'Nicht gefunden.',
  forbidden: 'Zugriff nur aus dem Heimnetz. Eigene Domain in ALLOWED_HOSTS eintragen.',
};

const messages: Record<Lang, Messages> = { en, de };

export function message<K extends Key>(lang: Lang, key: K, ...args: Args<K>): string {
  const m = messages[lang][key] as string | ((...args: unknown[]) => string);
  return typeof m === 'string' ? m : m(...args);
}

/** Die Oberfläche schickt ihre Sprache mit, sonst zählt die bevorzugte Sprache des Browsers. */
export function langOf(req: Request, url: URL): Lang {
  const wanted = url.searchParams.get('lang') ?? req.headers.get('accept-language') ?? '';
  return /^\s*de\b/i.test(wanted) ? 'de' : 'en';
}
