/* IssueFlow — recordings library view. Cards play on click; a right-click (or
   the hover ⋯ button) opens a menu to generate a ticket, reveal, or play. */
(function () {
  const e = React.createElement;
  const { useState, useEffect } = React;
  const Icon = window.Icon;

  function LibThumb({ rec }) {
    if (rec.thumbnail) {
      return e('img', { src: rec.thumbnail, style: { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' } });
    }
    return e('div', { style: { position: 'absolute', inset: 0, background: rec.wall || 'var(--stage-2)', display: 'flex', alignItems: 'center', justifyContent: 'center' } },
      e(Icon, { name: 'film', size: 30, style: { color: 'rgba(255,255,255,.25)' } }));
  }

  // A menu anchored at { x, y } for the recording under the cursor.
  function ContextMenu({ menu, actions, onClose }) {
    useEffect(() => {
      const onKey = (ev) => { if (ev.key === 'Escape') onClose(); };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, []);
    const rec = menu.rec;
    const item = (icon, label, run) => e('button', {
      className: 'ctx-item',
      onClick: () => { onClose(); run(); },
    }, e(Icon, { name: icon, size: 15, className: 'ic' }), label);

    return e('div', { className: 'ctx-scrim', onMouseDown: onClose, onContextMenu: (ev) => { ev.preventDefault(); onClose(); } },
      e('div', {
        className: 'ctx-menu',
        style: { left: menu.x, top: menu.y },
        onMouseDown: (ev) => ev.stopPropagation(),
      },
        item('sparkle', 'Generate ticket', () => actions.createTicketFor(rec)),
        item('play', 'Open in player', () => actions.openRecording(rec)),
        item('folder', 'Reveal in Finder', () => actions.revealRecording(rec)),
      ),
    );
  }

  function Library({ recordings, actions }) {
    const recs = recordings || [];
    const [menu, setMenu] = useState(null); // { x, y, rec }

    // Open the menu at the pointer, clamped so it stays on screen.
    const openMenu = (ev, rec) => {
      ev.preventDefault();
      ev.stopPropagation();
      const x = Math.min(ev.clientX, window.innerWidth - 210);
      const y = Math.min(ev.clientY, window.innerHeight - 140);
      setMenu({ x, y, rec });
    };

    return e('div', { className: 'lib' },
      e('div', { className: 'lib-head' },
        e('h2', null, 'Your recordings'),
        e('span', { className: 'count' }, recs.length + (recs.length === 1 ? ' clip' : ' clips')),
        e('div', { style: { flex: 1 } }),
        e('button', { className: 'btn btn-soft', style: { height: 40 }, onClick: () => actions.openSaveFolder(), title: 'Open the recordings folder in Finder' }, e(Icon, { name: 'folder', size: 16 }), 'Open folder'),
        e('button', { className: 'btn btn-blue', style: { height: 40 }, onClick: actions.newRecording }, e(Icon, { name: 'plus', size: 17 }), 'New recording'),
      ),
      recs.length
        ? e('div', { className: 'lib-grid' },
            recs.map((r) => e('div', {
              key: r.id, className: 'lib-card',
              onClick: () => (actions.openRecording ? actions.openRecording(r) : actions.toast()),
              onContextMenu: (ev) => openMenu(ev, r),
            },
              e('div', { className: 'lib-thumb' },
                e(LibThumb, { rec: r }),
                e('button', {
                  className: 'lib-kebab', title: 'More…',
                  onClick: (ev) => openMenu(ev, r),
                }, e(Icon, { name: 'more', size: 16 })),
                e('span', { className: 'dur' }, r.dur),
                e('div', { className: 'pl' }, e('div', { className: 'pc' }, e(Icon, { name: 'play', size: 18, fill: 'currentColor' }))),
              ),
              e('div', { className: 'lib-info' },
                e('div', { className: 't' }, r.title),
                e('div', { className: 's' }, r.when, e('span', { style: { color: 'var(--faint)' } }, '·'), r.size, r.src ? e('span', { style: { color: 'var(--faint)' } }, '·') : null, r.src || null),
              ),
            )),
          )
        : e('div', { className: 'lib-empty' },
            e(Icon, { name: 'film', size: 40, style: { color: 'var(--faint)' } }),
            e('div', null, 'No recordings yet. Your saved clips will show up here.'),
          ),
      menu ? e(ContextMenu, { menu, actions, onClose: () => setMenu(null) }) : null,
    );
  }

  window.Library = Library;
})();
