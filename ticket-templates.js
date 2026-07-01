'use strict';

/* IssueFlow — user-editable ticket templates.

   Each template is a Markdown file in `<userData>/ticket-templates/`:

     ---
     name: General Engineering Bug Ticket      # shown in the UI / picked by Claude
     titlePrefix: "BUG: "                       # prepended to the title (optional)
     metaNote: Suggested in Linear ...          # one-line hint shown above the draft (optional)
     whenToUse: Something is broken ...          # how Claude decides this template fits
     ---

     ## Description of issue
     Guidance telling Claude what to write in this section.

     ## Steps to replicate (include any media)
     Guidance (may also tell Claude how to format, e.g. a numbered list).

   A `## Heading` starts a section; the lines under it are the guidance Claude
   follows to fill that section. The headings are what the user pastes into
   Linear, so they should match the Linear template's field labels.

   The two defaults below mirror the workspace's General Engineering Ticket and
   General Engineering Bug Ticket. They're seeded on first run and can then be
   freely edited, added to, or removed from the in-app Templates editor (or by
   editing the .md files directly). */

const path = require('path');
const fs = require('fs').promises;

const DEFAULT_TEMPLATES = [
  {
    filename: 'bug.md',
    content: `---
name: General Engineering Bug Ticket
titlePrefix: "BUG: "
metaNote: Suggested in Linear — Priority "Urgent", label "BUG".
whenToUse: Something is broken, errors, crashes, or behaves incorrectly — "doesn't work", "throws an error", "should do X but does Y". The speaker is reporting a defect in existing functionality.
---

## Description of issue
Describe what is wrong, where it happens, and the observed impact — based only on what was said and shown.

## Steps to replicate (include any media)
The ordered steps to reproduce the problem, drawn from what the speaker did on screen. Format as a numbered list (1., 2., 3., …). If the steps are unclear, write "1. TODO: confirm the exact steps".

## Desired Behavior (Acceptance Criteria):
The correct behavior that should happen instead, as testable checklist items. Format each line as "- [ ] …".
`,
  },
  {
    filename: 'engineering.md',
    content: `---
name: General Engineering Ticket
titlePrefix: ""
metaNote: General Engineering Ticket — set Priority / Project as appropriate.
whenToUse: A new capability, improvement, or change is being requested — "we should add", "it would be great if", "build", "implement". The speaker is describing desired new work rather than a defect.
---

## User story/description
A user story in the form "As a <role>, I want <capability>, so that <benefit>.", plus any supporting detail that was mentioned.

## External References
Any links, tickets, tools, or docs that were mentioned. If none, write "N/A".

## Acceptance Criteria:
The testable outcomes that define done, as checklist items. Format each line as "- [ ] …".
`,
  },
];

function stripQuotes(v) {
  const t = String(v).trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

// Split leading `--- ... ---` frontmatter from the body. Returns { meta, body }.
function parseFrontmatter(md) {
  const text = String(md).replace(/^﻿/, '');
  const m = text.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: text };
  const meta = {};
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([A-Za-z0-9_]+)\s*:\s*(.*)$/);
    if (kv) meta[kv[1]] = stripQuotes(kv[2]);
  }
  return { meta, body: m[2] };
}

// Parse a template file into the structured form the pipeline + UI use.
function parseTemplate(md, id) {
  const { meta, body } = parseFrontmatter(md);
  const sections = [];
  let current = null;
  for (const raw of body.split('\n')) {
    const h = raw.match(/^##\s+(.*\S)\s*$/);
    if (h) {
      current = { heading: h[1].trim(), guidance: '' };
      sections.push(current);
    } else if (current) {
      current.guidance += (current.guidance ? '\n' : '') + raw;
    }
  }
  for (const s of sections) s.guidance = s.guidance.trim();
  return {
    id: id || meta.name || 'template',
    name: (meta.name || id || 'Ticket').trim(),
    titlePrefix: meta.titlePrefix || '',
    metaNote: meta.metaNote || '',
    whenToUse: meta.whenToUse || '',
    sections,
    raw: String(md),
  };
}

function isValid(tpl) {
  return tpl && tpl.name && Array.isArray(tpl.sections) && tpl.sections.length > 0;
}

// Filesystem-safe id derived from a filename (no extension, no separators).
function idFromFilename(filename) {
  return path.basename(filename, '.md').replace(/[^a-zA-Z0-9_-]/g, '-');
}

function fileFor(dir, id) {
  return path.join(dir, `${idFromFilename(id)}.md`);
}

// Create the templates dir and seed the defaults if it has no .md files yet.
async function ensureSeeded(dir) {
  await fs.mkdir(dir, { recursive: true });
  let names = [];
  try { names = await fs.readdir(dir); } catch { /* just created */ }
  const hasMd = names.some((n) => n.toLowerCase().endsWith('.md'));
  if (!hasMd) {
    for (const t of DEFAULT_TEMPLATES) {
      await fs.writeFile(path.join(dir, t.filename), t.content, 'utf8');
    }
  }
}

// Load + parse every template. Falls back to the built-in defaults if the
// folder ends up with nothing valid (e.g. all deleted or unparseable).
async function loadTemplates(dir) {
  await ensureSeeded(dir);
  let names = [];
  try { names = (await fs.readdir(dir)).filter((n) => n.toLowerCase().endsWith('.md')); } catch { /* none */ }
  const out = [];
  for (const name of names.sort()) {
    try {
      const md = await fs.readFile(path.join(dir, name), 'utf8');
      const tpl = parseTemplate(md, idFromFilename(name));
      if (isValid(tpl)) out.push(tpl);
    } catch { /* skip unreadable file */ }
  }
  if (out.length) return out;
  return DEFAULT_TEMPLATES.map((t) => parseTemplate(t.content, idFromFilename(t.filename)));
}

// Lightweight list for the editor UI.
async function listTemplates(dir) {
  const tpls = await loadTemplates(dir);
  return tpls.map((t) => ({ id: t.id, name: t.name }));
}

async function readTemplate(dir, id) {
  return fs.readFile(fileFor(dir, id), 'utf8');
}

// Validate then write a template file. Throws on content that wouldn't parse
// into a usable template, so the editor can surface the problem.
async function writeTemplate(dir, id, content) {
  const tpl = parseTemplate(content, idFromFilename(id));
  if (!tpl.name) throw new Error('Template needs a "name:" in its frontmatter.');
  if (!tpl.sections.length) throw new Error('Template needs at least one "## Section" heading.');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(fileFor(dir, id), content, 'utf8');
  return { id: idFromFilename(id), name: tpl.name };
}

async function deleteTemplate(dir, id) {
  await fs.unlink(fileFor(dir, id)).catch(() => {});
}

function defaultTemplatesDir(app) {
  return path.join(app.getPath('userData'), 'ticket-templates');
}

module.exports = {
  DEFAULT_TEMPLATES,
  parseFrontmatter,
  parseTemplate,
  ensureSeeded,
  loadTemplates,
  listTemplates,
  readTemplate,
  writeTemplate,
  deleteTemplate,
  defaultTemplatesDir,
  idFromFilename,
};
