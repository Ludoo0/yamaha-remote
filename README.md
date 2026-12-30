<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/desktop-dark.png">
  <img src="docs/screenshots/desktop-light.png" alt="Yamaha Remote: cover art, amber display, volume knob, sources and music folders" width="820">
</picture>

# Yamaha Remote

**A self-hosted web remote for Yamaha MusicCast receivers, with an MCP server so AI assistants can use it too.**

[![CI](https://github.com/Ludoo0/yamaha-remote/actions/workflows/ci.yml/badge.svg)](https://github.com/Ludoo0/yamaha-remote/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-a34e00)](LICENSE)
![Bun](https://img.shields.io/badge/Bun-1.5-17150f)
![Astro](https://img.shields.io/badge/Astro-7-17150f)

[Features](#features) · [Quick start](#quick-start) · [MCP](#use-it-from-an-ai-assistant-mcp) · [Compatible models](#compatible-models) · [Security](#security) · [Development](#development)

</div>

---

Open a page, turn the knob, pick an album. No app, no account, no cloud: the server talks directly to the receiver on your home network.

## Features

- **Finds your receiver by itself.** No IP address to configure, and it keeps working when the address changes. Several receivers? Pick one by room.
- **Now playing** with cover art, format and live updates
- **Volume knob** that only reacts to turning, so a stray tap never makes it loud
- **Browse** USB sticks, media servers and net radio folder by folder
- **Queue, recently played and favourites**
- **Your own music:** upload files or paste a link to an audio file or radio stream, and the server streams it to the receiver
- **Radio:** FM and DAB, station search and stored stations
- **Sources, sleep timer, speaker pairs A/B, shuffle and repeat**
- **MCP server** with 25 tools for AI assistants
- **Light and dark,** modelled on the silver and black versions of the hardware, for desktop and phone
- **English and German.** The interface follows your browser, and you can switch at the bottom of the page.

<div align="center">
<img src="docs/screenshots/mobile-light.png" alt="Phone view, light" width="260">
&nbsp;&nbsp;
<img src="docs/screenshots/mobile-dark.png" alt="Phone view with an open music folder, dark" width="260">
</div>

## Quick start

### Download and run

1. Get the file for your system from the [latest release](https://github.com/Ludoo0/yamaha-remote/releases/latest):

   | System | File |
   | --- | --- |
   | Windows | `yamaha-remote-windows-x64.exe` |
   | macOS, Apple Silicon | `yamaha-remote-macos-arm64.tar.gz` |
   | macOS, Intel | `yamaha-remote-macos-x64.tar.gz` |
   | Linux | `yamaha-remote-linux-x64.tar.gz` |
   | Linux, ARM 64-bit (Raspberry Pi) | `yamaha-remote-linux-arm64.tar.gz` |

2. Unpack it (not needed on Windows) and start it.
3. Your browser opens with the remote. The window also shows the address for your phone.

Nothing gets installed. The remote runs for as long as the window stays open.

<details>
<summary><b>Your system warns about the file?</b></summary>

The files are not signed with a paid developer certificate, so Windows and macOS warn on first start. You can compare the file with `SHA256SUMS.txt` in the release.

- **Windows:** *More info* → *Run anyway*. Allow access for private networks when the firewall asks, otherwise the receiver won't be found.
- **macOS:** try to open it once, then *System Settings → Privacy & Security → Open Anyway*. Or in the terminal: `xattr -d com.apple.quarantine yamaha-remote`

</details>

Options: `--port 8080`, `--no-open` (don't open the browser), `--help`.

### Docker (Linux)

For a home server or Raspberry Pi that is always on:

```sh
docker run -d --name yamaha-remote --network host --restart unless-stopped \
  -v yamaha-remote-music:/data ghcr.io/ludoo0/yamaha-remote:latest
```

Then open `http://<your-machine>:4320`. There is also a [docker-compose.yml](docker-compose.yml).

On Windows and macOS, use the download instead: Docker Desktop usually blocks the network discovery.

### From source

With [Bun](https://bun.sh):

```sh
git clone https://github.com/Ludoo0/yamaha-remote.git
cd yamaha-remote
bun install && bun run build && bun run start
```

## Configuration

Everything is optional. Set these as environment variables, or copy `.env.example` to `.env` next to the program.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `4320` | Port of the web interface and MCP server |
| `YAMAHA_HOST` | *(discovery)* | Fixed receiver address(es), comma-separated. Turns discovery off. |
| `DATA_DIR` | see below | Folder for uploaded music |
| `MEDIA_MAX_GB` | `10` | Space for uploaded music |
| `PUBLIC_URL` | *(detected)* | Address at which the receiver reaches this server, e.g. `http://192.0.2.10:4320` |
| `ALLOWED_HOSTS` | | Your own domain name(s), comma-separated, if you use a reverse proxy |

<details>
<summary><b>No receiver found?</b></summary>

- The receiver must be plugged in and on the same network. Guest Wi-Fi and VLANs usually block discovery.
- For control from standby, enable *Network Standby* on the receiver.
- A firewall on your machine may drop the replies.
- As a last resort, set `YAMAHA_HOST` to the address shown in the receiver's network settings.

</details>

## Your own music

Open the tab *My music*, drop in files or paste a link, and click a title. The titles after it follow automatically. The receiver fetches the sound from this server, so the server has to keep running while it plays.

| | |
| --- | --- |
| **Formats** | MP3, FLAC, M4A, AAC, WAV, AIFF, DSF, DFF, WMA, as far as your model supports them. Not OGG or Opus. |
| **Links** | Direct links to audio files and radio streams, also `.m3u` and `.pls`. Not HLS (`.m3u8`) and not web pages such as YouTube or Spotify. |
| **Limits** | 1 GB per file, 10 GB in total (`MEDIA_MAX_GB`) |
| **Stored in** | Docker: `/data`. Windows: `%LOCALAPPDATA%\yamaha-remote`. macOS: `~/Library/Application Support/yamaha-remote`. Linux: `~/.local/share/yamaha-remote`. From source: `data/`. |

Everyone on your network can play, add and delete this music. Only upload what you are allowed to use.

If a title doesn't start, a firewall is usually blocking the receiver from reaching port 4320 on this machine.

## Use it from an AI assistant (MCP)

The MCP endpoint (Streamable HTTP) is `http://<your-machine>:4320/mcp`. For Claude Code:

```sh
claude mcp add --transport http --scope user yamaha http://localhost:4320/mcp
```

Then ask for things like *"play something from the USB stick, but quietly"*.

| Area | Tools |
| --- | --- |
| Receiver | `yamaha_list_devices` `yamaha_get_status` `yamaha_set_power` `yamaha_select_source` `yamaha_set_speakers` `yamaha_set_sleep_timer` |
| Sound | `yamaha_set_volume` `yamaha_set_mute` |
| Playback | `yamaha_playback` `yamaha_set_play_mode` `yamaha_get_queue` `yamaha_play_queue_item` |
| Music | `yamaha_browse` `yamaha_open_item` `yamaha_browse_back` `yamaha_list_recent` `yamaha_play_recent` `yamaha_list_presets` `yamaha_play_preset` |
| Own music | `yamaha_list_media` `yamaha_play_media` `yamaha_add_link` |
| Radio | `yamaha_tune_fm` `yamaha_list_radio_presets` `yamaha_play_radio_preset` |

Two safeguards: one call can raise the volume by at most 15 of 161 steps, and with several receivers the assistant has to say which one it means.

## Compatible models

Yamaha Remote uses the *Yamaha Extended Control* API of the current MusicCast generation (2015 and later).

| Status | Models |
| --- | --- |
| ✅ **Tested** | R-N803D |
| 🟡 **Should work, not tested** | All other MusicCast models below |

Features a model doesn't have, such as DAB or speaker pairs, are hidden. **Got one of these running, or not?** Please [open a model report](https://github.com/Ludoo0/yamaha-remote/issues/new?template=model_report.yml).

<details>
<summary><b>MusicCast models according to Yamaha</b></summary>

| Type | Models |
| --- | --- |
| Hi-Fi | R-N2000A, R-N1000A, R-N800A, R-N600A, R-N803, **R-N803D**, R-N602, R-N402, R-N402D, R-N303, R-N303D, TT-N503, NP-S303, CD-NT670, CD-NT670D, NX-N500 |
| AV receivers, RX-A | RX-A2A, A4A, A6A, A8A, A550, A660, A670, A680, A750, A760, A770, A780, A850, A860, A870, A880, A1050, A1060, A1070, A1080, A2050, A2060, A2070, A2080, A3050, A3060, A3070, A3080 |
| AV receivers, RX-V | RX-V4A, V6A, V479, V481, V481D, V483, V485, V579, V581, V583, V585, V679, V681, V683, V685, V779, V781, V1079, V1081, V1083, V1085, V2079, V2081, V2083, V2085, V3079, V3081, V3083, V3085 |
| AV receivers, other | CX-A5100, CX-A5200, RX-AS710, RX-AS710D, RX-D485, RX-S601, RX-S601D, RX-S602, TSR-400, TSR-700, TSR-5790, TSR-5810, TSR-5830, TSR-7790, TSR-7810, TSR-7850, HTR-4068, HTR-4069, HTR-4071, HTR-4072, HTR-5069, HTR-5071, HTR-5072, HTR-6068, HTR-6072 |
| Speakers | MusicCast 20 (WX-021), MusicCast 50 (WX-051), MusicCast 200 (TSX-N237, TSX-N237D), WX-010, WX-030 |
| Sound bars | True X Surround 90A, SR-X90A, YAS-306, YAS-408, YAS-706, YSP-1600, YSP-2700, YSP-5600, SRT-1500, ATS-4080, YMS-4080 |
| Other | WXA-50, WXC-50, WXAD-10, CRX-N470, CRX-N470D, ISX-18, ISX-18D, ISX-80, XDA-QS5400 |

Source: Yamaha's [MusicCast Products Compatibility](https://fi.yamaha.com/en/download/files/2916045/) (PDF, December 2025). Newer models may be missing.

</details>

**Not supported:** the older MusicCAST and MusicCAST2 systems (2003 and 2009), zones 2 to 4 of AV receivers, sound programs, and linking rooms.

## Security

There is **no login**. Like the receiver itself, everyone on your home network can control it.

- **Don't expose it to the internet** without your own authentication in front of it.
- The server opens links people add. It refuses addresses on its own machine, but allows your home network, so a NAS works.
- Requests from other websites are rejected, and unknown host names are blocked to prevent DNS rebinding.

See [SECURITY.md](SECURITY.md) for reporting a vulnerability.

## Development

```sh
bun install
bun run mock                                                 # two simulated receivers
YAMAHA_HOST=localhost:4399,localhost:4400 bun run dev        # in a second terminal
```

The interface runs on `http://localhost:4321`, the server on port 4320. `bun run test` and `bun run typecheck` check everything against simulated receivers, so nobody's music gets interrupted.

```
Browser ──HTTP + SSE──┐
                      ├── Bun server ──Yamaha Extended Control──▶ Receiver(s)
AI assistant ──MCP────┘
```

| Path | Contents |
| --- | --- |
| `server/devices.ts` | Discovery (SSDP) and choosing a receiver |
| `server/yamaha.ts` | Client for the Yamaha Extended Control API |
| `server/media.ts` | Uploaded files and links |
| `server/renderer.ts` | Playing them on the receiver (DLNA) |
| `server/mcp.ts` | MCP tools |
| `server/app.ts` | HTTP server, live status, access checks |
| `server/messages.ts` | Error messages in all languages |
| `server/standalone.ts` | Start of the downloadable executable |
| `scripts/` | Building and testing the executables |
| `src/` | Interface (Astro and plain TypeScript), its texts are in `src/texts.ts` |
| `tests/` | Tests and the simulated receiver |

### Releasing

1. Raise `version` in `package.json` and push.
2. Publish a GitHub release with the matching tag, for example `v0.2.0`.

The [release workflow](.github/workflows/release.yml) then builds the executables, starts each one on its own system as a test and attaches them to the release. It also publishes the Docker image for x64 and ARM to GHCR.

Contributions are welcome, see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)

This is an independent project, not affiliated with or endorsed by Yamaha. Yamaha and MusicCast are trademarks of Yamaha Corporation. The artists and albums in the screenshots are made up.
