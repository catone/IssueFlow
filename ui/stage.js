/* IssueFlow — preview stage + countdown + floating recording controls.
   Renders s.previewStream when present; falls back to a placeholder. */
(function () {
  const e = React.createElement;
  const { useRef, useEffect } = React;
  const Icon = window.Icon;

  // <video> bound to a MediaStream
  function StreamVideo({ stream, className }) {
    const ref = useRef(null);
    useEffect(() => {
      const el = ref.current;
      if (!el) return;
      if (el.srcObject !== stream) el.srcObject = stream;
      if (stream) el.play().catch(() => {});
    }, [stream]);
    return e('video', {
      ref, className, muted: true, playsInline: true, autoPlay: true,
    });
  }

  function Countdown({ n }) {
    return e('div', { className: 'countdown' },
      e('div', { className: 'cd-num', key: n }, n),
      e('div', { className: 'cd-hint' }, 'Get ready… (Esc to cancel)'),
    );
  }

  function StageEmpty() {
    return e('div', { className: 'stage-empty' },
      e('div', { className: 'ring' }, e(Icon, { name: 'monitor', size: 26 })),
      e('p', null, 'Pick a source to see the preview.'),
    );
  }

  function Stage({ s, set, actions }) {
    const stageRef = useRef(null);
    const recording = s.flow === 'recording' || s.flow === 'paused' || s.flow === 'stopping';

    const scene = s.previewStream
      ? e(StreamVideo, { stream: s.previewStream, className: 'preview' })
      : e(StageEmpty, null);

    return e('div', { className: 'stage', ref: stageRef },
      scene,
      // recording / source tag
      recording
        ? e('div', { className: 'stage-tag' },
            e('div', { className: 'dot', style: { background: s.flow === 'paused' ? '#ef7f21' : '#e8212d', animation: s.flow === 'paused' ? 'none' : 'blink 1.4s infinite' } }),
            s.flow === 'paused' ? 'Paused' : s.flow === 'stopping' ? 'Finishing…' : 'Recording',
            e('span', { style: { fontFamily: 'var(--mono)', opacity: .85, marginLeft: 4 } }, actions.fmt(s.elapsed)),
          )
        : null,
      // countdown
      s.flow === 'countdown' && s.countdownN > 0 ? e(Countdown, { n: s.countdownN }) : null,
      // floating control (loom-style)
      (s.flow === 'recording' || s.flow === 'paused') && s.floatingOn
        ? e('div', { className: 'floatbar' },
            e('span', { className: 'fled', style: s.flow === 'paused' ? { background: '#ef7f21', animation: 'none' } : {} }),
            e('span', { className: 'ftimer' }, actions.fmt(s.elapsed)),
            e('div', { className: 'fsep' }),
            e('button', { className: 'fbtn', onClick: actions.togglePause, title: s.flow === 'paused' ? 'Resume' : 'Pause' },
              e(Icon, { name: s.flow === 'paused' ? 'play' : 'pause', size: 18, fill: s.flow === 'paused' ? 'currentColor' : 'none' })),
            e('button', { className: 'fbtn stop', onClick: actions.stop, title: 'Stop & save' }, e('div', { style: { width: 13, height: 13, borderRadius: 3, background: '#fff' } })),
            e('button', { className: 'fbtn danger', onClick: actions.discardRecording, title: 'Discard' }, e(Icon, { name: 'trash', size: 17 })),
          )
        : null,
    );
  }

  window.Stage = Stage;
})();
