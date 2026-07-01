/* MyScreen — Linear ticket draft sheet. Driven by s.ticketFlow:
     needkey  → ask for the Claude API key
     running  → show pipeline progress
     error    → message + retry
     done     → the editable draft + evidence screenshots
   Plain React.createElement, IIFE → window.TicketSheet. */
(function () {
  const e = React.createElement;
  const { useState, useEffect } = React;
  const Icon = window.Icon;

  const STAGES = [
    { key: 'transcribing', label: 'Transcribing your narration (on-device)' },
    { key: 'extracting-frames', label: 'Pulling screenshots from the recording' },
    { key: 'analyzing', label: 'Drafting the ticket with Claude' },
    { key: 'saving', label: 'Saving evidence screenshots' },
  ];

  function useEscape(cb) {
    useEffect(() => {
      const onKey = (ev) => { if (ev.key === 'Escape') cb(); };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, []);
  }

  function Shell({ onClose, head, body, foot, wide }) {
    return e('div', { className: 'scrim', onMouseDown: onClose },
      e('div', { className: 'sheet' + (wide ? '' : ' sm'), style: wide ? { maxWidth: 680 } : null, onMouseDown: (ev) => ev.stopPropagation() },
        head, body, foot,
      ),
    );
  }

  function Head({ icon, title, sub, tint }) {
    return e('div', { className: 'sheet-head' },
      e('div', { style: { width: 40, height: 40, borderRadius: 10, background: tint || 'var(--blue-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--blue)', flex: '0 0 auto' } },
        e(Icon, { name: icon, size: 20 })),
      e('div', null,
        e('div', { className: 'h' }, title),
        e('div', { className: 'sub' }, sub),
      ),
    );
  }

  // -- needkey ---------------------------------------------------------------
  function KeyForm({ s, actions }) {
    useEscape(actions.closeTicket);
    const [key, setKey] = useState(s.claudeApiKey || '');
    const [model, setModel] = useState(s.claudeModel || 'claude-opus-4-8');
    const trimmed = key.trim();
    const save = async () => {
      await actions.setTicketConfig({ claudeApiKey: trimmed, claudeModel: model });
      if (trimmed) actions.createTicket();
    };
    return e(Shell, {
      onClose: actions.closeTicket,
      head: e(Head, { icon: 'sparkle', title: 'Connect Claude to draft tickets', sub: 'Your narration is transcribed on your Mac; the transcript and a few frames are sent to Anthropic to write the ticket.' }),
      body: e('div', { className: 'sheet-body' },
        e('div', { className: 'field-lbl' }, 'Claude API key'),
        e('input', {
          type: 'password', value: key, autoFocus: true,
          placeholder: 'sk-ant-…',
          onChange: (ev) => setKey(ev.target.value),
          onKeyDown: (ev) => { if (ev.key === 'Enter' && trimmed) save(); },
          style: { width: '100%', height: 38, borderRadius: 8, border: '1px solid var(--border)', padding: '0 12px', fontSize: 13, fontFamily: 'monospace' },
        }),
        e('div', { className: 'field-note', style: { marginTop: 6 } },
          'Stored locally in this app’s settings. Get one at console.anthropic.com.'),
        e('div', { className: 'field-lbl', style: { marginTop: 14 } }, 'Model'),
        e('select', {
          value: model, onChange: (ev) => setModel(ev.target.value),
          style: { width: '100%', height: 38, borderRadius: 8, border: '1px solid var(--border)', padding: '0 10px', fontSize: 13 },
        },
          e('option', { value: 'claude-opus-4-8' }, 'Claude Opus 4.8 — best quality'),
          e('option', { value: 'claude-sonnet-4-6' }, 'Claude Sonnet 4.6 — faster & cheaper'),
        ),
      ),
      foot: e('div', { className: 'sheet-foot' },
        e('div', { className: 'spacer' }),
        e('button', { className: 'btn btn-soft', style: { height: 40 }, onClick: actions.closeTicket }, 'Cancel'),
        e('button', { className: 'btn btn-blue', style: { height: 40 }, disabled: !trimmed, onClick: save }, 'Save & continue'),
      ),
    });
  }

  // -- running ---------------------------------------------------------------
  function Running({ s, actions }) {
    const curIdx = Math.max(0, STAGES.findIndex((x) => x.key === s.ticketStage));
    return e(Shell, {
      onClose: () => {},
      head: e(Head, { icon: 'sparkle', title: 'Creating your ticket', sub: 'This takes a few moments.' }),
      body: e('div', { className: 'sheet-body' },
        e('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
          STAGES.map((st, i) => {
            const done = i < curIdx || s.ticketStage === 'done';
            const active = i === curIdx && s.ticketStage !== 'done';
            return e('div', { key: st.key, style: { display: 'flex', alignItems: 'center', gap: 11, opacity: done || active ? 1 : 0.45 } },
              e('div', { style: { width: 20, height: 20, borderRadius: '50%', flex: '0 0 auto', display: 'flex', alignItems: 'center', justifyContent: 'center', background: done ? 'var(--green)' : active ? 'var(--blue)' : 'var(--line)', color: '#fff' } },
                done ? e(Icon, { name: 'check', size: 13 }) : active ? e('div', { className: 'spin-dot' }) : null),
              e('div', { style: { fontSize: 13, color: 'var(--ink)', fontWeight: active ? 600 : 400 } }, st.label),
            );
          }),
        ),
      ),
      foot: e('div', { className: 'sheet-foot' },
        e('div', { style: { fontSize: 12, color: 'var(--muted)' } }, 'Audio is transcribed locally; transcript + frames go to Anthropic.'),
      ),
    });
  }

  // -- error -----------------------------------------------------------------
  function ErrorView({ s, actions }) {
    useEscape(actions.closeTicket);
    const isKey = /api key/i.test(s.ticketError || '');
    return e(Shell, {
      onClose: actions.closeTicket,
      head: e(Head, { icon: 'alert', title: 'Couldn’t create the ticket', sub: 'Your recording is safe — nothing was changed.', tint: 'var(--orange-soft, #fdeede)' }),
      body: e('div', { className: 'sheet-body' },
        e('div', { className: 'banner warn' },
          e(Icon, { name: 'info', size: 16, className: 'ic' }),
          e('div', null, s.ticketError || 'Something went wrong.'),
        ),
      ),
      foot: e('div', { className: 'sheet-foot' },
        e('div', { className: 'spacer' }),
        e('button', { className: 'btn btn-soft', style: { height: 40 }, onClick: actions.closeTicket }, 'Close'),
        e('button', { className: 'btn btn-blue', style: { height: 40 }, onClick: actions.createTicket }, isKey ? 'Add key' : 'Try again'),
      ),
    });
  }

  // -- done: the draft -------------------------------------------------------
  function assemble(sections) {
    return sections.map((s) => (s.key === 'title' ? s.text : `${s.label}\n${s.text}`)).join('\n\n');
  }

  function CopyBtn({ getText, label }) {
    const [done, setDone] = useState(false);
    return e('button', {
      className: 'share-copy' + (done ? ' done' : ''),
      onClick: async () => {
        try { await navigator.clipboard.writeText(getText()); setDone(true); setTimeout(() => setDone(false), 1600); } catch { /* ignore */ }
      },
    }, done ? 'Copied!' : (label || 'Copy'));
  }

  function Draft({ s, actions }) {
    useEscape(actions.closeTicket);
    const r = s.ticketResult || { sections: [], screenshots: [] };
    const [sections, setSections] = useState(r.sections.map((x) => ({ ...x })));
    const update = (i, text) => setSections((prev) => prev.map((x, j) => (j === i ? { ...x, text } : x)));
    const typeLabel = r.templateName || 'Ticket';

    return e(Shell, {
      wide: true,
      onClose: actions.closeTicket,
      head: e(Head, { icon: 'sparkle', title: 'Ticket draft ready', sub: `Template: ${typeLabel}. Edit anything, then copy each section into Linear.`, tint: 'var(--green-soft)' }),
      body: e('div', { className: 'sheet-body', style: { maxHeight: '58vh', overflowY: 'auto' } },
        r.metaNote ? e('div', { className: 'banner', style: { marginBottom: 12, display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5, color: 'var(--muted)' } },
          e(Icon, { name: 'info', size: 15, className: 'ic' }), r.metaNote) : null,

        sections.map((sec, i) => e('div', { key: sec.key, style: { marginBottom: 14 } },
          e('div', { style: { display: 'flex', alignItems: 'center', marginBottom: 5 } },
            e('div', { className: 'field-lbl', style: { margin: 0, flex: 1 } }, sec.label),
            e(CopyBtn, { getText: () => sec.text }),
          ),
          e('textarea', {
            value: sec.text,
            onChange: (ev) => update(i, ev.target.value),
            rows: sec.key === 'title' ? 1 : Math.min(8, Math.max(2, sec.text.split('\n').length + 1)),
            style: { width: '100%', borderRadius: 8, border: '1px solid var(--border)', padding: '8px 10px', fontSize: 13, lineHeight: 1.5, resize: 'vertical', fontFamily: 'inherit' },
          }),
        )),

        (r.screenshots && r.screenshots.length)
          ? e('div', { style: { marginTop: 4 } },
              e('div', { className: 'field-lbl' }, `Evidence screenshots (${r.screenshots.length}) — saved in the ticket folder`),
              e('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 6 } },
                r.screenshots.map((sh, i) => e('button', {
                  key: i, className: 'btn btn-soft', style: { height: 34, fontSize: 12.5 },
                  onClick: () => actions.revealScreenshot(sh.path),
                  title: sh.path,
                }, e(Icon, { name: 'eye', size: 14 }), `Screenshot ${i + 1} · ${sh.timeLabel}`)),
              ),
              e('div', { className: 'field-note', style: { marginTop: 6 } }, 'Drag the PNGs into the ticket from Finder.'),
            )
          : e('div', { className: 'field-note', style: { marginTop: 4 } }, 'No screenshots were selected as evidence.'),

        e('div', { className: 'field-note', style: { marginTop: 14, lineHeight: 1.5 } },
          'Saved to a folder with your recording (ticket.md + ticket.json) · transcribed on your Mac · transcript + frames sent to Anthropic to draft this · Definition of Done left as the Linear template default.'),
      ),
      foot: e('div', { className: 'sheet-foot' },
        e('button', { className: 'btn btn-soft', style: { height: 40 }, onClick: actions.closeTicket }, 'Close'),
        r.ticketDir ? e('button', { className: 'btn btn-soft', style: { height: 40 }, onClick: () => actions.openSaveFolder(r.ticketDir), title: r.ticketDir }, e(Icon, { name: 'folder', size: 16 }), 'Open ticket folder') : null,
        e('div', { className: 'spacer' }),
        e(CopyBtnWide, { getText: () => assemble(sections) }),
      ),
    });
  }

  // Prominent "copy whole ticket" button for the footer.
  function CopyBtnWide({ getText }) {
    const [done, setDone] = useState(false);
    return e('button', {
      className: 'btn btn-blue', style: { height: 40 },
      onClick: async () => {
        try { await navigator.clipboard.writeText(getText()); setDone(true); setTimeout(() => setDone(false), 1600); } catch { /* ignore */ }
      },
    }, e(Icon, { name: done ? 'check' : 'copy', size: 16 }), done ? 'Copied!' : 'Copy whole ticket');
  }

  function TicketSheet({ s, actions }) {
    switch (s.ticketFlow) {
      case 'needkey': return e(KeyForm, { s, actions });
      case 'running': return e(Running, { s, actions });
      case 'error': return e(ErrorView, { s, actions });
      case 'done': return e(Draft, { s, actions });
      default: return null;
    }
  }

  window.TicketSheet = TicketSheet;
})();
