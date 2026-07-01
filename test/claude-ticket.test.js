/* Unit tests for claude-ticket.js — the Anthropic client is faked, so no key
   or network is needed. Templates are data-driven, so the tests supply a small
   set of parsed templates and assert the prompt/schema/render built from them. */
const test = require('node:test');
const assert = require('node:assert');
const {
  analyzeTicket,
  renderTicket,
  buildUserContent,
} = require('../claude-ticket');

const BUG = {
  id: 'bug',
  name: 'General Engineering Bug Ticket',
  titlePrefix: 'BUG: ',
  metaNote: 'Suggested in Linear — Priority "Urgent", label "BUG".',
  whenToUse: 'Something is broken or behaves incorrectly.',
  sections: [
    { heading: 'Description of issue', guidance: 'What is wrong, where, impact.' },
    { heading: 'Steps to replicate (include any media)', guidance: 'Numbered list.' },
    { heading: 'Desired Behavior (Acceptance Criteria):', guidance: 'Checkbox list.' },
  ],
};
const ENG = {
  id: 'engineering',
  name: 'General Engineering Ticket',
  titlePrefix: '',
  metaNote: 'General Engineering Ticket — set Priority / Project as appropriate.',
  whenToUse: 'A new capability or change is requested.',
  sections: [
    { heading: 'User story/description', guidance: 'As a <role>, I want…' },
    { heading: 'External References', guidance: 'Links, or N/A.' },
    { heading: 'Acceptance Criteria:', guidance: 'Checkbox list.' },
  ],
};
const TEMPLATES = [BUG, ENG];

function fakeClient(jsonObj, { onCreate } = {}) {
  return () => ({
    messages: {
      create: async (req) => {
        if (onCreate) onCreate(req);
        return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(jsonObj) }] };
      },
    },
  });
}

const FRAMES = [
  { index: 0, timeLabel: '00:01', mediaType: 'image/jpeg', dataBase64: 'aaa' },
  { index: 1, timeLabel: '00:05', mediaType: 'image/jpeg', dataBase64: 'bbb' },
];

test('buildUserContent interleaves transcript text with labelled image blocks', () => {
  const content = buildUserContent({ transcript: '[00:00] hi', frames: FRAMES });
  assert.strictEqual(content[0].type, 'text');
  assert.match(content[0].text, /\[00:00\] hi/);
  const images = content.filter((b) => b.type === 'image');
  assert.strictEqual(images.length, 2);
  assert.strictEqual(images[0].source.data, 'aaa');
  assert.match(content[1].text, /frame 0 @ 00:01/);
});

test('analyzeTicket sends model + a templateName-constrained schema, normalizes the result', async () => {
  let req;
  const result = await analyzeTicket({
    transcript: '[00:00] export button throws a 500',
    frames: FRAMES,
    templates: TEMPLATES,
    createClient: fakeClient(
      {
        templateName: 'General Engineering Bug Ticket',
        title: 'Export 500 on empty date range',
        sections: [
          { heading: 'Description of issue', content: 'Export errors when the date range is empty.' },
          { heading: 'Steps to replicate (include any media)', content: '1. Open reports\n2. Click export' },
          { heading: 'Desired Behavior (Acceptance Criteria):', content: '- [ ] Shows a validation message' },
        ],
        selectedFrameIndices: [1, '0', -3, 'x'],
      },
      { onCreate: (r) => { req = r; } }
    ),
  });

  assert.strictEqual(req.model, 'claude-opus-4-8');
  assert.strictEqual(req.output_config.format.type, 'json_schema');
  // the schema constrains the choice to the supplied template names
  assert.deepStrictEqual(req.output_config.format.schema.properties.templateName.enum,
    ['General Engineering Bug Ticket', 'General Engineering Ticket']);
  // both template names appear in the system prompt
  assert.match(req.system, /General Engineering Bug Ticket/);
  assert.match(req.system, /General Engineering Ticket/);
  assert.strictEqual(req.messages[0].content.filter((b) => b.type === 'image').length, 2);
  // indices coerced/filtered; template + sections normalized
  assert.deepStrictEqual(result.selectedFrameIndices, [1, 0]);
  assert.strictEqual(result.templateName, 'General Engineering Bug Ticket');
  assert.strictEqual(result.sections.length, 3);
});

test('analyzeTicket falls back to the first template when the model names an unknown one', async () => {
  const result = await analyzeTicket({
    transcript: 't', frames: [], templates: TEMPLATES,
    createClient: fakeClient({ templateName: 'Nope', title: 'x', sections: [], selectedFrameIndices: [] }),
  });
  assert.strictEqual(result.templateName, 'General Engineering Bug Ticket');
});

test('renderTicket applies the title prefix, keeps section order, places content by heading', () => {
  const out = renderTicket({
    templateName: 'General Engineering Bug Ticket',
    title: 'Export 500 on empty date range',
    sections: [
      // intentionally out of order to prove heading-matching, not position
      { heading: 'Desired Behavior (Acceptance Criteria):', content: '- [ ] Shows a validation message' },
      { heading: 'Description of issue', content: 'Export errors when the date range is empty.' },
      { heading: 'Steps to replicate (include any media)', content: '1. Open reports\n2. Click export' },
    ],
    selectedFrameIndices: [0],
  }, TEMPLATES);

  assert.strictEqual(out.titleText, 'BUG: Export 500 on empty date range');
  assert.match(out.full, /Description of issue\nExport errors/);
  assert.match(out.full, /1\. Open reports\n2\. Click export/);
  assert.match(out.full, /Desired Behavior \(Acceptance Criteria\):\n- \[ \] Shows a validation message/);
  assert.doesNotMatch(out.full, /Definition of Done/);
  assert.match(out.metaNote, /Urgent.*BUG/);
});

test('renderTicket engineering → no prefix, renders all template sections', () => {
  const out = renderTicket({
    templateName: 'General Engineering Ticket',
    title: 'Bulk-archive notifications',
    sections: [
      { heading: 'User story/description', content: 'As a user, I want to bulk-archive, so that my inbox stays clean.' },
      { heading: 'External References', content: 'N/A' },
      { heading: 'Acceptance Criteria:', content: '- [ ] Multiple notifications can be archived at once' },
    ],
    selectedFrameIndices: [],
  }, TEMPLATES);

  assert.strictEqual(out.titleText, 'Bulk-archive notifications');
  assert.match(out.full, /User story\/description/);
  assert.match(out.full, /External References\nN\/A/);
  assert.match(out.full, /Acceptance Criteria:/);
  assert.doesNotMatch(out.full, /BUG:/);
});

test('renderTicket fills a TODO for a template section the model did not return', () => {
  const out = renderTicket({
    templateName: 'General Engineering Bug Ticket',
    title: 'x',
    sections: [{ heading: 'Description of issue', content: 'something' }],
    selectedFrameIndices: [],
  }, TEMPLATES);
  assert.match(out.full, /TODO: Steps to replicate/);
  assert.match(out.full, /TODO: Desired Behavior/);
});

test('analyzeTicket throws on a refusal stop_reason', async () => {
  const createClient = () => ({
    messages: { create: async () => ({ stop_reason: 'refusal', content: [] }) },
  });
  await assert.rejects(
    () => analyzeTicket({ transcript: 't', frames: [], templates: TEMPLATES, createClient }),
    /declined/
  );
});
