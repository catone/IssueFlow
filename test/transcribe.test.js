/* Unit tests for transcribe.js parsing/formatting — no binary or model needed.
   The whisper-cli spawn is faked so this runs in CI like the engine tests. */
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  parseWhisperJson,
  segmentsToMarkedTranscript,
  transcribe,
} = require('../transcribe');

const SAMPLE = {
  transcription: [
    { offsets: { from: 0, to: 2500 }, text: " There's a bug here." },
    { offsets: { from: 2500, to: 65000 }, text: ' It throws a 500.' },
    { offsets: { from: 65000, to: 67000 }, text: ' [BLANK_AUDIO]' },
    { offsets: { from: 67000, to: 68000 }, text: '   ' },
  ],
};

test('parseWhisperJson maps offsets to seconds and drops blanks', () => {
  const segs = parseWhisperJson(SAMPLE);
  assert.deepStrictEqual(segs, [
    { start: 0, end: 2.5, text: "There's a bug here." },
    { start: 2.5, end: 65, text: 'It throws a 500.' },
  ]);
});

test('parseWhisperJson tolerates missing/empty input', () => {
  assert.deepStrictEqual(parseWhisperJson(null), []);
  assert.deepStrictEqual(parseWhisperJson({}), []);
  assert.deepStrictEqual(parseWhisperJson({ transcription: [] }), []);
});

test('segmentsToMarkedTranscript stamps mm:ss past a minute', () => {
  const marked = segmentsToMarkedTranscript(parseWhisperJson(SAMPLE));
  assert.strictEqual(
    marked,
    "[00:00] There's a bug here.\n[00:02] It throws a 500."
  );
});

test('transcribe spawns the binary, parses its JSON, and cleans up', async () => {
  let spawnedArgs = null;
  const fakeSpawn = (bin, args) => {
    spawnedArgs = { bin, args };
    // whisper-cli writes <outPrefix>.json; mimic that, then exit 0.
    const ofIdx = args.indexOf('-of');
    const outPrefix = args[ofIdx + 1];
    fs.writeFileSync(`${outPrefix}.json`, JSON.stringify(SAMPLE));
    const proc = new EventEmitter();
    proc.stderr = new EventEmitter();
    setImmediate(() => proc.emit('close', 0));
    return proc;
  };

  const segs = await transcribe({
    wavPath: '/tmp/x.wav',
    whisperBin: '/fake/whisper-cli',
    modelPath: '/fake/model.bin',
    spawnFn: fakeSpawn,
  });

  assert.strictEqual(spawnedArgs.bin, '/fake/whisper-cli');
  assert.ok(spawnedArgs.args.includes('-oj'));
  assert.deepStrictEqual(segs.map((s) => s.text), [
    "There's a bug here.",
    'It throws a 500.',
  ]);
  // temp json removed
  const ofIdx = spawnedArgs.args.indexOf('-of');
  assert.ok(!fs.existsSync(`${spawnedArgs.args[ofIdx + 1]}.json`));
});

test('transcribe rejects on non-zero exit', async () => {
  const fakeSpawn = () => {
    const proc = new EventEmitter();
    proc.stderr = new EventEmitter();
    setImmediate(() => { proc.stderr.emit('data', Buffer.from('boom')); proc.emit('close', 1); });
    return proc;
  };
  await assert.rejects(
    () => transcribe({ wavPath: '/tmp/x.wav', whisperBin: 'w', modelPath: 'm', spawnFn: fakeSpawn }),
    /Transcription failed/
  );
});
