// Admin-only pieces: notice bar, spectator bar, kick button. Rendered only with a verified admin key.
import { useState } from 'preact/hooks';
import { ui } from './i18n';

/** Inline notice composer: send to the current room or to every room. */
export function AnnounceBar(props: { inRoom: boolean; onSend: (message: string, all: boolean) => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (all: boolean) => {
    const m = text.trim();
    if (!m || busy) return;
    setBusy(true);
    try {
      await props.onSend(m, all);
      setText('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="ann-bar">
      <span class="admin-tag">{ui('annBtn')}</span>
      <input
        class="field ann-input"
        value={text}
        maxLength={200}
        placeholder={ui('annPh')}
        autoFocus
        onInput={(e) => setText((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => {
          // Escape is left alone so the boss key (Esc Esc) still works while typing a notice.
          if (e.key === 'Enter') {
            e.stopPropagation();
            send(!props.inRoom);
          }
        }}
      />
      {props.inRoom && (
        <button class="act" disabled={busy || !text.trim()} onClick={() => send(false)}>
          {ui('annRoom')}
        </button>
      )}
      <button class="act" disabled={busy || !text.trim()} onClick={() => send(true)}>
        {ui('annAll')}
      </button>
      <button class="act" onClick={props.onClose}>
        {ui('close')}
      </button>
    </div>
  );
}

/** Read-only spectator controls shown instead of the action bar. */
export function SpectatorBar(props: { code: string; onForce: () => void; onAnnounce: () => void; onDelete: () => void; onHome: () => void }) {
  const [ask, setAsk] = useState(false);
  return (
    <div class="spec-bar">
      <span class="spec-tag">{ui('watching')}</span>
      <span class="dim">{props.code}</span>
      <button class="act" onClick={props.onForce}>
        {ui('forceTurn')}
      </button>
      <button class="act" onClick={props.onAnnounce}>
        {ui('annBtn')}
      </button>
      {ask ? (
        <>
          <span class="yellow">{ui('delAsk')}</span>
          <button class="act danger" onClick={props.onDelete}>
            {ui('delYes')}
          </button>
          <button class="act" onClick={() => setAsk(false)}>
            {ui('cancel')}
          </button>
        </>
      ) : (
        <button class="act" onClick={() => setAsk(true)}>
          {ui('delRoom')}
        </button>
      )}
      <button class="act" onClick={props.onHome}>
        {ui('home')}
      </button>
      <span class="dim small">{ui('spectatorHint')}</span>
    </div>
  );
}

/** Kick with an inline confirmation. */
export function KickButton(props: { name: string; onKick: () => void }) {
  const [ask, setAsk] = useState(false);
  if (!ask)
    return (
      <span class="tb danger click" onClick={() => setAsk(true)}>
        {ui('kick')}
      </span>
    );
  return (
    <span class="kick-ask">
      <span class="yellow">{ui('kickAsk', { name: props.name })}</span>
      <span class="tb danger click" onClick={props.onKick}>
        {ui('kick')}
      </span>
      <span class="tb click" onClick={() => setAsk(false)}>
        {ui('cancel')}
      </span>
    </span>
  );
}
