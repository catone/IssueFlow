/* IssueFlow — ticket templates editor. A modal for adding, editing, and
   removing the Markdown templates Claude fills (window.TemplatesEditor).
   Shown when s.templatesOpen is true. Talks to the main process via
   electronAPI.templates* (list/read/write/delete/reveal). */
(function () {
  const e = React.createElement;
  const { useState, useEffect, useRef } = React;
  const Icon = window.Icon;
  const api = window.electronAPI;

  const STARTER = `---
name: New Template
titlePrefix: ""
metaNote:
whenToUse: Describe when Claude should choose this template instead of the others.
---

## Section heading
Guidance telling Claude what to write in this section (and how to format it).
`;

  function uniqueId(existing, base) {
    let id = base, n = 1;
    const taken = new Set(existing.map((t) => t.id));
    while (taken.has(id)) { n += 1; id = `${base}-${n}`; }
    return id;
  }

  function TemplatesEditor({ actions }) {
    const [list, setList] = useState([]);
    const [id, setId] = useState(null);
    const [content, setContent] = useState('');
    const [dirty, setDirty] = useState(false);
    const [status, setStatus] = useState('');
    const [error, setError] = useState('');
    const idRef = useRef(null); idRef.current = id;

    async function loadList(selectId) {
      try {
        const items = await api.templatesList();
        setList(items);
        const pick = selectId || (items.find((t) => t.id === idRef.current) ? idRef.current : (items[0] && items[0].id));
        if (pick) await open(pick);
        else { setId(null); setContent(''); }
      } catch (err) { setError(err.message || 'Could not load templates.'); }
    }

    async function open(tid) {
      try {
        const raw = await api.templatesRead(tid);
        setId(tid); setContent(raw); setDirty(false); setError(''); setStatus('');
      } catch (err) { setError(err.message || 'Could not open that template.'); }
    }

    useEffect(() => { loadList(); }, []);
    useEffect(() => {
      const onKey = (ev) => { if (ev.key === 'Escape') actions.closeTemplates(); };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, []);

    async function selectTemplate(tid) {
      if (tid === id) return;
      if (dirty && !window.confirm('Discard unsaved changes to this template?')) return;
      await open(tid);
    }

    async function save() {
      try {
        const res = await api.templatesWrite(id, content);
        setDirty(false); setError(''); setStatus('Saved'); setTimeout(() => setStatus(''), 1500);
        await loadList(res.id);
      } catch (err) { setError(err.message || 'Could not save.'); }
    }

    async function addNew() {
      if (dirty && !window.confirm('Discard unsaved changes first?')) return;
      const newId = uniqueId(list, 'new-template');
      try {
        await api.templatesWrite(newId, STARTER);
        await loadList(newId);
        setStatus('Added — edit and save'); setTimeout(() => setStatus(''), 2000);
      } catch (err) { setError(err.message || 'Could not add a template.'); }
    }

    async function remove() {
      if (!id) return;
      const cur = list.find((t) => t.id === id);
      if (!window.confirm(`Delete the template “${(cur && cur.name) || id}”? This cannot be undone.`)) return;
      try {
        await api.templatesDelete(id);
        setDirty(false);
        await loadList();
      } catch (err) { setError(err.message || 'Could not delete.'); }
    }

    return e('div', { className: 'scrim', onMouseDown: actions.closeTemplates },
      e('div', { className: 'sheet', style: { maxWidth: 860, width: '92vw' }, onMouseDown: (ev) => ev.stopPropagation() },
        e('div', { className: 'sheet-head' },
          e('div', { style: { width: 40, height: 40, borderRadius: 10, background: 'var(--blue-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--blue)', flex: '0 0 auto' } },
            e(Icon, { name: 'sparkle', size: 20 })),
          e('div', null,
            e('div', { className: 'h' }, 'Ticket templates'),
            e('div', { className: 'sub' }, 'Markdown templates Claude fills out. A "## Heading" is a section; the text under it tells Claude what to write.'),
          ),
          e('button', { className: 'sheet-x', onClick: actions.closeTemplates }, e(Icon, { name: 'x', size: 18 })),
        ),
        e('div', { className: 'sheet-body', style: { display: 'flex', gap: 14, maxHeight: '62vh' } },
          // left: template list
          e('div', { style: { width: 220, flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 6, overflowY: 'auto' } },
            list.map((t) => e('button', {
              key: t.id,
              onClick: () => selectTemplate(t.id),
              style: {
                textAlign: 'left', padding: '9px 11px', borderRadius: 8, fontSize: 13, cursor: 'pointer',
                border: '1px solid ' + (t.id === id ? 'var(--blue)' : 'var(--border)'),
                background: t.id === id ? 'var(--blue-soft)' : 'var(--bg)',
                color: 'var(--ink)', fontWeight: t.id === id ? 600 : 400,
              },
            }, t.name + (t.id === id && dirty ? ' •' : ''))),
            e('button', {
              onClick: addNew,
              style: { textAlign: 'left', padding: '9px 11px', borderRadius: 8, fontSize: 13, cursor: 'pointer', border: '1px dashed var(--border)', background: 'transparent', color: 'var(--muted)' },
            }, e(Icon, { name: 'plus', size: 14 }), ' New template'),
          ),
          // right: editor
          e('div', { style: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' } },
            error ? e('div', { className: 'banner warn', style: { marginBottom: 8, display: 'flex', gap: 8, alignItems: 'center' } },
              e(Icon, { name: 'alert', size: 15, className: 'ic' }), e('div', null, error)) : null,
            e('textarea', {
              value: content,
              onChange: (ev) => { setContent(ev.target.value); setDirty(true); },
              spellCheck: false,
              style: { flex: 1, minHeight: 320, width: '100%', borderRadius: 8, border: '1px solid var(--border)', padding: '10px 12px', fontSize: 12.5, lineHeight: 1.5, fontFamily: 'var(--mono)', resize: 'none' },
            }),
            e('div', { className: 'field-note', style: { marginTop: 6 } },
              'Frontmatter keys: name, titlePrefix, metaNote, whenToUse. Need at least one "## Section".'),
          ),
        ),
        e('div', { className: 'sheet-foot' },
          e('button', { className: 'btn btn-soft', style: { height: 38 }, onClick: () => api.templatesReveal().catch(() => {}) }, e(Icon, { name: 'folder', size: 15 }), 'Reveal files'),
          e('button', { className: 'btn btn-soft', style: { height: 38, color: 'var(--red)' }, onClick: remove, disabled: !id }, e(Icon, { name: 'trash', size: 15 }), 'Delete'),
          e('div', { className: 'spacer' }),
          status ? e('span', { style: { fontSize: 12.5, color: 'var(--muted)', alignSelf: 'center', marginRight: 4 } }, status) : null,
          e('button', { className: 'btn btn-soft', style: { height: 38 }, onClick: actions.closeTemplates }, 'Close'),
          e('button', { className: 'btn btn-blue', style: { height: 38 }, onClick: save, disabled: !id || !dirty }, 'Save'),
        ),
      ),
    );
  }

  window.TemplatesEditor = TemplatesEditor;
})();
