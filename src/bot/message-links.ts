import type { MessageEntity } from 'grammy/types';

interface MessageText {
  text: string;
  entities?: MessageEntity[];
}

const MAX_LINKS = 3;
const visibleUrl = /(?<![\p{L}\p{N}_@/])(?:https?:\/\/|www\.)[^\s<>"`]+/giu;

function trimPunctuation(raw: string): string {
  let link = raw.replace(/[.,;:!?'"’”»]+$/u, '');
  for (const [open, close] of [
    ['(', ')'],
    ['[', ']'],
  ] as const) {
    const extra = link.split(close).length - link.split(open).length;
    if (extra > 0 && link.endsWith(close.repeat(extra))) link = link.slice(0, -extra);
  }
  return link;
}

/** Separate original text, model input and network destinations before any enrichment. */
export function prepareMessage(parts: MessageText[], transcript: string | null) {
  const links = new Map<string, URL>();
  const bodies: string[] = [];
  const notes: string[] = [];

  function add(raw: string) {
    if (links.size === MAX_LINKS) return;
    const url = URL.parse(/^[a-z][\w+.-]*:/i.test(raw) ? raw : `https://${raw}`);
    if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) return;
    // Fragments share a response. Keep the first one for the clickable email link.
    const key = url.href.split('#', 1)[0]!;
    if (!links.has(key)) links.set(key, url);
  }

  function processPart({ text, entities = [] }: MessageText, fromTelegram: boolean) {
    let cursor = 0;
    let note = '';
    const hidden = new Set<string>();

    // Telegram offsets are UTF-16 code units, the same units used by String.slice.
    // Scan uncovered text too, including older persisted captions without entities.
    function plain(chunk: string) {
      return chunk.replace(visibleUrl, (raw) => {
        if (fromTelegram) add(trimPunctuation(raw));
        return ' ';
      });
    }
    for (const entity of entities) {
      if (entity.type !== 'url' && entity.type !== 'text_link') continue;
      if (entity.offset < cursor) continue;
      note += plain(text.slice(cursor, entity.offset));
      cursor = entity.offset + entity.length;
      const label = text.slice(entity.offset, cursor);
      const target = entity.type === 'text_link' ? entity.url : label;
      if (entity.type === 'text_link' && label !== target) hidden.add(target);
      add(target);
      note += ' ';
    }
    note += plain(text.slice(cursor));
    bodies.push([text, ...hidden].join('\n'));
    if (note !== text) {
      note = note
        .replace(/[ \t]+/g, ' ')
        .replace(/[\s(<[]+[.,;:!?)>\]]*$/u, '')
        .trim();
      if (!/[\p{L}\p{N}]/u.test(note)) return;
    }
    notes.push(note);
  }

  // Transcription is model output. Never initiate a request based on its guesses.
  if (transcript) processPart({ text: transcript }, false);
  for (const part of parts) processPart(part, true);
  return { body: bodies.join('\n\n'), note: notes.join('\n\n'), links: [...links.values()] };
}
