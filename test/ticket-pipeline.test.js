/* Orchestration tests for ticket-pipeline.js. ffmpeg is faked at the spawn
   layer (writing the files each invocation would produce); transcribe + analyze
   are injected. No binaries, model, or network needed. */
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { generateTicket } = require('../ticket-pipeline');

const BUG = {
  id: 'bug', name: 'General Engineering Bug Ticket', titlePrefix: 'BUG: ',
  metaNote: 'Suggested in Linear — Priority "Urgent", label "BUG".', whenToUse: 'broken',
  sections: [
    { heading: 'Description of issue', guidance: 'x' },
    { heading: 'Steps to replicate (include any media)', guidance: 'numbered' },
    { heading: 'Desired Behavior (Acceptance Criteria):', guidance: 'checkbox' },
  ],
};
const ENG = {
  id: 'engineering', name: 'General Engineering Ticket', titlePrefix: '',
  metaNote: 'General Engineering Ticket.', whenToUse: 'new',
  sections: [
    { heading: 'User story/description', guidance: 'x' },
    { heading: 'External References', guidance: 'links' },
    { heading: 'Acceptance Criteria:', guidance: 'checkbox' },
  ],
};
const TEMPLATES = [BUG, ENG];

// A fake ffmpeg: inspect args, create the output file(s) that invocation makes.
function makeFakeFfmpeg({ frameCount }) {
  const calls = [];
  const spawnFn = (bin, args) => {
    calls.push(args);
    const proc = new EventEmitter();
    proc.stderr = new EventEmitter();
    const out = args[args.length - 1];
    try {
      if (args.includes('-vn')) {
        fs.writeFileSync(out, 'WAV'); // audio extraction
      } else if (out.includes('frame_%04d.jpg')) {
        const dir = path.dirname(out);
        fs.mkdirSync(dir, { recursive: true });
        for (let i = 1; i <= frameCount; i++) {
          fs.writeFileSync(path.join(dir, `frame_${String(i).padStart(4, '0')}.jpg`), `jpg${i}`);
        }
      } else if (out.endsWith('.png')) {
        fs.writeFileSync(out, 'PNG'); // full-res selected frame
      }
    } catch { /* ignore */ }
    setImmediate(() => proc.emit('close', 0));
    return proc;
  };
  return { spawnFn, calls };
}

