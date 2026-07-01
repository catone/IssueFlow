<div align="center">

<img src="assets/icon.png" width="120" alt="IssueFlow icon" />

# IssueFlow

**Record yourself talking through a bug or feature — get a ready-to-paste ticket.**

Screen recording → on-device transcription → Claude drafts the ticket, picks the template, and pulls the evidence screenshots. Local-first, macOS, uses your own Anthropic API key.

[⬇︎ **Download the latest DMG**](https://github.com/catone/IssueFlow/releases/latest)

macOS 13+ · Apple Silicon · GPL-3.0 · No accounts, no telemetry

</div>

---

IssueFlow is a fork of **[MyScreen](https://github.com/metztim/MyScreen)** by Tim Metz (a free, open-source screen recorder). See [Why this fork](#why-this-fork).

## Why this fork

MyScreen already solves the hard, unglamorous part: reliable macOS screen + microphone capture that streams to disk and survives a crash. Rather than rebuild that, IssueFlow repurposes it for one specific job — **turning a spoken walkthrough into a written ticket**.

So this fork:

- **adds** on-device transcription, Claude analysis, editable ticket templates, per‑ticket folders, and re‑generation from the library;
- **removes** what that job doesn't need — the camera overlay and the Dropbox share‑link feature — to keep the app focused and private.

Everything stays on your Mac except the one step you opt into: sending the transcript and a few frames to Claude to draft the ticket.

## What it does

1. **Record** your screen (full screen or a single window) with your mic while you talk through the issue.
2. Hit **Stop → Create ticket** — or right‑click any past recording in **Recordings → Generate ticket**.
3. Your narration is **transcribed on‑device** with [whisper.cpp](https://github.com/ggerganov/whisper.cpp).
4. The transcript plus a handful of sampled frames go to **Claude**, which chooses the right **template** (e.g. Bug vs. Engineering), fills each section, and selects 1–4 **evidence screenshots**.
5. You get an **editable draft** with per‑section copy buttons. Nothing is pushed anywhere — you paste it into your tracker (Linear, GitHub, Jira, …).

Each ticket is saved to its own folder next to the recording — the video, the screenshots, and the ticket as `ticket.md` + `ticket.json` — so a ticket is one self‑contained thing you can archive or delete in one go. Re‑generating an existing ticket **reuses the saved transcript and screenshots** (no re‑transcription), which makes it cheap to re‑draft or try a different model.

## Features

- **Screen or window recording** with live preview, 3‑2‑1 countdown, pause/resume, and a floating control bar.
- **Talk‑through → ticket**: on‑device transcription + Claude drafting, with evidence screenshots chosen automatically.
- **Editable templates**: ticket formats are plain Markdown you can add, edit, or remove in‑app (or in the templates folder). Claude picks the best‑fitting one.
- **Regenerate anytime**: right‑click a recording to re‑draft; reuses the stored transcript/screenshots so you can iterate or switch models.
- **Self‑contained ticket folders**: video + screenshots + `ticket.md`/`ticket.json` together.
- **Crash‑safe**: recordings stream to disk; an interrupted take is offered back on next launch.
- **Local‑first**: MP4/WebM saved to `~/Movies/IssueFlow`, no save dialogs, no backend, no account.

## How it works

| Step | Where it runs |
| --- | --- |
| Screen + mic capture, save to disk | Your Mac (Electron + ffmpeg) |
| Transcription (whisper.cpp, `base.en`) | Your Mac — audio never leaves |
| Frame sampling | Your Mac (ffmpeg) |
| Ticket drafting (template choice, sections, screenshot selection) | Anthropic API — **transcript + sampled frames only**, with your key |

The Claude call is the only thing that leaves your machine, only when you run the ticket feature, and only ever the transcript plus a few frames — surfaced in the UI so there are no surprises.

## Getting started

1. **[Download the latest DMG](https://github.com/catone/IssueFlow/releases/latest)**, open it, and drag **IssueFlow** to your Applications folder.
2. The app is ad‑hoc signed but **not notarized** by Apple (that needs a paid Developer account), so macOS blocks it on first launch with *"Apple could not verify…"*. Allow it **once**, either way:
   - **Terminal (works on every macOS version):**
     ```
     xattr -dr com.apple.quarantine "/Applications/IssueFlow.app"
     ```
     then double‑click IssueFlow.
   - **Or via Settings:** try to open it, click **Done**, then go to **System Settings → Privacy & Security**, scroll to *"IssueFlow was blocked…"* and click **Open Anyway**.

   After that it opens normally and can live in your Dock and Launchpad.

   > On **macOS 15 (Sequoia) and later, right‑click → Open no longer bypasses this** — use one of the two methods above. (An older *"IssueFlow is damaged"* message means a quarantined download of a pre‑1.0 build; the Terminal command clears that too.)
3. On first run, IssueFlow walks you through granting **Microphone** and **Screen Recording** permission. Screen Recording needs a one‑time manual toggle in System Settings (Apple removed the automatic prompt in recent macOS) and a restart — the app guides you.
4. Open the **Linear ticket** settings in the right‑hand panel and paste your **Anthropic API key** (from [console.anthropic.com](https://console.anthropic.com)). Recording works without it; drafting tickets needs it.

### Build from source

Requires Node.js, Xcode Command Line Tools, and `cmake` (to build the bundled whisper.cpp).

```bash
git clone https://github.com/catone/IssueFlow.git
cd IssueFlow
npm install
npm run setup:whisper     # builds whisper.cpp + fetches the base.en model
npm start                 # run in development
npm run dist:local        # build an unsigned installable DMG in dist/
```

## Permissions

| Permission | Why |
| --- | --- |
| **Microphone** | To capture your narration alongside the recording. |
| **Screen Recording** | To capture your screen. Granted once in System Settings; the app shows you how. |

## Privacy

- Recordings and tickets are written to your **local disk** only.
- Transcription runs **on your Mac**; your **audio and video never leave the machine**.
- The single network call is to **Anthropic**, only when you generate a ticket, sending only the transcript and a few sampled frames, authenticated with **your own API key**.
- No telemetry, no backend, no account.

## Development

Vanilla‑JS Electron app, **no build step** — UI files load via `<script>` tags (React 18 UMD, `React.createElement`). Main‑process modules handle recording, ffmpeg, transcription, and the Claude call; all are dependency‑injected and covered by fake‑driven tests.

```bash
npm test        # unit tests (recording engine, pipeline, templates, Claude call)
npm run test:ui # headless renderer smoke test
```

## Acknowledgments

- **[MyScreen](https://github.com/metztim/MyScreen)** by Tim Metz — the screen‑recording foundation this is forked from.
- **[whisper.cpp](https://github.com/ggerganov/whisper.cpp)** for on‑device transcription.
- **[ffmpeg](https://ffmpeg.org/)** for capture, conversion, and frame extraction.
- **[Anthropic Claude](https://www.anthropic.com/)** for drafting the tickets.

## License

Licensed under the **[GNU General Public License v3.0](LICENSE)**, the same license as the upstream MyScreen project. You are free to use, study, share, and modify it; derivative works must remain under GPL‑3.0.
