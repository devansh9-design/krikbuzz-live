// gzip for responses (SPEC 3.3): one valid stream made from pieces that were compressed
// separately, and whole JSON bodies. Everything large is compressed on zlib's own threads.

import { promisify } from 'node:util';
import { constants, crc32, deflateRaw, gzip, inflateRaw } from 'node:zlib';
import type { FastifyReply, FastifyRequest } from 'fastify';

const deflate = promisify(deflateRaw) as (data: Buffer, options: object) => Promise<Buffer>;
const inflate = promisify(inflateRaw) as (data: Buffer, options: object) => Promise<Buffer>;
const gzipAsync = promisify(gzip) as (data: string | Buffer) => Promise<Buffer>;

/** Ends on a whole byte and isn't marked as the last, so another piece can follow it. */
const JOINABLE = { finishFlush: constants.Z_SYNC_FLUSH };

/** Compressed on its own, so it can be joined to any others. */
export interface Piece {
  data: Buffer;
  /** Of the uncompressed bytes. */
  crc: number;
  length: number;
}

export async function compressPiece(text: string): Promise<Piece> {
  const bytes = Buffer.from(text);
  const compressed = await deflate(bytes, JOINABLE);
  // zlib's result can be a small part of a larger buffer, all of which would stay in memory.
  const data = Buffer.allocUnsafeSlow(compressed.length);
  compressed.copy(data);
  return { data, crc: crc32(bytes), length: bytes.length };
}

export const readPiece = (piece: Piece): Promise<Buffer> => inflate(piece.data, JOINABLE);

const GZIP_HEADER = Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]);

/** A few bytes as a deflate block that isn't compressed. */
function stored(bytes: Buffer, isLast: boolean): Buffer {
  const head = Buffer.alloc(5);
  head.writeUInt8(isLast ? 1 : 0, 0);
  head.writeUInt16LE(bytes.length, 1);
  head.writeUInt16LE(~bytes.length & 0xffff, 3);
  return Buffer.concat([head, bytes]);
}

/** One gzip stream with a single header and checksum. Pieces with nothing in them are left out. */
export async function* joinGzip(start: string, pieces: AsyncIterable<Piece>, separator: string, end: string): AsyncGenerator<Buffer> {
  let crc = 0;
  let length = 0;
  const plain = (text: string, isLast = false) => {
    const bytes = Buffer.from(text);
    crc = crc32(bytes, crc);
    length += bytes.length;
    return stored(bytes, isLast);
  };
  let before: Buffer = Buffer.concat([GZIP_HEADER, plain(start)]);
  let isFirst = true;
  for await (const piece of pieces) {
    if (piece.length === 0) continue;
    if (!isFirst) before = plain(separator);
    isFirst = false;
    crc = joinCrc(crc, piece.crc, piece.length);
    length += piece.length;
    yield Buffer.concat([before, piece.data]);
  }
  const last = plain(end, true);
  const trailer = Buffer.alloc(8);
  trailer.writeUInt32LE(crc, 0);
  trailer.writeUInt32LE(length % 2 ** 32, 4);
  yield Buffer.concat([...(isFirst ? [before] : []), last, trailer]);
}

/** The same text, for a client that doesn't accept gzip. */
export async function* joinPlain(start: string, pieces: AsyncIterable<Piece>, separator: string, end: string): AsyncGenerator<Buffer> {
  let before = start;
  let isFirst = true;
  for await (const piece of pieces) {
    if (piece.length === 0) continue;
    if (!isFirst) before = separator;
    isFirst = false;
    yield Buffer.concat([Buffer.from(before), await readPiece(piece)]);
  }
  yield Buffer.from(isFirst ? start + end : end);
}

// ---- The checksum of two joined texts, from the checksum of each. This is zlib's own
// crc32_combine, which Node doesn't offer: arithmetic on polynomials modulo the CRC-32 one,
// with the highest power in the lowest bit.

const POLYNOMIAL = 0xedb88320;

function multiply(a: number, b: number): number {
  let product = 0;
  for (let bit = 0x80000000; bit !== 0; bit >>>= 1) {
    if (a & bit) product ^= b;
    b = b & 1 ? (b >>> 1) ^ POLYNOMIAL : b >>> 1;
  }
  return product >>> 0;
}

export function joinCrc(first: number, second: number, secondLength: number): number {
  // Moves the first text's checksum along by 8 bits for each byte of the second.
  let shift = 0x80000000; // 1
  let power = 0x00800000; // x to the power of 8, then 16, 32 and so on
  for (let left = secondLength; left > 0; left = Math.floor(left / 2)) {
    if (left % 2 === 1) shift = multiply(power, shift);
    power = multiply(power, power);
  }
  return (multiply(shift, first) ^ second) >>> 0;
}

// ---- Whole responses

/** Smaller ones would save next to nothing. */
const MIN_BYTES = 1024;

export function acceptsGzip(request: FastifyRequest): boolean {
  const header = request.headers['accept-encoding'];
  const weights = new Map(
    String(header ?? '').toLowerCase().split(',').map((each) => {
      const [name, ...parameters] = each.split(';').map((part) => part.trim());
      const weight = parameters.find((parameter) => parameter.startsWith('q='))?.slice(2);
      return [name, weight === undefined ? 1 : Number(weight)] as const;
    }),
  );
  return (weights.get('gzip') ?? weights.get('*') ?? 0) > 0;
}

/** For caches: the body depends on what the client accepts. */
export const VARY = { Vary: 'Accept-Encoding' };

/** An onSend hook. Streams and anything already compressed are left alone. */
export async function compressJson(request: FastifyRequest, reply: FastifyReply, payload: unknown): Promise<unknown> {
  const isJson = String(reply.getHeader('content-type')).startsWith('application/json');
  if (typeof payload !== 'string' || !isJson || Buffer.byteLength(payload) <= MIN_BYTES) return payload;
  reply.headers(VARY);
  if (!acceptsGzip(request)) return payload;
  const compressed = await gzipAsync(payload);
  // Fastify sets the new length itself.
  reply.removeHeader('content-length').header('Content-Encoding', 'gzip');
  return compressed;
}
