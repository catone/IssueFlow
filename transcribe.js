/* MyScreen — local speech-to-text via a bundled whisper.cpp CLI.

   Mirrors the ffmpeg-static pattern: a self-contained binary is spawned as a
   child process (no native node addon, so no Electron ABI concerns). The audio
   never leaves the machine. Given a 16 kHz mono WAV it returns timestamped
   segments: [{ start, end, text }] in seconds.

   Pure JSON parsing is split out (parseWhisperJson) so it is unit-testable
   without spawning the binary, matching the repo's fake-driven test style. */
const { spawn } = require('child_process');
const fs = require('fs').promises;
const os = require('os');
const path = require('path');

// whisper.cpp -oj writes { transcription: [{ offsets: {from,to}(ms), text }] }.
function parseWhisperJson(json) {
  const segs = (json && json.transcription) || [];
  return segs
    .map((s) => {
      const off = s.offsets || {};
      return {
        start: (Number(off.from) || 0) / 1000,
        end: (Number(off.to) || 0) / 1000,
        text: String(s.text || '').trim(),
      };
    })
    .filter((s) => s.text && s.text !== '[BLANK_AUDIO]');
}

// Join segments into a single transcript string with [mm:ss] markers, the form
// fed to the model so it can map "this button here" to a moment in time.
function segmentsToMarkedTranscript(segments) {
  const stamp = (sec) => {
    const s = Math.max(0, Math.floor(sec));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };
  return segments.map((s) => `[${stamp(s.start)}] ${s.text}`).join('\n');
}

// Resolve the bundled binary + model. Packaged builds ship them via
// extraResources (Resources/whisper/...); dev runs use vendor/whisper/.
function defaultWhisperPaths(app) {
  const base = app && app.isPackaged
    ? path.join(process.resourcesPath, 'whisper')
    : path.join(__dirname, 'vendor', 'whisper');
  return {
    whisperBin: path.join(base, 'whisper-cli'),
    modelPath: path.join(base, 'ggml-base.en.bin'),
  };
}

async function transcribe({
  wavPath,
  whisperBin,
  modelPath,
  language = 'en',
  threads,
  spawnFn = spawn,
  registerChild,
}) {
  if (!wavPath || !whisperBin || !modelPath) {
    throw new Error('transcribe: wavPath, whisperBin and modelPath are required.');
  }
  const outPrefix = path.join(
    os.tmpdir(),
    `myscreen-whisper-${process.pid}-${Date.now()}`
  );
  const args = [
    '-m', modelPath,
    '-f', wavPath,
    '-l', language,
    '-oj',                  // JSON output with millisecond offsets
    '-of', outPrefix,       // -> <outPrefix>.json
    '-nt',                  // no timestamps printed to stdout (JSON still has them)
  ];
  if (threads) args.push('-t', String(threads));

  await new Promise((resolve, reject) => {
    const proc = spawnFn(whisperBin, args);
    if (registerChild) registerChild(proc);
    let stderr = '';
    if (proc.stderr) proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('error', (err) =>
      reject(new Error(`Could not run the transcriber: ${err.message}`)));
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Transcription failed (exit ${code}). ${stderr.slice(-300)}`));
    });
  });

  const jsonPath = `${outPrefix}.json`;
  let raw;
  try {
    raw = await fs.readFile(jsonPath, 'utf8');
  } catch {
    throw new Error('Transcription produced no output.');
  }
  await fs.unlink(jsonPath).catch(() => {});
  return parseWhisperJson(JSON.parse(raw));
}

module.exports = {
  transcribe,
  parseWhisperJson,
  segmentsToMarkedTranscript,
  defaultWhisperPaths,
};
