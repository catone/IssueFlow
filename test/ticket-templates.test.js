/* Unit tests for ticket-templates.js — parsing, seeding, editing, and the
   fallback when the folder ends up empty. Uses a real temp dir; no app needed. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const tt = require('../ticket-templates');

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'tt-')); }

test('parseTemplate reads frontmatter and ## sections with guidance', () => {
  const md = [
    '---',
    'name: My Bug Ticket',
    'titlePrefix: "BUG: "',
    'metaNote: Set priority Urgent',
    'whenToUse: Something is broken',
    '---',
    '',
    '## Description of issue',
    'What is wrong and where.',
    '',
    '## Steps to replicate (include any media)',
    'A numbered list.',
  ].join('\n');
  const t = tt.parseTemplate(md, 'bug');
  assert.strictEqual(t.name, 'My Bug Ticket');
  assert.strictEqual(t.titlePrefix, 'BUG: ');
  assert.strictEqual(t.whenToUse, 'Something is broken');
  assert.strictEqual(t.sections.length, 2);
  assert.strictEqual(t.sections[0].heading, 'Description of issue');
  assert.strictEqual(t.sections[0].guidance, 'What is wrong and where.');
  assert.strictEqual(t.sections[1].heading, 'Steps to replicate (include any media)');
});

test('loadTemplates seeds the two defaults on first run', async () => {
  const dir = tmpDir();
  const tpls = await tt.loadTemplates(dir);
  const names = tpls.map((t) => t.name).sort();
  assert.deepStrictEqual(names, ['General Engineering Bug Ticket', 'General Engineering Ticket']);
  // the .md files actually exist on disk now
  const files = fs.readdirSync(dir).filter((n) => n.endsWith('.md'));
  assert.strictEqual(files.length, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('writeTemplate validates, then list/read round-trips it', async () => {
  const dir = tmpDir();
  await tt.ensureSeeded(dir);
  await tt.writeTemplate(dir, 'custom', '---\nname: Custom\n---\n\n## Notes\nWrite notes here.\n');
  const list = await tt.listTemplates(dir);
  assert.ok(list.some((t) => t.name === 'Custom'));
  const raw = await tt.readTemplate(dir, 'custom');
  assert.match(raw, /## Notes/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('writeTemplate rejects content with no sections', async () => {
  const dir = tmpDir();
  await assert.rejects(
    () => tt.writeTemplate(dir, 'bad', '---\nname: Bad\n---\n\njust prose, no headings'),
    /at least one/i
  );
  fs.rmSync(dir, { recursive: true, force: true });
});

test('loadTemplates falls back to defaults when every template is deleted', async () => {
  const dir = tmpDir();
  const seeded = await tt.loadTemplates(dir);
  for (const t of seeded) await tt.deleteTemplate(dir, t.id);
  // folder now has no .md files; ensureSeeded re-seeds, so we still get usable templates
  const after = await tt.loadTemplates(dir);
  assert.ok(after.length >= 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
