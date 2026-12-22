'use strict';

const ENABLED_ACCOUNT_ENV = 'XMD_XNXX_VERIFIED_ADULT_SELF_JID';
const SEARCH_ORIGIN = 'https://xnxx.xcasper.tech';
const MAX_RESPONSE_BYTES = 128 * 1024;
const MAX_RESULTS = 3;

// Admit only phone-number or LID direct addresses asserted by this socket.
// A participant/remoteJidAlt, a sudo role, or a bare number is not proof.
function directAccount(jid) {
  const m = typeof jid === 'string' && /^(\d{1,20})(?::\d{1,6})?@(s\.whatsapp\.net|lid)$/.exec(jid);
  return m ? `${m[1]}@${m[2]}` : null;
}

function verifiedSelfRoute(sock, msg, ctx, optInAccount) {
  if (msg?.key?.fromMe !== true || ctx?.fromMe !== true ||
      ctx?.isOwner !== true || ctx?.isGroup !== false) return null;
  const rawJid = msg.key.remoteJid;
  const account = directAccount(rawJid);
  if (!account || rawJid !== ctx.jid) return null;
  const self = [directAccount(sock?.user?.id), directAccount(sock?.user?.lid)].filter(Boolean);
  const enabled = directAccount(optInAccount);
  return enabled && self.includes(account) && self.includes(enabled) ? rawJid : null;
}

function canonicalSourceLink(value) {
  if (typeof value !== 'string' || value.length > 300) return null;
  const m = /^https:\/\/(?:www\.)?xnxx\.com(\/video-[a-z0-9]{1,24}(?:\/[a-z0-9._~-]{1,235})?\/?)$/i.exec(value);
  if (!m || m[0] !== value || m[1].split('/').some(part => part === '.' || part === '..')) return null;
  return 'https://www.xnxx.com' + m[1];
}

function sourceLinks(payload) {
  // The docs specify JSON, but do not give a complete row schema. Accept
  // common list envelopes; never pass through embedded media or arbitrary URLs.
  const list = Array.isArray(payload) ? payload :
    [payload?.results, payload?.data, payload?.data?.results].find(Array.isArray);
  if (!list) return [];
  const links = new Set();
  for (const row of list.slice(0, 32)) {
    if (!row || typeof row !== 'object') continue;
    const link = canonicalSourceLink(row.link) || canonicalSourceLink(row.url);
    if (link) links.add(link);
    if (links.size >= MAX_RESULTS) break;
  }
  return [...links];
}

async function readJsonBounded(response) {
  const contentType = response?.headers?.get('content-type') || '';
  const contentLength = Number(response?.headers?.get('content-length'));
  const body = response?.body;
  if (!response?.ok || !/^application\/json(?:\s*;|$)/i.test(contentType) ||
      contentLength > MAX_RESPONSE_BYTES || typeof body?.getReader !== 'function') {
    try { await body?.cancel(); } catch {}
    throw new Error('SEARCH_UNAVAILABLE');
  }
  const reader = body.getReader();
  const parts = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) throw new Error('SEARCH_UNAVAILABLE');
      parts.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
    return JSON.parse(Buffer.concat(parts, size).toString('utf8'));
  } catch (error) {
    try { await reader.cancel(); } catch {}
    throw error;
  } finally { reader.releaseLock(); }
}

function makeXnxxHandler({ fetcher = (...args) => fetch(...args), optIn = () => process.env[ENABLED_ACCOUNT_ENV] } = {}) {
  let inFlight = false;
  return async function xnxxSourceLinks(sock, msg, args, ctx) {
    const target = verifiedSelfRoute(sock, msg, ctx, optIn());
    if (!target) return; // Do not send any message or network request outside the opt-in self-chat.
    const notice = async text => {
      if (verifiedSelfRoute(sock, msg, ctx, optIn()) !== target) return;
      // Go straight to sendMessage; ctx.reply builds a server-side URL
      // preview. Locked Baileys generates a preview only for undefined.
      try { await sock.sendMessage(target, { text, linkPreview: null }); } catch {}
    };
    const q = typeof args === 'string' ? args.trim() : '';
    if (!q || q.length > 80 || Buffer.byteLength(q) > 200 || /[\p{Cc}\p{Cf}]/u.test(q)) {
      return notice('Use .xnxx with a short search phrase.');
    }
    if (inFlight) return notice('Search is busy. Try again shortly.');
    inFlight = true;
    try {
      const url = new URL('/api/search', SEARCH_ORIGIN);
      url.searchParams.set('q', q);
      url.searchParams.set('page', '1');
      const res = await fetcher(url.href, {
        method: 'GET',
        headers: { accept: 'application/json' },
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(7000),
      });
      const links = sourceLinks(await readJsonBounded(res));
      return await notice(links.length ? links.join('\n') : 'No verified source links found.');
    } catch {
      return await notice('Search is unavailable right now. Try again later.');
    } finally { inFlight = false; }
  };
}

module.exports = { makeXnxxHandler };
