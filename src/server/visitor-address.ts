import { isIPv4, isIPv6 } from 'node:net';
import type { FastifyRequest } from 'fastify';

/**
 * The visitor's IP address, for limits. On Render every public request comes through
 * Cloudflare, which sets CF-Connecting-IP and refuses a request that brings its own.
 * X-Forwarded-For is never used: a value sent by the visitor is kept in it.
 */
export function visitorAddress(request: FastifyRequest, onRender: boolean): string {
  const header = request.headers['cf-connecting-ip'];
  if (onRender && typeof header === 'string') {
    if (isIPv4(header)) return header;
    if (isIPv6(header)) return networkOf(header);
  }
  return request.socket.remoteAddress ?? 'unknown';
}

/** One visitor usually has a whole /64 of IPv6 addresses, so all of them count as one. */
function networkOf(address: string): string {
  // The URL parser writes an address in one standard way, with at most one "::".
  const [head = '', tail] = new URL(`http://[${address}]`).hostname.slice(1, -1).split('::');
  const before = head.split(':').filter(Boolean);
  const after = (tail ?? '').split(':').filter(Boolean);
  const zeros = Array<string>(8 - before.length - after.length).fill('0');
  return `${[...before, ...zeros, ...after].slice(0, 4).join(':')}::/64`;
}
