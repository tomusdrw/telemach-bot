import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { requestFailureReason } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { extractMetadata, type PageMetadata } from './page-metadata.js';

export interface LinkPreview extends PageMetadata {
  hostname: string;
}

const MAX_BYTES = 256 * 1024;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 3000;

// Exclude special-purpose ranges (IANA), multicast and cloud infrastructure.
const blocked = new BlockList();
for (const [network, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const) {
  blocked.addSubnet(network, bits);
}
blocked.addAddress('168.63.129.16');
blocked.addSubnet('2001::', 23, 'ipv6');
blocked.addSubnet('2001:db8::', 32, 'ipv6');
blocked.addSubnet('2002::', 16, 'ipv6');
blocked.addSubnet('3fff::', 20, 'ipv6');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

function isPublic({ address, family }: dns.LookupAddress): boolean {
  if (isIP(address) !== family) return false;
  if (family === 4) return !blocked.check(address);
  return globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

// Validate inside the socket's lookup so there is no second DNS resolution between
// the check and the connection. Node can request one address or the whole list.
const publicLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { all: true }, (err, records) => {
    if (err) return callback(err, '');
    const first = records[0];
    if (!first || !records.every(isPublic)) return callback(new Error('Non-public destination'), '');
    if (options.all) return callback(null, records);
    callback(null, first.address, first.family);
  });
};

function allowed(url: URL): boolean {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.username || url.password || url.port) return false;
  const host = url.hostname.replace(/\.$/, '');
  // IP literals bypass Node's lookup hook. Only accept fully qualified domain names.
  return (
    host.includes('.') &&
    !isIP(host) &&
    !host.startsWith('[') &&
    !/\.(?:localhost|local|internal|home\.arpa|onion)$/.test(host)
  );
}

function request(url: URL, signal: AbortSignal): Promise<http.IncomingMessage> {
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    client
      .get(
        url,
        {
          agent: false,
          lookup: publicLookup,
          signal,
          headers: {
            Accept: 'text/html, application/xhtml+xml',
            'Accept-Encoding': 'identity',
            'User-Agent': 'TelemachBot/1.0 (link preview)',
          },
        },
        resolve,
      )
      .on('error', reject);
  });
}

async function readPrefix(response: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let remaining = MAX_BYTES;
  for await (const chunk of response) {
    chunks.push(chunk.subarray(0, remaining));
    remaining -= chunk.length;
    if (remaining <= 0) break;
  }
  const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(response.headers['content-type'] ?? '')?.[1];
  return new TextDecoder(charset).decode(Buffer.concat(chunks));
}

export async function previewLink(source: URL): Promise<LinkPreview | null> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = source;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!allowed(url)) return null;
      const res = await request(url, signal);
      try {
        const { location, 'content-type': type, 'content-encoding': encoding } = res.headers;
        if (location && [301, 302, 303, 307, 308].includes(res.statusCode ?? 0)) {
          const next = new URL(location, url);
          if (url.protocol === 'https:' && next.protocol !== 'https:') return null;
          url = next;
          continue;
        }
        if (res.statusCode !== 200 || (encoding && encoding !== 'identity')) return null;
        if (!type || !/^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(type)) return null;
        const metadata = extractMetadata(await readPrefix(res));
        return metadata && { hostname: url.hostname, ...metadata };
      } finally {
        res.destroy();
      }
    }
  } catch (error) {
    const reason = requestFailureReason(signal.aborted ? signal.reason : error);
    logger.warn({ hostname: url.hostname, reason }, 'Link preview failed');
  }
  return null;
}
