import { Parser } from 'htmlparser2';

export interface PageMetadata {
  title: string;
  description: string;
}

const ignored = new Set(['script', 'style', 'noscript', 'template', 'svg', 'nav', 'footer', 'aside', 'form']);
const fields = new Set(['og:title', 'twitter:title', 'og:description', 'twitter:description', 'description']);

function clean(value: string, limit: number): string {
  const text = value.replace(/[\s\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim();
  return text.length <= limit ? text : `${text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '')}…`;
}

/** Keep only publisher-provided text. No script execution, resource loads or model calls. */
export function extractMetadata(html: string): PageMetadata | null {
  const values = new Map<string, string>();
  let skipDepth = 0;
  let field = '';
  let text = '';

  function save(key: string, value: string) {
    if (values.has(key)) return;
    const cleaned = clean(value, key.includes('title') || key === 'h1' ? 160 : 400);
    if (cleaned) values.set(key, cleaned);
  }

  new Parser({
    onopentag(name, attrs) {
      if (skipDepth || ignored.has(name) || 'hidden' in attrs || attrs['aria-hidden'] === 'true') {
        skipDepth++;
        return;
      }
      if (name === 'meta') {
        const key = (attrs.property ?? attrs.name ?? '').toLowerCase();
        if (fields.has(key) && attrs.content) save(key, attrs.content);
      } else if (name === 'title' || name === 'h1' || name === 'p') {
        field = name;
        text = '';
      } else if (name === 'br' && field) {
        text += ' ';
      }
    },
    ontext(chunk) {
      if (field && !skipDepth) text += chunk;
    },
    onclosetag(name) {
      if (skipDepth) {
        skipDepth--;
      } else if (name === field) {
        save(field, text);
        field = '';
      }
    },
  }).end(html);

  const first = (...keys: string[]) => keys.map((key) => values.get(key)).find(Boolean) ?? '';
  const title = first('og:title', 'twitter:title', 'title', 'h1');
  const description = first('og:description', 'description', 'twitter:description', 'p');
  if (!title && !description) return null;
  return { title, description: description === title ? '' : description };
}
