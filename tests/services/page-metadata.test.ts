import { describe, expect, it } from 'vitest';
import { extractMetadata } from '../../src/services/page-metadata.js';

describe('page metadata', () => {
  it('prefers Open Graph, decodes entities and flattens control characters', () => {
    const html = `<TITLE>Fallback</TITLE>
      <meta name="twitter:title" content="Card">
      <meta CONTENT="Łódź &amp; Gdańsk&#13;&#10;2026" PROPERTY="OG:TITLE">
      <meta name="description" content="Fallback">
      <meta property="og:description" content="What&#39;s   new?">
      <p>Body</p>`;
    expect(extractMetadata(html)).toEqual({ title: 'Łódź & Gdańsk 2026', description: "What's new?" });
  });

  it('uses the document title and description when social tags are absent', () => {
    expect(extractMetadata('<title>Title</title><meta name=description content="Intro">')).toEqual({
      title: 'Title',
      description: 'Intro',
    });
  });

  it('falls back to a real heading and paragraph, skipping scripts, hidden content and navigation', () => {
    const html = `<script>let x = "<p>secret</p>"</script><style>p {color:red}</style>
      <nav><p>Menu</p></nav><div hidden><p>Hidden</p></div><noscript><p>Enable JS</p></noscript>
      <h1>First <em>steps</em></h1><p>Start <strong>here</strong>.<br>Go on.</p><p>Second</p>`;
    expect(extractMetadata(html)).toEqual({ title: 'First steps', description: 'Start here. Go on.' });
  });

  it('limits untrusted text, omits duplicate descriptions and ignores empty pages', () => {
    const title = extractMetadata(`<title>${'a'.repeat(1000)}</title>`)!.title;
    expect(title.length).toBeLessThanOrEqual(160);
    expect(extractMetadata(`<p>${'b'.repeat(2000)}</p>`)!.description.length).toBeLessThanOrEqual(400);
    expect(extractMetadata('<title>Same</title><p>Same</p>')).toEqual({ title: 'Same', description: '' });
    expect(extractMetadata('<script>Do something</script><div></div>')).toBeNull();
  });
});
