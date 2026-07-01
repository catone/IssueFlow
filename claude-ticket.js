/* IssueFlow — turn a recording's transcript + frames into a ticket draft.

   Sends the (already on-device) transcript and a handful of candidate frames to
   Claude's Messages API and gets back structured JSON: which template fits, the
   filled body sections, and which frames are worth attaching as evidence. The
   templates themselves are user-editable Markdown (see ticket-templates.js) and
   are passed in here, so the prompt + schema are built from them at call time
   rather than hardcoded. The static "Definition of Done" block is intentionally
   NOT produced — Linear's template already carries it.

   The Anthropic client is injected (createClient) so the call path is testable
   with a fake, matching the repo's fake-driven test style. */
let Anthropic = null;
try { Anthropic = require('@anthropic-ai/sdk'); } catch { /* injected in tests */ }

const MODEL_DEFAULT = 'claude-opus-4-8';

// Normalize a heading for matching the model's output back to a template
// section (case-insensitive, ignoring a trailing colon / whitespace).
function normHeading(h) {
  return String(h || '').trim().replace(/:\s*$/, '').toLowerCase();
}

// Structured-output schema, built from the available templates so templateName
// is constrained to a real choice. additionalProperties:false on every object
// (required by structured outputs); no numeric/length constraints (unsupported).
function buildSchema(templates) {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      templateName: {
        type: 'string',
        enum: templates.map((t) => t.name),
        description: 'The exact name of the single template that best fits the recording.',
      },
      title: { type: 'string', description: 'Concise summary. Do NOT include any prefix; the template adds one.' },
      sections: {
        type: 'array',
        description: "One entry per section of the chosen template, in order. Copy each section's heading exactly.",
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            heading: { type: 'string', description: "The section heading, copied exactly from the chosen template." },
            content: { type: 'string', description: "What goes in that section, written per its guidance (including any list/checkbox formatting the guidance asks for)." },
          },
          required: ['heading', 'content'],
        },
      },
      selectedFrameIndices: {
        type: 'array',
        items: { type: 'integer' },
        description: 'Indices (from the provided frames) of 1-4 frames that best evidence the ticket. Empty if none are relevant.',
      },
    },
    required: ['templateName', 'title', 'sections', 'selectedFrameIndices'],
  };
}

function buildSystemPrompt(templates) {
  const lines = [
    'You convert a screen recording in which someone talks through a software bug, change, or feature into a single ticket draft.',
    'You are given the spoken transcript (with [mm:ss] markers) and a set of still frames sampled from the recording, each labelled with its index and timestamp.',
    '',
    'Choose exactly ONE of the following templates, by its exact name, based on which best fits what was described:',
    '',
  ];
  for (const t of templates) {
    lines.push(`=== ${t.name} ===`);
    if (t.whenToUse) lines.push(`When to use: ${t.whenToUse}`);
    lines.push('Sections to fill (use each heading exactly):');
    for (const s of t.sections) {
      lines.push(`- "${s.heading}": ${s.guidance || 'Fill in from what was said and shown.'}`);
    }
    lines.push('');
  }
  lines.push(
    'Rules:',
    "- Set templateName to the chosen template's exact name.",
    '- Provide a concise title with no prefix (the template adds any prefix).',
    '- For "sections", output one entry per section of the CHOSEN template, in order, with the heading copied exactly and the content written per that section\'s guidance.',
    '- Use only what was actually said or shown; do not invent details. If something needed is genuinely missing, write a short explicit TODO rather than fabricating it.',
    '- Select 1-4 frames that best evidence the ticket (e.g. the broken UI, the relevant screen). Pick fewer, or none, rather than padding.',
    '- Do not include a Definition of Done — it is handled separately.',
  );
  return lines.join('\n');
}

// Build the Messages API user content: instructions + transcript, then each
// candidate frame as a labelled image block.
// frames: [{ index, timeLabel, mediaType, dataBase64 }]
function buildUserContent({ transcript, frames }) {
  const content = [
    {
      type: 'text',
      text:
        'Transcript of the recording:\n\n' +
        (transcript && transcript.trim() ? transcript : '(no speech was transcribed)') +
        '\n\nCandidate frames follow, each labelled [frame N @ mm:ss]. Use their indices for selectedFrameIndices.',
    },
  ];
  for (const f of frames || []) {
    content.push({ type: 'text', text: `[frame ${f.index} @ ${f.timeLabel}]` });
    content.push({
      type: 'image',
      source: { type: 'base64', media_type: f.mediaType || 'image/jpeg', data: f.dataBase64 },
    });
  }
  return content;
}

