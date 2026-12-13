import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { Agent, fetch as publicFetch } from 'undici';

export function isPublicAddress(address: string): boolean {
  try { return ipaddr.process(address.replace(/^\[|\]$/g, '')).range() === 'unicast'; }
  catch { return false; }
}

export function isAllowedUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
    const host = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
    if (isIP(host)) return isPublicAddress(host);
    return host.includes('.') && !/\.(?:localhost|local|internal|home|lan)$/.test(host);
  } catch { return false; }
}

type Address = { address: string; family: number };
export async function resolvePublicAddresses(hostname: string, resolver: (host: string) => Promise<Address[]> = host => lookup(host, { all: true, verbatim: true })): Promise<Address[]> {
  const addresses = await resolver(hostname);
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) throw new Error('Blocked: DNS resolves to a private or reserved address');
  return addresses;
}

// Validate the DNS result used by the socket, so a second lookup cannot rebind it.
const publicAgent = new Agent({ connect: { lookup(hostname, options, callback) {
  resolvePublicAddresses(hostname).then(addresses => {
    const candidates = options.family ? addresses.filter(item => item.family === options.family) : addresses;
    if (!candidates.length) return callback(new Error('No public address for this family'), '', 4);
    if (options.all) callback(null, candidates as any);
    else callback(null, candidates[0].address, candidates[0].family);
  }, error => callback(error, '', 4));
} } });

export async function safeFetchUrl(url: string, options: RequestInit = {}): Promise<Response> {
  if (!isAllowedUrl(url)) throw new Error('Blocked: URL targets a private, reserved, or invalid address');
  return await publicFetch(url, {
    ...options as any,
    dispatcher: publicAgent,
    redirect: 'manual',
    signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(15000),
  }) as unknown as Response;
}

export async function readBoundedBytes(response: Response, maxBytes = 2 * 1024 * 1024): Promise<Buffer> {
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    throw new Error('Response is too large');
  }
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new Error('Response is too large');
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

export async function readBoundedText(response: Response, maxBytes?: number): Promise<string> {
  return (await readBoundedBytes(response, maxBytes)).toString('utf8');
}
