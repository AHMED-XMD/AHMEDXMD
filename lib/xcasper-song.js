'use strict';

const { MiB, downloadMediaBounded } = require('./media-budget');
const XCASPER_ORIGIN = 'https://ytm.xcasper.tech';
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const MAX_BYTES = 20 * MiB;
const clients = new WeakMap();
const CAREFREE_ID = 'sMcWOaJFuw0';
const CAREFREE_PUBLISHER_MP3 = 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Carefree.mp3';

class CasperAudioError extends Error {
  constructor(code) { super(code); this.code = code; }
}

function looksLikeMp3(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 512) return false;
  let at = 0;
  if (bytes.toString('ascii', 0, 3) === 'ID3') {
    const parts = [bytes[6], bytes[7], bytes[8], bytes[9]];
    if (parts.some(n => n > 127)) return false;
    at = 10 + parts.reduce((size, n) => size * 128 + n, 0) + (bytes[5] & 0x10 ? 10 : 0);
  }
  const flags = bytes[at + 1], rate = bytes[at + 2];
  return at + 4 <= bytes.length && bytes[at] === 0xff && (flags & 0xe0) === 0xe0 &&
    (flags & 0x18) !== 0x08 && (flags & 0x06) !== 0 &&
    (rate & 0xf0) !== 0 && (rate & 0xf0) !== 0xf0 && (rate & 0x0c) !== 0x0c;
}

function createCasperSongClient(http, { now = Date.now, usePublisherFixture = false } = {}) {
  let retryAt = 0;
  return {
    async fetchMp3({ expectedVideoId } = {}) {
      if (typeof expectedVideoId !== 'string' || !VIDEO_ID.test(expectedVideoId)) throw new CasperAudioError('NO_TRACK');
      // This exact CC BY fixture can be served by its publisher directly.
      // The command still checks the operator allowlist before this call.
      // No inferred mirror, arbitrary host, or fallback for other tracks.
      const publisher = usePublisherFixture && expectedVideoId === CAREFREE_ID;
      if (!publisher && now() < retryAt) throw new CasperAudioError('PROVIDER_COOLDOWN');
      const url = publisher ? CAREFREE_PUBLISHER_MP3 : XCASPER_ORIGIN + '/api/download/' + expectedVideoId;
      let expectedLength;
      try {
        const bytes = await downloadMediaBounded(async signal => {
          const response = await http.get(url, {
            responseType: 'stream', timeout: 30000, maxRedirects: 0, signal, decompress: false,
            headers: { 'Accept-Encoding': 'identity' },
          });
          const size = Number(response?.headers?.['content-length']);
          const mime = String(response?.headers?.['content-type'] || '').split(';')[0].trim().toLowerCase();
          const h = response?.headers || {};
          if (response?.status !== 200 || size > MAX_BYTES || h['content-range'] ||
              (h['content-encoding'] && String(h['content-encoding']).toLowerCase() !== 'identity') || !['audio/mpeg', 'audio/mp3', 'application/octet-stream'].includes(mime)) {
            response?.data?.destroy?.();
            throw new CasperAudioError(size > MAX_BYTES ? 'MEDIA_TOO_LARGE' : 'INVALID_AUDIO');
          }
          expectedLength = Number.isSafeInteger(size) && size > 0 ? size : undefined;
          return response.data;
        }, { byteLimit: MAX_BYTES, timeoutMs: 30000 });
        if (!looksLikeMp3(bytes) || (expectedLength !== undefined && bytes.length !== expectedLength)) throw new CasperAudioError('INVALID_AUDIO');
        return bytes;
      } catch (error) {
        error?.response?.data?.destroy?.();
        if (error instanceof CasperAudioError || error?.code === 'MEDIA_TOO_LARGE') throw error;
        if (!publisher && error?.response?.status === 429) {
          const seconds = Number(error.response.headers?.['retry-after']);
          retryAt = now() + (Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 3600) : 45) * 1000;
          throw new CasperAudioError('PROVIDER_COOLDOWN');
        }
        throw new CasperAudioError('AUDIO_UNAVAILABLE');
      }
    },
  };
}

function sharedCasperSongClient(http) {
  if (!clients.has(http)) clients.set(http, createCasperSongClient(http, { usePublisherFixture: true }));
  return clients.get(http);
}

module.exports = { looksLikeMp3, XCASPER_ORIGIN, createCasperSongClient, sharedCasperSongClient };
