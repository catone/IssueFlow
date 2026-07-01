/* MyScreen — setup panel: compact rows + left-opening popovers, no scrolling */
(function () {
  const e = React.createElement;
  const { useState, useEffect } = React;
  const Icon = window.Icon;
  const { Toggle, LevelMeter } = window;

  function Sec({ title, children }) {
    return e('div', { className: 'sec' },
      e('div', { className: 'sec-head' }, e('div', { className: 'sec-title' }, title)),
      children,
    );
  }

  function Seg({ value, options, onChange }) {
    return e('div', { className: 'seg' },
      options.map((o) => e('button', {
        key: o.v, className: value === o.v ? 'sel' : '', onClick: () => onChange(o.v),
      }, o.label)),
    );
  }

  function ModeCard({ icon, label, active, onClick }) {
    return e('button', { className: 'mode' + (active ? ' active' : ''), onClick },
      e(Icon, { name: icon, size: 21, strokeWidth: 1.7, className: 'ic' }),
      e('div', { className: 'lbl' }, label),
    );
  }

  /* a compact device row: icon · title/sub · (extra) · toggle · chevron.
     Clicking the row (not the toggle) opens its popover. */
  function DevRow({ icon, title, sub, on, onToggle, disabled, noToggle, extra, open, onOpen, popover, dir }) {
    return e('div', { className: 'rowwrap' },
      e('div', {
        className: 'devrow' + (on ? ' on' : '') + (disabled ? ' disabled' : '') + (open ? ' open' : ''),
        role: 'button', tabIndex: disabled ? -1 : 0,
        onClick: disabled ? undefined : onOpen,
        onKeyDown: disabled ? undefined : (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onOpen(); } },
      },
        e('div', { className: 'ic-wrap' }, e(Icon, { name: icon, size: 18 })),
        e('div', { className: 'tx' },
          e('div', { className: 't' }, title),
          sub ? e('div', { className: 's' }, sub) : null,
        ),
        extra || null,
        noToggle ? null : e(Toggle, { on, onChange: disabled ? () => {} : onToggle }),
        e(Icon, { name: 'chevright', size: 14, className: 'chev' }),
      ),
      open ? e(Popover, { dir }, popover) : null,
    );
  }

  function Popover({ dir = 'down', children }) {
    return e('div', { className: 'pop ' + dir, onClick: (ev) => ev.stopPropagation() }, children);
  }

  function PopRow({ title, sub, on, onChange }) {
    return e('div', { className: 'trow', style: { padding: 0 } },
      e('div', { className: 'tx' },
        e('div', { className: 't', style: { fontSize: 13 } }, title),
        sub ? e('div', { className: 's' }, sub) : null,
      ),
      e(Toggle, { on, onChange }),
    );
  }

  // Linear-ticket settings popover: Claude API key + model, persisted to settings.
  function TicketSettings({ s, actions }) {
    const [key, setKey] = useState(s.claudeApiKey || '');
    const [model, setModel] = useState(s.claudeModel || 'claude-opus-4-8');
    const [saved, setSaved] = useState(false);
    const save = async () => {
      await actions.setTicketConfig({ claudeApiKey: key.trim(), claudeModel: model });
      setSaved(true); setTimeout(() => setSaved(false), 1600);
    };
    return e(React.Fragment, null,
      e('div', { className: 'pop-title' }, 'Linear ticket'),
      e('div', { className: 'field-note' },
        'After a recording, “Create ticket” transcribes your narration on-device, then sends the transcript and a few frames to Claude to draft a Linear ticket.'),
      e('div', { style: { marginTop: 8 } },
        e('div', { className: 'field-lbl' }, 'Claude API key'),
        e('input', {
          type: 'password', value: key, placeholder: 'sk-ant-…',
          onChange: (ev) => setKey(ev.target.value),
          style: { width: '100%', height: 34, borderRadius: 8, border: '1px solid var(--border)', padding: '0 10px', fontSize: 12.5, fontFamily: 'var(--mono)' },
        }),
      ),
      e('div', { style: { marginTop: 8 } },
        e('div', { className: 'field-lbl' }, 'Model'),
        e('select', {
          value: model, onChange: (ev) => setModel(ev.target.value),
          style: { width: '100%', height: 34, borderRadius: 8, border: '1px solid var(--border)', padding: '0 8px', fontSize: 12.5 },
        },
          e('option', { value: 'claude-opus-4-8' }, 'Claude Opus 4.8 — best quality'),
          e('option', { value: 'claude-sonnet-4-6' }, 'Claude Sonnet 4.6 — faster & cheaper'),
        ),
      ),
      e('button', { className: 'pop-action', onClick: save, style: { marginTop: 10 } },
        e(Icon, { name: saved ? 'check' : 'sparkle', size: 14 }), saved ? 'Saved' : 'Save'),
      e('div', { className: 'pop-div' }),
      e('button', { className: 'pop-action', onClick: () => actions.openTemplates() },
        e(Icon, { name: 'film', size: 14 }), 'Edit ticket templates'),
    );
  }

  function SetupPanel({ s, set, actions }) {
    const [pop, setPop] = useState(null); // mic | sys | output | share | ticket
    const toggle = (k) => setPop(pop === k ? null : k);

    // close popovers on Escape or when flow changes away from ready
    useEffect(() => {
      function onKey(ev) { if (ev.key === 'Escape') setPop(null); }
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, []);
    useEffect(() => { if (s.flow !== 'ready') setPop(null); }, [s.flow]);

    const micLabel = (s.mics.find((m) => m.deviceId === s.micDeviceId) || {}).label || 'Default microphone';
    const micSub = s.micOn ? micLabel : 'Muted';
    const qualityLabel = s.quality === 'fast' ? 'Fast' : s.quality === 'small' ? 'Smaller file' : 'Balanced';

    return e('div', { className: 'panel-fit' + (s.flow === 'recording' || s.flow === 'paused' ? ' dim-setup' : '') },
      pop ? e('div', { className: 'pop-scrim', onClick: () => setPop(null) }) : null,

      // ── Record ──
      e(Sec, { title: 'Record' },
        e('div', { className: 'modes' },
          e(ModeCard, { icon: 'monitor', label: 'Full screen', active: s.mode === 'screen', onClick: () => actions.setMode('screen') }),
          e(ModeCard, { icon: 'appwindow', label: 'App window', active: s.mode === 'window', onClick: () => actions.setMode('window') }),
        ),
        s.source
          ? e('div', { className: 'src-row', onClick: actions.openPicker, role: 'button', tabIndex: 0,
              onKeyDown: (ev) => { if (ev.key === 'Enter') actions.openPicker(); } },
              e('div', { className: 'src-thumb' },
                s.source.thumbnail
                  ? e('img', { src: s.source.thumbnail, style: { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' } })
                  : e('div', { style: { position: 'absolute', inset: 0, background: s.source.wall || 'linear-gradient(135deg,#2b6f8e,#16303f)' } }),
              ),
              e('div', { className: 'src-meta' },
                e('div', { className: 't' }, s.mode === 'window' ? s.source.app : s.source.title),
                e('div', { className: 's' }, s.mode === 'window' ? s.source.title : s.source.sub),
              ),
              e(Icon, { name: 'chevright', size: 16, className: 'chev' }),
            )
          : null,
      ),

      // ── Input ──
      e(Sec, { title: 'Input' },
        e(DevRow, {
          icon: s.micOn ? 'mic' : 'micoff', title: 'Microphone', sub: micSub,
          on: s.micOn, onToggle: (v) => { set({ micOn: v }); if (v) actions.probeMic(); },
          open: pop === 'mic', onOpen: () => toggle('mic'), dir: 'down',
          popover: e(React.Fragment, null,
            e('div', { className: 'pop-title' }, 'Microphone'),
            e('select', { className: 'select', value: s.micDeviceId, onChange: (ev) => set({ micDeviceId: ev.target.value }) },
              e('option', { value: '' }, 'Default microphone'),
              s.mics.map((m) => e('option', { key: m.deviceId, value: m.deviceId }, m.label))),
            e('div', null,
              e('div', { className: 'field-lbl' }, 'Input level'),
              e(LevelMeter, { active: s.micOn, deviceId: s.micDeviceId }),
            ),
          ),
        }),
        e(DevRow, {
          icon: 'volume', title: 'System audio', sub: 'Not available on this Mac',
          on: false, noToggle: true,
          open: pop === 'sys', onOpen: () => toggle('sys'), dir: 'down',
          extra: e('span', { className: 'row-badge' }, 'Info'),
          popover: e(React.Fragment, null,
            e('div', { className: 'pop-title' }, 'System audio'),
            e('div', { className: 'field-note' },
              'Capturing your Mac’s own sound needs an extra macOS audio helper. Your recording will continue without it.'),
          ),
        }),
      ),

      // ── Output ──
      e(Sec, { title: 'Output' },
        e(DevRow, {
          icon: 'film',
          title: (s.format === 'mp4' ? 'MP4' : 'WebM') + ' · ' + qualityLabel,
          sub: s.folder,
          noToggle: true,
          open: pop === 'output', onOpen: () => toggle('output'), dir: 'up',
          popover: e(React.Fragment, null,
            e('div', { className: 'pop-title' }, 'Output'),
            e('div', null,
              e('div', { className: 'field-lbl' }, 'Format'),
              e(Seg, { value: s.format, onChange: (v) => set({ format: v }), options: [{ v: 'mp4', label: 'MP4' }, { v: 'webm', label: 'WebM' }] }),
            ),
            e('div', null,
              e('div', { className: 'field-lbl' }, 'Quality'),
              e(Seg, {
                value: s.quality, onChange: (v) => set({ quality: v }),
                options: [{ v: 'fast', label: 'Fast' }, { v: 'balanced', label: 'Balanced' }, { v: 'small', label: 'Smaller' }],
              }),
              e('div', { className: 'field-note', style: { marginTop: 6 } },
                s.quality === 'fast' ? 'Quickest to save · larger file.' :
                s.quality === 'small' ? 'Slower to save · smallest file.' :
                'Recommended — good quality, reasonable size.'),
            ),
            e('div', null,
              e('div', { className: 'field-lbl' }, 'Save to'),
              e('div', { className: 'folder' },
                e(Icon, { name: 'folder', size: 16, className: 'ic' }),
                e('span', { className: 'path' }, s.folder),
                e('button', { className: 'link-btn', onClick: actions.chooseFolder || (() => actions.toast()) }, 'Change'),
              ),
            ),
            e(PopRow, { title: '3-2-1 countdown', sub: 'Before recording starts', on: s.countdownOn, onChange: (v) => set({ countdownOn: v }) }),
            e('div', { className: 'pop-div' }),
            e('div', { className: 'pop-title', style: { color: 'var(--muted)' } }, 'Advanced'),
            e(PopRow, { title: 'Hardware encoding', sub: 'Beta · faster H.264 on supported Macs', on: s.hwEncode, onChange: (v) => set({ hwEncode: v }) }),
            e(PopRow, { title: 'Floating controls', sub: 'Mini control bar while recording', on: s.floatingOn, onChange: (v) => set({ floatingOn: v }) }),
          ),
        }),
        e(DevRow, {
          icon: 'sparkle', title: 'Linear ticket',
          sub: s.claudeApiKey
            ? ('Claude connected · ' + (s.claudeModel === 'claude-sonnet-4-6' ? 'Sonnet 4.6' : 'Opus 4.8'))
            : 'Add a Claude key to draft tickets',
          noToggle: true,
          open: pop === 'ticket', onOpen: () => toggle('ticket'), dir: 'up',
          popover: e(TicketSettings, { s, actions }),
        }),
      ),
    );
  }

  window.SetupPanel = SetupPanel;
})();
