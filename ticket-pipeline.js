/* MyScreen — ticket pipeline: a saved recording in, a Linear ticket draft out.

   Stages (each emits a progress event):
     1. extract a 16 kHz mono WAV from the MP4 (ffmpeg)            -> 'transcribing'
     2. transcribe locally (whisper.cpp)                          -> 'extracting-frames'
     3. sample candidate frames from the video (ffmpeg)           -> 'analyzing'
     4. ask Claude to classify + fill the ticket and pick frames  -> 'saving'
     5. save the chosen frames as full-res PNGs next to the file  -> 'done'

   Everything except step 4 stays on-device. All collaborators (ffmpeg path,
   transcriber, analyzer, spawn) are injected so the orchestration is testable
   with fakes, matching the repo's engine/writer tests. */
const { spawn } = require('child_process');
const fs = require('fs').promises;
const os = require('os');
const path = require('path');

const { transcribe, segmentsToMarkedTranscript } = require('./transcribe');
const { analyzeTicket, renderTicket } = require('./claude-ticket');

function stamp(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function runFfmpeg(ffmpegPath, args, { spawnFn, registerChild } = {}) {
  return new Promise((resolve, reject) => {
    const proc = (spawnFn || spawn)(ffmpegPath, args);
    if (registerChild) registerChild(proc);
    let stderr = '';
    if (proc.stderr) proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('error', (err) => reject(new Error(`ffmpeg failed to start: ${err.message}`)));
    proc.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-300)}`)));
  });
}

// 16 kHz mono PCM WAV — what whisper.cpp expects.
async function extractAudio(ffmpegPath, videoPath, wavPath, opts) {
  await runFfmpeg(ffmpegPath, [
    '-y', '-i', videoPath, '-vn', '-ac', '1', '-ar', '16000',
    '-c:a', 'pcm_s16le', wavPath,
  ], opts);
}

// Sample one frame every `intervalSec`, downscaled to <= maxWidth, as JPEGs.
// Returns [{ index, file, timeSec }]. Frame i lands near i*interval.
async function extractCandidateFrames(ffmpegPath, videoPath, outDir, intervalSec, maxWidth, opts) {
  await fs.mkdir(outDir, { recursive: true });
  const pattern = path.join(outDir, 'frame_%04d.jpg');
  const vf = `fps=1/${intervalSec},scale='min(${maxWidth},iw)':-2`;
  await runFfmpeg(ffmpegPath, [
    '-y', '-i', videoPath, '-vf', vf, '-qscale:v', '4', pattern,
  ], opts);
  const files = (await fs.readdir(outDir)).filter((f) => /\.jpg$/.test(f)).sort();
  return files.map((f, i) => ({
    index: i,
    file: path.join(outDir, f),
    timeSec: Math.round(i * intervalSec + intervalSec / 2),
  }));
}

// Re-extract a single frame at full resolution at `timeSec` as a PNG.
async function saveFullFrame(ffmpegPath, videoPath, timeSec, destPath, opts) {
  await runFfmpeg(ffmpegPath, [
    '-y', '-ss', String(Math.max(0, timeSec)), '-i', videoPath,
    '-frames:v', '1', '-q:v', '2', destPath,
  ], opts);
}

async function fileToBase64(file) {
  const buf = await fs.readFile(file);
  return buf.toString('base64');
}

async function generateTicket({
  videoPath,
  apiKey,
  model,
  templates = [],
  ffmpegPath,
  whisperBin,
  modelPath,
  // injectable collaborators (defaults are the real ones)
  transcribeFn = transcribe,
  analyzeFn = analyzeTicket,
  spawnFn = spawn,
  registerChild,
  onProgress = () => {},
  // tuning
  maxFrames = 16,
  frameMaxWidth = 1024,
  // when true, reuse an existing transcript + screenshots if the recording
  // already has them (regeneration); when false, always run the full pipeline.
  reuseExisting = true,
}) {
  if (!videoPath) throw new Error('No recording to analyze.');
  if (!templates.length) throw new Error('No ticket templates are available.');

  const childOpts = { spawnFn, registerChild };

  // Fast path — regeneration. If this recording already carries a transcript and
  // screenshots from a previous run (its sibling ticket.json), reuse them and
  // only re-run the model: no ffmpeg, no whisper, no re-extraction, no folder
  // move. This is what "Generate ticket" uses to re-draft (e.g. a new model)
  // without redoing the expensive on-device work.
  if (reuseExisting) {
    const existing = await loadExistingTicketData(videoPath);
    if (existing) {
      return regenerateFromExisting({ existing, videoPath, apiKey, model, templates, analyzeFn, onProgress });
    }
  }

  if (!ffmpegPath) throw new Error('ffmpeg path is required.');
  const work = path.join(os.tmpdir(), `myscreen-ticket-${process.pid}-${Date.now()}`);
  await fs.mkdir(work, { recursive: true });
  const cleanup = async () => { await fs.rm(work, { recursive: true, force: true }).catch(() => {}); };

  try {
    // 1 + 2: audio -> transcript. A recording with no audio still proceeds.
    onProgress('transcribing');
    let segments = [];
    try {
      const wavPath = path.join(work, 'audio.wav');
      await extractAudio(ffmpegPath, videoPath, wavPath, childOpts);
      segments = await transcribeFn({ wavPath, whisperBin, modelPath, registerChild });
    } catch (err) {
      // No usable audio track — carry on with frames only.
      segments = [];
    }
    const transcript = segmentsToMarkedTranscript(segments);
    const durationSec = segments.length ? segments[segments.length - 1].end : 0;

    // 3: candidate frames. Pick an interval that keeps the count under the cap.
    onProgress('extracting-frames');
    const intervalSec = Math.max(2, Math.ceil((durationSec || maxFrames * 2) / maxFrames));
    let frames = await extractCandidateFrames(
      ffmpegPath, videoPath, path.join(work, 'frames'), intervalSec, frameMaxWidth, childOpts
    );
    if (frames.length > maxFrames) {
      // Even-spread down to the cap so we still cover the whole recording.
      const step = frames.length / maxFrames;
      const picked = [];
      for (let i = 0; i < maxFrames; i++) picked.push(frames[Math.floor(i * step)]);
      frames = picked.map((f, i) => ({ ...f, index: i }));
    }

    const framePayload = await Promise.all(
      frames.map(async (f) => ({
        index: f.index,
        timeLabel: stamp(f.timeSec),
        mediaType: 'image/jpeg',
        dataBase64: await fileToBase64(f.file),
      }))
    );

    // 4: Claude analysis -> structured ticket.
    onProgress('analyzing');
    const result = await analyzeFn({ transcript, frames: framePayload, apiKey, model, templates });
    const ticket = renderTicket(result, templates);

    // 5: build a self-contained folder for this ticket — the saved screenshots,
    // the ticket text (Markdown + JSON), and the recording itself, all together
    // so the whole thing can be deleted in one go later.
    onProgress('saving');
    const parentDir = path.dirname(videoPath);
    const folderBase = sanitizeName(ticket.titleText) || sanitizeName(path.basename(videoPath).replace(/\.[^.]+$/, '')) || 'ticket';
    const ticketDir = await uniqueDir(parentDir, folderBase);

    const chosen = (result.selectedFrameIndices || [])
      .map((i) => frames.find((f) => f.index === i))
      .filter(Boolean);
    const screenshots = [];
    for (let i = 0; i < chosen.length; i++) {
      const name = `screenshot ${i + 1}.png`;
      const destPath = path.join(ticketDir, name);
      try {
        await saveFullFrame(ffmpegPath, videoPath, chosen[i].timeSec, destPath, childOpts);
        screenshots.push({ path: destPath, name, timeLabel: stamp(chosen[i].timeSec) });
      } catch { /* skip a frame that fails to render */ }
    }

    // Move the recording into the ticket folder. If the move fails (e.g. the
    // file is locked), keep the original location rather than losing the video.
    let finalVideoPath = videoPath;
    try {
      const movedPath = path.join(ticketDir, path.basename(videoPath));
      await moveFile(videoPath, movedPath);
      finalVideoPath = movedPath;
    } catch { /* leave the recording where it is */ }

    // Write the ticket text. Markdown for pasting/reading; JSON for re-use.
    const mdPath = path.join(ticketDir, 'ticket.md');
    const jsonPath = path.join(ticketDir, 'ticket.json');
    await fs.writeFile(mdPath, buildMarkdown(ticket, screenshots), 'utf8').catch(() => {});
    await fs.writeFile(jsonPath, JSON.stringify({
      templateName: ticket.templateName,
      title: ticket.titleText,
      sections: ticket.sections,
      metaNote: ticket.metaNote,
      screenshots: screenshots.map((s) => ({ name: s.name, timeLabel: s.timeLabel })),
      video: path.basename(finalVideoPath),
      transcript,
    }, null, 2), 'utf8').catch(() => {});

    onProgress('done');
    return {
      templateName: ticket.templateName,
      titleText: ticket.titleText,
      sections: ticket.sections,
      full: ticket.full,
      metaNote: ticket.metaNote,
      screenshots,
      transcript,
      ticketDir,
      videoPath: finalVideoPath,
      files: { markdown: mdPath, json: jsonPath },
    };
  } finally {
    await cleanup();
  }
}

// --- regeneration (reuse an existing transcript + screenshots) --------------

// If `videoPath` lives in a ticket folder that already has a transcript and
// screenshots (its ticket.json + PNGs), return them so we can re-draft without
// re-transcribing or re-extracting. Returns null when either is missing — the
// caller then runs the full pipeline. Tolerates the older screenshots-as-string
// JSON shape as well as the newer {name,timeLabel} objects.
async function loadExistingTicketData(videoPath) {
  const dir = path.dirname(videoPath);
  let data;
  try {
    data = JSON.parse(await fs.readFile(path.join(dir, 'ticket.json'), 'utf8'));
  } catch {
    return null;
  }
  const transcript = typeof data.transcript === 'string' ? data.transcript : '';
  const rawShots = Array.isArray(data.screenshots) ? data.screenshots : [];
  const frames = [];
  for (const s of rawShots) {
    const name = typeof s === 'string' ? s : (s && s.name);
    if (!name) continue;
    const file = path.join(dir, name);
    try { await fs.access(file); } catch { continue; } // screenshot deleted — skip it
    const timeLabel = (s && typeof s === 'object' && s.timeLabel) ? s.timeLabel : '';
    frames.push({ index: frames.length, file, timeLabel });
  }
  // Reuse only when BOTH a transcript and at least one screenshot survive.
  if (!transcript.trim() || !frames.length) return null;
  return { ticketDir: dir, transcript, frames };
}

// Re-draft in place from a reused transcript + screenshots: analyze, render,
// and overwrite ticket.md / ticket.json. No ffmpeg, no move, no new folder.
async function regenerateFromExisting({ existing, videoPath, apiKey, model, templates, analyzeFn, onProgress }) {
  onProgress('analyzing');
  const framePayload = await Promise.all(existing.frames.map(async (f) => ({
    index: f.index,
    timeLabel: f.timeLabel,
    mediaType: 'image/png',
    dataBase64: await fileToBase64(f.file),
  })));
  const result = await analyzeFn({ transcript: existing.transcript, frames: framePayload, apiKey, model, templates });
  const ticket = renderTicket(result, templates);

  onProgress('saving');
  const chosen = (result.selectedFrameIndices || [])
    .map((i) => existing.frames.find((f) => f.index === i))
    .filter(Boolean);
  const shown = (chosen.length ? chosen : existing.frames)
    .map((f) => ({ path: f.file, name: path.basename(f.file), timeLabel: f.timeLabel }));

  const mdPath = path.join(existing.ticketDir, 'ticket.md');
  const jsonPath = path.join(existing.ticketDir, 'ticket.json');
  await fs.writeFile(mdPath, buildMarkdown(ticket, shown), 'utf8').catch(() => {});
  await fs.writeFile(jsonPath, JSON.stringify({
    templateName: ticket.templateName,
    title: ticket.titleText,
    sections: ticket.sections,
    metaNote: ticket.metaNote,
    // Keep the full screenshot pool so future regenerations still have candidates.
    screenshots: existing.frames.map((f) => ({ name: path.basename(f.file), timeLabel: f.timeLabel })),
    video: path.basename(videoPath),
    transcript: existing.transcript,
  }, null, 2), 'utf8').catch(() => {});

  onProgress('done');
  return {
    templateName: ticket.templateName,
    titleText: ticket.titleText,
    sections: ticket.sections,
    full: ticket.full,
    metaNote: ticket.metaNote,
    screenshots: shown,
    transcript: existing.transcript,
    ticketDir: existing.ticketDir,
    videoPath,
    files: { markdown: mdPath, json: jsonPath },
    reused: true,
  };
}

// --- per-ticket folder helpers ---------------------------------------------

// Make a filesystem-safe folder name from the ticket title.
function sanitizeName(s) {
  return String(s || '')
    .replace(/[\/\\:*?"<>|]+/g, '-')   // illegal path chars
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.\s]+$/, '')             // no trailing dots/spaces (macOS/Win)
    .slice(0, 80)
    .trim();
}

// Create a new directory under `parent`, appending a counter on collision.
async function uniqueDir(parent, base) {
  for (let i = 0; i < 1000; i++) {
    const name = i === 0 ? base : `${base} (${i + 1})`;
    const dir = path.join(parent, name);
    try {
      await fs.mkdir(dir, { recursive: false });
      return dir;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
  // Extremely unlikely; fall back to a timestamped name.
  const dir = path.join(parent, `${base}-${Date.now()}`);
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

// Move a file, copying across volumes if rename can't.
async function moveFile(src, dest) {
  try {
    await fs.rename(src, dest);
  } catch (err) {
    if (err.code === 'EXDEV') {
      await fs.copyFile(src, dest);
      await fs.unlink(src).catch(() => {});
    } else {
      throw err;
    }
  }
}

// Assemble the paste-ready Markdown file written into the ticket folder.
function buildMarkdown(ticket, screenshots) {
  let md = ticket.full;
  if (ticket.metaNote) md += `\n\n---\n${ticket.metaNote}`;
  if (screenshots && screenshots.length) {
    md += '\n\nScreenshots\n' + screenshots.map((s) => `- ${s.name} (${s.timeLabel})`).join('\n');
  }
  md += '\n\n_Definition of Done is left as the Linear template default._\n';
  return md;
}

module.exports = {
  generateTicket,
  // exported for unit tests
  extractCandidateFrames,
  extractAudio,
  saveFullFrame,
  runFfmpeg,
};