// Pull the JSON object out of the Messages response (first text block).
function extractJson(response) {
  const blocks = (response && response.content) || [];
  const textBlock = blocks.find((b) => b && b.type === 'text' && typeof b.text === 'string');
  if (!textBlock) throw new Error('The model returned no text to parse.');
  return JSON.parse(textBlock.text);
}

async function analyzeTicket({
  transcript,
  frames,
  apiKey,
  model = MODEL_DEFAULT,
  templates = [],
  createClient,
}) {
  if (!templates.length) throw new Error('No ticket templates are available.');
  const make = createClient || ((key) => {
    if (!Anthropic) throw new Error('@anthropic-ai/sdk is not available.');
    return new Anthropic({ apiKey: key });
  });
  if (!apiKey && !createClient) throw new Error('No Claude API key configured.');

  const client = make(apiKey);
  const response = await client.messages.create({
    model,
    max_tokens: 4000,
    system: buildSystemPrompt(templates),
    output_config: { format: { type: 'json_schema', schema: buildSchema(templates) } },
    messages: [{ role: 'user', content: buildUserContent({ transcript, frames }) }],
  });

  if (response && response.stop_reason === 'refusal') {
    throw new Error('The request was declined by the model.');
  }
  return normalizeTicket(extractJson(response), templates);
}

function normalizeTicket(d, templates = []) {
  const names = templates.map((t) => t.name);
  const templateName = names.includes(d && d.templateName) ? d.templateName : (names[0] || '');
  const sections = Array.isArray(d && d.sections)
    ? d.sections
        .map((s) => ({ heading: String((s && s.heading) || '').trim(), content: String((s && s.content) || '').trim() }))
        .filter((s) => s.heading || s.content)
    : [];
  return {
    templateName,
    title: String((d && d.title) || '').trim(),
    sections,
    selectedFrameIndices: (Array.isArray(d && d.selectedFrameIndices) ? d.selectedFrameIndices : [])
      .map((n) => parseInt(n, 10))
      .filter((n) => Number.isInteger(n) && n >= 0),
  };
}

// Render the normalized result into paste-ready, per-section text matching the
// chosen template's headings. The Definition of Done is deliberately omitted.
function renderTicket(result, templates = []) {
  const tpl = templates.find((t) => t.name === result.templateName) || templates[0];
  if (!tpl) throw new Error('No template to render with.');

  // Map the model's returned content by normalized heading, with a positional
  // fallback so a slightly-off heading still lands in the right section.
  const byHeading = new Map();
  (result.sections || []).forEach((s, i) => byHeading.set(normHeading(s.heading), { ...s, i }));

  const titleText = `${tpl.titlePrefix || ''}${result.title || 'TODO: add a title'}`;
  const sections = [{ key: 'title', label: 'Title', text: titleText }];

  tpl.sections.forEach((sec, i) => {
    const match = byHeading.get(normHeading(sec.heading));
    const positional = (result.sections || [])[i];
    const text = (match && match.content) || (positional && positional.content) || `TODO: ${sec.heading}`;
    sections.push({ key: slug(sec.heading) || `s${i}`, label: sec.heading, text });
  });

  return {
    templateName: tpl.name,
    titleText,
    sections,
    metaNote: tpl.metaNote || '',
    full: sectionsToText(sections),
    selectedFrameIndices: result.selectedFrameIndices || [],
  };
}

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function sectionsToText(sections) {
  // Title first (as a heading), then each labelled section.
  return sections
    .map((s) => (s.key === 'title' ? s.text : `${s.label}\n${s.text}`))
    .join('\n\n');
}

module.exports = {
  analyzeTicket,
  renderTicket,
  normalizeTicket,
  buildUserContent,
  buildSystemPrompt,
  buildSchema,
  extractJson,
  MODEL_DEFAULT,
};
