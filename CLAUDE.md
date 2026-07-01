# IssueFlow

Mac-only Electron app that turns a spoken screen-recording into a paste-ready ticket. A fork of [MyScreen](https://github.com/metztim/MyScreen) (the screen-recording core). Vanilla JS, **no build step** — UI files load via `<script>` tags. Don't introduce bundlers, JSX, or npm UI frameworks.

## Architecture

- `main.js` — Electron main: window, IPC, ffmpeg conversion, settings/library/permissions glue.
- `recording-engine.js` — renderer, DOM-free. **Source of truth for recording state** (idle/acquiring/recording/paused/stopping/error). Streams MediaRecorder chunks to disk via IPC. Injectable deps; tested with fakes.
- `recording-writer.js` — main process, stream-to-disk + crash-recovery sidecars.
- `settings-store.js`, `library-store.js` — settings JSON; recordings folder scan (one level deep, so per-ticket subfolders are found) + ffmpeg thumbnails.
- `transcribe.js`, `claude-ticket.js`, `ticket-pipeline.js`, `ticket-templates.js` — the talk-through ticket feature (main process):
  - `transcribe.js` spawns the bundled whisper.cpp CLI (on-device).
  - `claude-ticket.js` calls Claude (`@anthropic-ai/sdk`, structured output via `output_config.format`); the prompt + schema are built at call time from the loaded templates.
  - `ticket-templates.js` loads/seeds/saves the user-editable Markdown templates under `userData/ticket-templates/`.
  - `ticket-pipeline.js` orchestrates: extract audio → transcribe → sample frames → analyze → save a self-contained per-ticket folder (video moved in + screenshots + `ticket.md`/`ticket.json`). If a recording already has a transcript + screenshots (its sibling `ticket.json`), regeneration reuses them and only re-runs the model. All collaborators are injected for fake-driven tests.
- `ui/` — React 18 UMD (vendored in `vendor/`), all components plain `React.createElement`, IIFEs exporting to `window.*`. **Load order in `index.html` matters.**
  - `ui/controller.js` — the keystone: bridges React state ⇄ engine ⇄ electronAPI. Flow strings: `ready|picker|countdown|recording|paused|stopping|saving|saved|permissions|recovery`.
  - `ui/ticket.js` (`window.TicketSheet`) draft sheet; `ui/templates.js` (`window.TemplatesEditor`) template editor; `ui/library.js` recordings grid (right-click → Generate ticket).

## Conventions

- Recordings auto-save to the settings folder (`~/Movies/IssueFlow` default), generated filename, no save dialog. WebM saves are remuxed (duration/cues).
- Settings persist via `settings:get/set` IPC; UI persists the `PERSISTED` subset in `ui/app.js` (debounced). Keys must exist in `SETTINGS_DEFAULTS` (main.js).
- System audio: shown as unavailable on macOS; never send `systemAudio: true`.
- **New root JS files must be added to the electron-builder `files` array in `package.json` manually** — it does not glob the root. `ui/**` and `assets/**` are globbed.

## Tickets (whisper + Claude)

- **whisper.cpp** is bundled like ffmpeg: a CPU binary (`vendor/whisper/whisper-cli`) + `ggml-base.en.bin`, spawned as a child process. Both are **gitignored**; build/fetch with `npm run setup:whisper` (needs cmake). Packaged via `extraResources` → `Resources/whisper/`.
- **Claude**: `claudeModel` (default `claude-opus-4-8`) + `claudeApiKey` live in `SETTINGS_DEFAULTS` (plaintext in settings.json — single-user local app). IPC `ticket:generate` streams stage names via `ticket:progress`. Entry points: **Create ticket** on the saved sheet, and **Generate ticket** in the recordings list.
- **Privacy**: transcription is on-device; only the transcript + sampled frames go to Anthropic, only when the user runs the feature with their own key. Keep this framing in user-facing copy.

## Testing

- `npm test` — node:test with fakes (recording engine/writer, ticket pipeline, claude-ticket, templates). Keep green; injected collaborators mean no binaries/model/network are needed.
- `npm run test:ui` — boots the app headless under CDP (`--remote-debugging-port`) and drives the ticket sheet + templates editor via the `window.__ms` state hook. No TCC permissions required.

## Packaging

- `npm run dist:local` — builds an **unsigned** installable DMG (`dist/IssueFlow-<v>-arm64.dmg`, Apple Silicon). Unsigned apps need right-click → Open on first launch.
- ffmpeg must stay in `asarUnpack` and its path `.replace('app.asar', 'app.asar.unpacked')`. The native `screen_prompt.node` addon ships via `extraResources` (built by `npm run build:native`, node-gyp).

## macOS screen-recording permission

There is no system prompt for screen recording on macOS 15+. The permissions sheet triggers an in-process ScreenCaptureKit enumeration (prompts on 13/14, registers intent on 15+) AND opens the Settings pane; the user toggles the app on under Screen & System Audio Recording, then restarts. In dev the app shows as **Electron** in System Settings; the packaged app shows as **IssueFlow**.

## Gotchas

- **`backgroundThrottling: false`** on the main window is load-bearing: macOS suspends timers/rAF in occluded windows, which can freeze a recording.
- `desktopCapturer` appIcons can be empty NativeImages — `toDataURL()` then yields a truthy-but-broken data URL; guard with `isEmpty()`.