test('generateTicket runs the stages, makes a ticket folder, moves the video, saves PNGs + text', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mst-'));
  const videoPath = path.join(tmp, 'My Recording.mp4');
  fs.writeFileSync(videoPath, 'MP4');

  const { spawnFn } = makeFakeFfmpeg({ frameCount: 5 });
  const progress = [];
  let analyzeArgs = null;

  const out = await generateTicket({
    videoPath,
    apiKey: 'k',
    templates: TEMPLATES,
    ffmpegPath: '/fake/ffmpeg',
    whisperBin: '/fake/whisper',
    modelPath: '/fake/model',
    spawnFn,
    onProgress: (s) => progress.push(s),
    transcribeFn: async () => [
      { start: 0, end: 2, text: 'There is a bug.' },
      { start: 2, end: 4, text: 'Export throws 500.' },
    ],
    analyzeFn: async (a) => {
      analyzeArgs = a;
      return {
        templateName: 'General Engineering Bug Ticket',
        title: 'Export 500',
        sections: [
          { heading: 'Description of issue', content: 'Export errors on empty range.' },
          { heading: 'Steps to replicate (include any media)', content: '1. Open reports\n2. Click export' },
          { heading: 'Desired Behavior (Acceptance Criteria):', content: '- [ ] Shows validation message' },
        ],
        selectedFrameIndices: [0, 2],
      };
    },
  });

  // progress sequence
  assert.deepStrictEqual(progress, ['transcribing', 'extracting-frames', 'analyzing', 'saving', 'done']);
  // templates + transcript handed to the analyzer
  assert.strictEqual(analyzeArgs.templates.length, 2);
  assert.match(analyzeArgs.transcript, /\[00:00\] There is a bug\./);
  assert.strictEqual(analyzeArgs.frames.length, 5);

  // a self-contained ticket folder was created under the recording's folder
  assert.ok(out.ticketDir && fs.statSync(out.ticketDir).isDirectory());
  assert.strictEqual(path.dirname(out.ticketDir), tmp);

  // two screenshots saved inside the ticket folder
  assert.strictEqual(out.screenshots.length, 2);
  assert.ok(fs.existsSync(out.screenshots[0].path));
  assert.match(out.screenshots[0].path, /screenshot 1\.png$/);
  assert.match(out.screenshots[1].path, /screenshot 2\.png$/);
  assert.strictEqual(path.dirname(out.screenshots[0].path), out.ticketDir);

  // the recording was MOVED into the ticket folder
  assert.strictEqual(path.dirname(out.videoPath), out.ticketDir);
  assert.ok(fs.existsSync(out.videoPath));
  assert.ok(!fs.existsSync(videoPath)); // original location is empty now

  // ticket.md + ticket.json written into the folder
  assert.ok(fs.existsSync(path.join(out.ticketDir, 'ticket.md')));
  assert.ok(fs.existsSync(path.join(out.ticketDir, 'ticket.json')));
  const json = JSON.parse(fs.readFileSync(path.join(out.ticketDir, 'ticket.json'), 'utf8'));
  assert.strictEqual(json.templateName, 'General Engineering Bug Ticket');

  // rendered ticket
  assert.strictEqual(out.templateName, 'General Engineering Bug Ticket');
  assert.strictEqual(out.titleText, 'BUG: Export 500');
  assert.match(out.full, /1\. Open reports/);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('generateTicket proceeds with no transcript when audio extraction fails', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mst-'));
  const videoPath = path.join(tmp, 'clip.mp4');
  fs.writeFileSync(videoPath, 'MP4');

  // ffmpeg that fails the audio step but succeeds for frames/png
  const spawnFn = (bin, args) => {
    const proc = new EventEmitter();
    proc.stderr = new EventEmitter();
    const out = args[args.length - 1];
    if (args.includes('-vn')) {
      setImmediate(() => { proc.stderr.emit('data', Buffer.from('no audio')); proc.emit('close', 1); });
      return proc;
    }
    if (out.includes('frame_%04d.jpg')) {
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(path.join(path.dirname(out), 'frame_0001.jpg'), 'jpg');
    }
    setImmediate(() => proc.emit('close', 0));
    return proc;
  };

  let seenTranscript = 'unset';
  const out = await generateTicket({
    videoPath, apiKey: 'k', templates: TEMPLATES, ffmpegPath: 'f', whisperBin: 'w', modelPath: 'm', spawnFn,
    transcribeFn: async () => { throw new Error('should not be called'); },
    analyzeFn: async (a) => {
      seenTranscript = a.transcript;
      return {
        templateName: 'General Engineering Ticket',
        title: 'x',
        sections: [
          { heading: 'User story/description', content: 'y' },
          { heading: 'External References', content: 'N/A' },
          { heading: 'Acceptance Criteria:', content: '- [ ] z' },
        ],
        selectedFrameIndices: [],
      };
    },
  });

  assert.strictEqual(seenTranscript, ''); // empty transcript, pipeline still completed
  assert.strictEqual(out.templateName, 'General Engineering Ticket');
  assert.strictEqual(out.screenshots.length, 0);
  // still made a folder and moved the recording in
  assert.strictEqual(path.dirname(out.videoPath), out.ticketDir);
  assert.ok(fs.existsSync(out.videoPath));

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('generateTicket reuses an existing transcript + screenshots (regeneration) — no ffmpeg, no move', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mst-'));
  const dir = path.join(tmp, 'BUG- Export 500'); // a prior ticket folder
  fs.mkdirSync(dir, { recursive: true });
  const videoPath = path.join(dir, 'clip.mp4');
  fs.writeFileSync(videoPath, 'MP4');
  fs.writeFileSync(path.join(dir, 'screenshot 1.png'), 'PNG1');
  fs.writeFileSync(path.join(dir, 'screenshot 2.png'), 'PNG2');
  fs.writeFileSync(path.join(dir, 'ticket.json'), JSON.stringify({
    templateName: 'General Engineering Bug Ticket', title: 'Export 500', sections: [], metaNote: '',
    screenshots: [{ name: 'screenshot 1.png', timeLabel: '00:03' }, { name: 'screenshot 2.png', timeLabel: '00:07' }],
    video: 'clip.mp4',
    transcript: '[00:00] Export throws a 500.',
  }));

  const progress = [];
  let analyzeArgs = null;
  const out = await generateTicket({
    videoPath, apiKey: 'k', templates: TEMPLATES, ffmpegPath: '/fake/ffmpeg', whisperBin: 'w', modelPath: 'm',
    spawnFn: () => { throw new Error('ffmpeg must not run on reuse'); },
    transcribeFn: async () => { throw new Error('transcribe must not run on reuse'); },
    onProgress: (s) => progress.push(s),
    analyzeFn: async (a) => {
      analyzeArgs = a;
      return {
        templateName: 'General Engineering Bug Ticket', title: 'Export 500',
        sections: [
          { heading: 'Description of issue', content: 'errors' },
          { heading: 'Steps to replicate (include any media)', content: '1. x' },
          { heading: 'Desired Behavior (Acceptance Criteria):', content: '- [ ] y' },
        ],
        selectedFrameIndices: [1],
      };
    },
  });

  assert.strictEqual(out.reused, true);
  assert.deepStrictEqual(progress, ['analyzing', 'saving', 'done']); // skipped transcribe + frame extraction
  // reused the stored transcript + both screenshots (as PNG candidates)
  assert.match(analyzeArgs.transcript, /Export throws a 500/);
  assert.strictEqual(analyzeArgs.frames.length, 2);
  assert.strictEqual(analyzeArgs.frames[0].mediaType, 'image/png');
  // no new folder; recording left in place
  assert.strictEqual(out.ticketDir, dir);
  assert.strictEqual(out.videoPath, videoPath);
  assert.ok(fs.existsSync(videoPath));
  // model chose frame 1 → one screenshot shown, but the full pool persists for next time
  assert.strictEqual(out.screenshots.length, 1);
  assert.match(out.screenshots[0].name, /screenshot 2\.png/);
  const json = JSON.parse(fs.readFileSync(path.join(dir, 'ticket.json'), 'utf8'));
  assert.strictEqual(json.screenshots.length, 2);
  assert.match(json.transcript, /Export throws a 500/);

  fs.rmSync(tmp, { recursive: true, force: true });
});
