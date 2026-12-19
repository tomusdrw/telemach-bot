import { describe, expect, it } from 'vitest';
import { prepareMessage } from '../../src/bot/message-links.js';

describe('prepareMessage', () => {
  it('keeps prose intact with no links', () => {
    const text = ' Check this\n\nTODAY! ';
    expect(prepareMessage([{ text }], null)).toEqual({ body: text, note: text, links: [] });
  });

  it('removes all URLs from the model input, deduplicates fragments and caps requests per email', () => {
    const text = 'Read (https://EXAMPLE.com/a_(b)). https://example.com/a_(b)#top';
    const caption = 'https://other.example/path?q=1&x=2 www.third.example https://fourth.example';
    const { body, note, links } = prepareMessage([{ text }, { text: caption }], null);
    expect(body).toBe(`${text}\n\n${caption}`);
    expect(note).toBe('Read');
    expect(links.map((u) => u.href)).toEqual([
      'https://example.com/a_(b)',
      'https://other.example/path?q=1&x=2',
      'https://www.third.example/',
    ]);
  });

  it('uses Telegram UTF-16 offsets, retaining hidden targets and exact punctuation in URL entities', () => {
    const text = '📌 article or example.com/a!';
    const result = prepareMessage(
      [
        {
          text,
          entities: [
            { type: 'text_link', offset: 3, length: 7, url: 'https://example.org/article#intro' },
            { type: 'url', offset: 14, length: 14 },
          ],
        },
      ],
      null,
    );
    expect(result.body).toBe(`${text}\nhttps://example.org/article#intro`);
    expect(result.note).toBe('📌 or');
    expect(result.links.map((u) => u.href)).toEqual([
      'https://example.org/article#intro',
      'https://example.com/a!',
    ]);
  });

  it('does not request URLs produced by transcription or embedded inside a masked link label', () => {
    const text = 'https://label.example';
    const { body, links, note } = prepareMessage(
      [
        {
          text,
          entities: [{ type: 'text_link', offset: 0, length: text.length, url: 'https://real.example' }],
        },
      ],
      'See https://transcript.example',
    );
    expect(body).toContain('See https://transcript.example');
    expect(body).toContain('https://real.example');
    expect(note).toBe('See');
    expect(links.map((u) => u.hostname)).toEqual(['real.example']);
  });

  it('keeps malformed and authenticated links out of the models and preview requests', () => {
    const text = 'https://bad:port/ https://name:password@example.com';
    expect(prepareMessage([{ text }], null)).toEqual({ body: text, note: '', links: [] });
  });

  it('does not turn a www prefix inside an email address or an FTP URL into an HTTPS request', () => {
    const text = 'info@www.example.com ftp://www.example.net/doc';
    expect(prepareMessage([{ text }], null).links).toEqual([]);
  });

  it('handles link-only messages with wrappers or repeated links without inventing a note', () => {
    const { note, links } = prepareMessage(
      [{ text: '🔗 <https://example.org/>\nhttps://example.org/' }],
      null,
    );
    expect(note).toBe('');
    expect(links).toHaveLength(1);
  });
});
