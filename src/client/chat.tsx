// Party mini chat: a one-line composer under the header plus helpers shared with the log.
import { useState } from 'preact/hooks';
import type { ChatMsg } from '../shared/api';
import { ui } from './i18n';

/** Same limit as the server (CHAT_MAX). */
export const CHAT_MAX = 120;

/** Log text for one chat line: shown exactly as typed, never translated. */
export const chatLine = (c: ChatMsg): string => `@${c.name}: ${c.text}`;

/**
 * `say <text>` always chats. `c <text>` chats too, except `c <number>`, which stays
 * the short form of `choose <n>`. Returns the message, or null when it is not chat.
 */
export function chatText(raw: string): string | null {
  const m = /^(say|c)(?:\s+([\s\S]*))?$/i.exec(raw.trim());
  if (!m) return null;
  const rest = (m[2] ?? '').trim();
  if (m[1].toLowerCase() === 'c' && (rest === '' || /^\d+$/.test(rest))) return null;
  return rest;
}

export function ChatBar(props: { onSend: (text: string) => Promise<boolean>; onClose: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const m = text.trim();
    if (!m || busy) return;
    setBusy(true);
    try {
      if (await props.onSend(m)) setText('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="chat-bar">
      <span class="chat-tag">[CHAT]</span>
      <input
        class="field chat-input"
        value={text}
        maxLength={CHAT_MAX}
        placeholder={ui('chatPh')}
        autoFocus
        onInput={(e) => setText((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => {
          // Escape bubbles up so the boss key (Esc Esc) still works while typing.
          if (e.key === 'Enter') {
            e.stopPropagation();
            send();
          }
        }}
      />
      <span class="dim small chat-count">
        {text.length}/{CHAT_MAX}
      </span>
      <button class="act" disabled={busy || !text.trim()} onClick={send}>
        {ui('chatSend')}
      </button>
      <span class="tb" onClick={props.onClose}>
        {ui('close')}
      </span>
    </div>
  );
}
