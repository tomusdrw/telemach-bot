import dns from 'node:dns';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../../src/lib/logger.js';
import { previewLink } from '../../src/services/link-preview.js';

const url = new URL('https://example.com/post');
function response(body = '<title>News</title>', statusCode = 200, headers = {}) {
  const stream = Object.assign(Readable.from([Buffer.from(body)]), {
    statusCode,
    headers: { 'content-type': 'text/html; charset=UTF-8', ...headers },
  });
  return (_url: URL, _options: http.RequestOptions, respond: (res: Readable) => void) => {
    respond(stream);
    return new EventEmitter() as http.ClientRequest;
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('previewLink', () => {
  it('uses a fresh connection, the same deadline and a validated lookup for each redirect', async () => {
    const get = vi
      .spyOn(https, 'get')
      .mockImplementationOnce(response('', 302, { location: '/new' }) as any)
      .mockImplementationOnce(response() as any);
    expect(await previewLink(url)).toEqual({ hostname: 'example.com', title: 'News', description: '' });
    expect(get).toHaveBeenCalledTimes(2);
    const [first, second] = get.mock.calls as any;
    expect(second[0].href).toBe('https://example.com/new');
    expect(first[1]).toMatchObject({
      agent: false,
      lookup: expect.any(Function),
      signal: expect.any(AbortSignal),
    });
    expect(second[1].signal).toBe(first[1].signal);
    expect(second[1].lookup).toBe(first[1].lookup);
  });

  it.each([
    'file:///etc/hosts',
    'ftp://example.com',
    'https://user:pass@example.com',
    'http://example.com:8080',
    'http://localhost',
    'http://127.1',
    'https://[::1]',
    'https://[::ffff:10.1.1.1]',
    'https://db',
    'http://metadata.google.internal',
    'https://printer.local.',
    'https://2130706433',
  ])('does not request %s directly or through a redirect', async (location) => {
    const get = vi.spyOn(https, 'get').mockImplementation(response('', 301, { location }) as any);
    const plain = vi.spyOn(http, 'get').mockImplementation(response() as any);
    expect(await previewLink(new URL(location))).toBeNull();
    expect(get).not.toHaveBeenCalled();
    expect(await previewLink(url)).toBeNull();
    expect(get).toHaveBeenCalledTimes(1);
    expect(plain).not.toHaveBeenCalled();
  });

  it('uses neither private DNS results nor a mixed public/private result', async () => {
    const get = vi.spyOn(https, 'get').mockImplementation(response() as any);
    await previewLink(url);
    const lookup: LookupFunction = (get.mock.calls[0]![1] as http.RequestOptions).lookup!;
    const resolve = vi.spyOn(dns, 'lookup');
    const publicIP = { address: '93.184.216.34', family: 4 };
    for (const address of [
      '0.1.2.3',
      '10.0.0.1',
      '100.64.0.1',
      '127.0.0.1',
      '169.254.169.254',
      '172.20.1.1',
      '192.168.9.9',
      '192.0.2.20',
      '198.18.1.2',
      '224.0.0.1',
      '255.255.255.255',
      '::',
      '::1',
      'fc00::5',
      'fe80::1',
      '::ffff:127.0.0.1',
      '64:ff9b::a00:1',
      '2002:a00:1::',
      '2001:db8::1',
    ]) {
      resolve.mockImplementationOnce(((_host: string, _opts: unknown, cb: any) =>
        cb(null, [publicIP, { address, family: address.includes(':') ? 6 : 4 }])) as any);
      const done = vi.fn();
      lookup('example.com', { all: true }, done);
      expect(done.mock.calls[0]?.[0], address).toBeInstanceOf(Error);
    }
    const records = [publicIP, { address: '2606:4700:4700::1111', family: 6 }];
    resolve.mockImplementation(((_host: string, _opts: unknown, cb: any) => cb(null, records)) as any);
    const done = vi.fn();
    lookup('example.com', { all: true }, done);
    expect(done).toHaveBeenCalledWith(null, records);
    lookup('example.com', {}, done);
    expect(done).toHaveBeenCalledWith(null, publicIP.address, 4);
  });

  it('stops redirect loops and disallows HTTPS downgrades', async () => {
    const get = vi.spyOn(https, 'get').mockImplementation(response('', 302, { location: '/again' }) as any);
    expect(await previewLink(url)).toBeNull();
    expect(get.mock.calls.length).toBeLessThanOrEqual(4);
    get.mockImplementationOnce(response('', 302, { location: 'http://example.com/new' }) as any);
    const plain = vi.spyOn(http, 'get').mockImplementation(response() as any);
    expect(await previewLink(url)).toBeNull();
    expect(plain).not.toHaveBeenCalled();
  });

  it('keeps only a bounded prefix even for a chunked response', async () => {
    vi.spyOn(http, 'get').mockImplementation(
      response(`<title>Start</title>${' '.repeat(300000)}<p>End</p>`) as any,
    );
    expect(await previewLink(new URL('http://example.com'))).toMatchObject({
      title: 'Start',
      description: '',
    });
  });

  it('reports the request deadline while waiting for DNS lookup', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const abort = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(abort.signal);
    vi.spyOn(dns, 'lookup').mockImplementation(() => undefined as any);
    const result = previewLink(url);
    expect(timeout).toHaveBeenCalledWith(3000);
    abort.abort(new DOMException('secret', 'TimeoutError'));
    await expect(result).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith(
      { hostname: 'example.com', reason: 'Request timed out' },
      'Link preview failed',
    );
  });

  it('reports the failing redirect host and DNS reason without logging the URL or raw error', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    vi.spyOn(https, 'get')
      .mockImplementationOnce(
        response('', 302, { location: 'https://news.example/private?key=secret' }) as any,
      )
      .mockImplementationOnce(() => {
        throw Object.assign(new Error('https://user:password@news.example/private?key=secret'), {
          code: 'ENOTFOUND',
        });
      });
    expect(await previewLink(url)).toBeNull();
    expect(warn.mock.calls).toEqual([
      [{ hostname: 'news.example', reason: 'DNS lookup failed' }, 'Link preview failed'],
    ]);
  });

  it('keeps invalid redirect targets and unrecognized error details out of diagnostics', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    vi.spyOn(https, 'get')
      .mockImplementationOnce(response('', 302, { location: 'https://[bad]/?secret' }) as any)
      .mockImplementationOnce(() => {
        throw Object.assign(new Error('token=secret'), { code: 'secret' });
      });
    expect(await previewLink(url)).toBeNull();
    expect(await previewLink(url)).toBeNull();
    expect(warn.mock.calls).toEqual([
      [{ hostname: 'example.com', reason: 'Invalid URL' }, 'Link preview failed'],
      [{ hostname: 'example.com', reason: 'Request failed' }, 'Link preview failed'],
    ]);
  });

  it('degrades to null on HTTP errors, binary, encoded or unreadable responses, and network failures', async () => {
    vi.spyOn(https, 'get')
      .mockImplementationOnce(response('no', 403) as any)
      .mockImplementationOnce(response('<title>Image</title>', 200, { 'content-type': 'image/png' }) as any)
      .mockImplementationOnce(response('<title>Zip</title>', 200, { 'content-encoding': 'br' }) as any)
      .mockImplementationOnce(response('<html></html>') as any)
      .mockImplementationOnce(() => {
        throw new Error('network');
      });
    for (let i = 0; i < 5; i++) expect(await previewLink(url)).toBeNull();
  });
});
