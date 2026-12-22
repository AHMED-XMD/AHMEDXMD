'use strict'

// ============================================================
// AHMED XMD — lib/chreact.js
// ============================================================
// .chreact engine (owner order 2026-12-06): the owner queues a
// WhatsApp channel post ONCE; every bot running this code polls
// the shared Postgres job queue (xmd_chreact_jobs) and reacts to
// the post itself. Jobs usually target OTHER channels (not only
// AHMED X's own three). The worker reacts DIRECTLY and never
// follows the job's channel: the owner's correction (2026-12-07)
// — channel reactions work WITHOUT following, proven live by
// job 1 (2026-12-06 19:53 UTC) where the follow call itself
// errored and the react still landed. Following first only left
// every bot permanently following random channels.
// The command that creates jobs lives in plugins-xmd/chreact.js
// (TEST BUILD ONLY — never ported live); this worker half carries
// no command and nothing user-visible.
//
// Bounds (lightweight rule): one 60s interval per bot number,
// max 5 jobs per pass, jobs expire after 24h, receipts are
// deleted with their job. A job is attempted once per bot and
// then marked done either way — no retry loops, no growth. Every
// attempt's API result is logged per bot per job: 'reacted' is
// only ever logged when the react call was accepted, never
// assumed.
// ============================================================

const db = require('./dbsession')
const config = require('../settings')
const { AHMED_REACT_EMOJIS } = require('./xmd-emojis')

// The exact set the existing channel auto-react uses (main.js
// resolves it the same way): the owner's configured REACT_EMOJIS,
// falling back to the shared list in lib/xmd-emojis.
const REACT_EMOJIS = config.REACT_EMOJIS || AHMED_REACT_EMOJIS

const POLL_MS = 60 * 1000
const FIRST_PASS_MS = 8000
const MAX_JOBS_PER_PASS = 5

// ---------- link parsing (pure — harness-tested offline) ----------
// Channel post links look like:
//   https://whatsapp.com/channel/<inviteCode>/<serverId>
// The last segment IS the post's server_id (the id the newsletter
// react path takes); the first segment is the channel INVITE code,
// which must be resolved to the real newsletter JID before use.
function parseChannelPostLink(text) {
  if (!text || typeof text !== 'string') return null
  const m = text.match(/whatsapp\.com\/channel\/([A-Za-z0-9]+)\/(\d+)/i)
  if (!m) return null
  return { inviteCode: m[1], messageId: m[2] }
}

// ---------- emoji grapheme splitting (pure — harness-tested) ----------
// Ahmed appends the emojis he wants after the link, spaced or
// stuck together ("👍 ❤️ 😂" or "👍❤️😂"). Splitting must be by
// GRAPHEME, not code unit/point: ❤️ is two code points (2764 +
// FE0F) and family/ZWJ emojis are longer sequences. Intl.Segmenter
// (Node 18+) does this correctly; the regex fallback covers runtimes
// without it.
const EMOJI_FALLBACK_RE = /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu

function isEmojiGrapheme(g) {
  if (!g) return false
  return /\p{Extended_Pictographic}/u.test(g) || g.includes('⃣') || g.includes('️')
}

function splitEmojiGraphemes(str) {
  if (!str || typeof str !== 'string') return []
  let parts = null
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    try {
      const seg = new Intl.Segmenter('en', { granularity: 'grapheme' })
      parts = Array.from(seg.segment(str), (x) => x.segment)
    } catch (e) {
      parts = null
    }
  }
  if (!parts) parts = str.match(EMOJI_FALLBACK_RE) || []
  const out = []
  for (const p of parts) {
    if (isEmojiGrapheme(p) && !out.includes(p)) out.push(p)
  }
  return out
}

// ".chreact <link> [emojis...]" — ALL emoji graphemes in the args
// (spaced or stuck, before or after the link) form the job's emoji
// SET, stored on the job as one concatenated string. `emojis` is
// the deduped array, `emoji` the stored string (null when none).
function parseChreactArgs(args) {
  const tokens = String(args || '').trim().split(/\s+/).filter(Boolean)
  let link = null
  const emojis = []
  for (const tok of tokens) {
    const p = parseChannelPostLink(tok)
    if (p) {
      if (!link) link = p
      continue
    }
    for (const g of splitEmojiGraphemes(tok)) {
      if (!emojis.includes(g)) emojis.push(g)
    }
  }
  if (!link) return null
  return {
    inviteCode: link.inviteCode,
    messageId: link.messageId,
    emojis,
    emoji: emojis.length ? emojis.join('') : null,
  }
}

// Which emoji one bot uses for a job (pure — harness-tested):
// a SET of exactly one wins for every bot; a SET of several means
// each bot picks randomly from the set; no set means each bot
// picks randomly from REACT_EMOJIS (natural auto-react behaviour).
function pickJobEmoji(jobEmoji, reactEmojis) {
  const set = splitEmojiGraphemes(jobEmoji)
  if (set.length === 1) return set[0]
  const pool = set.length > 1 ? set : reactEmojis
  return pool[Math.floor(Math.random() * pool.length)]
}

// ---------- invite code -> newsletter JID ----------
// Baileys 7 newsletter metadata lookup by INVITE key returns the
// channel's metadata; its id is the real newsletter JID.
//
// FAILURE FIX (2026-12-06): the owner's first live .chreact failed
// with "Could not queue that post" and NOTHING in the logs — this
// function used to return null (or throw into the handler's silent
// catch) without a single log line, and it only read meta.id /
// meta.jid. The codebase's own .cinfo warns that this Baileys
// build can return the RAW mex object (fields under
// thread_metadata.*), so the id is now read defensively from every
// known spot, EVERY failure mode is logged with its reason, and a
// failed lookup is retried once (mex queries also throw
// transiently while the socket is mid-reconnect).
function extractChannelMeta(meta) {
  if (!meta || typeof meta !== 'object') return null
  const candidates = [meta, meta.result, meta.thread_metadata]
  let rawId = null
  let name = null
  for (const c of candidates) {
    if (!c || typeof c !== 'object') continue
    if (!rawId && (c.id || c.jid)) rawId = c.id || c.jid
    if (!name) {
      const n = c.name
      if (typeof n === 'string' && n) name = n
      else if (n && typeof n === 'object' && (n.text || n.name)) name = n.text || n.name
    }
  }
  if (!rawId) return null
  const id = String(rawId)
  const jid = id.endsWith('@newsletter') ? id : `${id.split('@')[0]}@newsletter`
  return { jid, name: name || null }
}

async function resolveChannelJidOnce(sock, inviteCode) {
  if (!sock || typeof sock.newsletterMetadata !== 'function' || !inviteCode) {
    console.log(`[CHREACT] resolve: newsletterMetadata unavailable for invite ${inviteCode}`)
    return null
  }
  let meta = null
  try {
    meta = await sock.newsletterMetadata('invite', String(inviteCode))
  } catch (e) {
    console.log(`[CHREACT] resolve FAILED for invite ${inviteCode}: ${(e && e.message) || e}`)
    return null
  }
  const out = extractChannelMeta(meta)
  if (!out) {
    let keys = 'null'
    try {
      keys = meta && typeof meta === 'object' ? Object.keys(meta).join(',') : String(meta)
    } catch (e) {}
    console.log(`[CHREACT] resolve: no usable id in metadata for invite ${inviteCode} (keys: ${keys})`)
    return null
  }
  return out
}

async function resolveChannelJid(sock, inviteCode) {
  const first = await resolveChannelJidOnce(sock, inviteCode)
  if (first) return first
  const raw = await rawMexResolve(sock, inviteCode)
  if (raw) {
    console.log(`[CHREACT] resolved invite ${inviteCode} -> ${raw.jid} via raw mex`)
    return raw
  }
  await new Promise((r) => setTimeout(r, 1500))
  const second = await resolveChannelJidOnce(sock, inviteCode)
  if (!second) console.log(`[CHREACT] resolve: giving up on invite ${inviteCode} after all routes`)
  return second
}

// ---------- raw mex fallback (2026-12-06, second live failure) ----------
// The owner's SECOND live attempt (17:03 PKT, on v234 which logs
// reasons) failed at the same step, now with the cause visible:
//   [CHREACT] resolve FAILED for invite 0029VbCHKIjKLaHva9xgCu0n:
//   Unexpected token '', "�1203634"... is not valid JSON
// Baileys' executeWMexQuery does JSON.parse on the mex result
// node's content; for THIS channel the server answers with a
// BINARY (protobuf-style) payload instead of JSON, so the stock
// newsletterMetadata('invite', ...) throws before any metadata
// exists — for every attempt, deterministically. The channel JID
// is still inside that payload as plain digits (the error preview
// shows it starting "1203634..."), so this fallback repeats the
// SAME mex query through sock.query directly, keeps the raw
// content, and reads the answer out of it: strict JSON first,
// JSON from the first '{' second (binary prefix before a JSON
// body), and the embedded 120363... JID digits last.
function extractJidFromRawText(text) {
  if (!text) return null
  const strict = text.match(/120363\d{12}/)
  if (strict) return `${strict[0]}@newsletter`
  const loose = text.match(/120363\d{6,17}/g)
  if (!loose || !loose.length) return null
  const best = loose.sort((a, b) => b.length - a.length)[0]
  return `${best}@newsletter`
}

function metaFromMexJson(data) {
  if (!data || typeof data !== 'object') return null
  const d = data.data
  if (!d || typeof d !== 'object') return null
  return extractChannelMeta(d.xwa2_newsletter_metadata || d)
}

async function rawMexResolve(sock, inviteCode) {
  if (!sock || typeof sock.query !== 'function' || typeof sock.generateMessageTag !== 'function') {
    console.log(`[CHREACT] resolve: raw mex unavailable (sock.query missing) for invite ${inviteCode}`)
    return null
  }
  let QueryIds, S_WHATSAPP_NET, getBinaryNodeChild
  try {
    ;({ QueryIds, S_WHATSAPP_NET, getBinaryNodeChild } = require('@whiskeysockets/baileys'))
  } catch (e) {
    console.log(
      `[CHREACT] resolve: raw mex could not load baileys exports for invite ${inviteCode}: ${(e && e.message) || e}`
    )
    return null
  }
  const variables = {
    fetch_creation_time: true,
    fetch_full_image: true,
    fetch_viewer_metadata: true,
    input: { key: String(inviteCode), type: 'INVITE' },
  }
  let result = null
  try {
    result = await sock.query({
      tag: 'iq',
      attrs: { id: sock.generateMessageTag(), type: 'get', to: S_WHATSAPP_NET, xmlns: 'w:mex' },
      content: [
        {
          tag: 'query',
          attrs: { query_id: QueryIds.METADATA },
          content: Buffer.from(JSON.stringify({ variables }), 'utf-8'),
        },
      ],
    })
  } catch (e) {
    console.log(`[CHREACT] resolve: raw mex query FAILED for invite ${inviteCode}: ${(e && e.message) || e}`)
    return null
  }
  const child = getBinaryNodeChild(result, 'result')
  if (!child || !child.content) {
    console.log(`[CHREACT] resolve: raw mex returned no result content for invite ${inviteCode}`)
    return null
  }
  const buf = Buffer.isBuffer(child.content) ? child.content : Buffer.from(child.content)
  const text = buf.toString('utf-8')
  // Route 1: the payload is JSON after all (framing differs per channel).
  try {
    const out = metaFromMexJson(JSON.parse(text))
    if (out) return out
  } catch (e) {}
  // Route 2: binary prefix, JSON body after it.
  const brace = text.indexOf('{')
  if (brace > 0) {
    try {
      const out = metaFromMexJson(JSON.parse(text.slice(brace)))
      if (out) return out
    } catch (e) {}
  }
  // Route 3: binary payload — the JID digits are embedded in plain sight.
  const jid = extractJidFromRawText(buf.toString('latin1'))
  if (jid) return { jid, name: null }
  console.log(
    `[CHREACT] resolve: raw mex payload for invite ${inviteCode} had no usable id (${buf.length} bytes, head: ${JSON.stringify(text.slice(0, 24))})`
  )
  return null
}

// Queue one job. Returns { jobId, channelJid, channelName } or null.
// Every failure is logged with its step — never silent (the first
// live attempt failed invisibly before this logging existed).
async function queueChreactJob(sock, parsed, createdBy) {
  if (!parsed || !parsed.inviteCode || !parsed.messageId) {
    console.log('[CHREACT] queue: bad parsed args, nothing queued')
    return null
  }
  const resolved = await resolveChannelJid(sock, parsed.inviteCode)
  if (!resolved || !resolved.jid) return null // resolveChannelJid already logged why
  const jobId = await db.createChreactJob({
    channelJid: resolved.jid,
    serverId: parsed.messageId,
    emoji: parsed.emoji || null,
    createdBy: createdBy || null,
  })
  if (!jobId) {
    console.log(`[CHREACT] queue: job insert returned no id for ${resolved.jid} post ${parsed.messageId}`)
    return null
  }
  console.log(
    `[CHREACT] queued job ${jobId} -> ${resolved.jid} post ${parsed.messageId} emoji=${parsed.emoji || '(none)'} by ${createdBy || '?'}`
  )
  return { jobId, channelJid: resolved.jid, channelName: resolved.name }
}

// ---------- per-bot poller ----------
const pollers = new Map() // bot number -> { sock, reactFn, running, timer }

async function runChreactPass(entry, number) {
  if (!entry || entry.running) return
  const sock = entry.sock
  if (!sock || !sock.user) return
  if (sock.ws && sock.ws.isOpen === false) return // socket down; next open refreshes it
  entry.running = true
  try {
    await db.cleanupChreactJobs().catch(() => {})
    const jobs = await db.listPendingChreactJobs(number, MAX_JOBS_PER_PASS)
    for (const job of jobs) {
      // Emoji SET rules (owner order 2026-12-06): a one-emoji set
      // wins for every bot; a multi-emoji set means each bot picks
      // randomly from the set; no set means each bot picks its own
      // from REACT_EMOJIS — the natural channel auto-react behaviour.
      const emoji = pickJobEmoji(job.emoji, REACT_EMOJIS)
      // NO follow step (owner correction 2026-12-07): reactions
      // work without following the channel. React directly; a
      // failure logs its real result below — never a silent
      // fall-back to following.
      let ok = false
      try {
        ok = await entry.reactFn(sock, job.channel_jid, job.server_id, emoji)
      } catch (e) {
        ok = false
      }
      console.log(
        `[CHREACT] job ${job.id} -> ${job.channel_jid} post ${job.server_id} ${emoji} by ${number}: ${ok ? 'reacted' : 'react failed'}`
      )
      await db.markChreactDone(job.id, number).catch(() => {})
    }
  } catch (e) {
    console.error('[CHREACT] pass error:', e.message)
  } finally {
    entry.running = false
  }
}

// Idempotent per number: reconnects call this again with the fresh
// socket and only the stored socket reference is swapped — there
// is never more than one interval per bot number per process.
function startChreactPoller(sock, number, reactFn) {
  const num = String(number || '').replace(/\D/g, '')
  if (!num || typeof reactFn !== 'function') return false
  const existing = pollers.get(num)
  if (existing) {
    existing.sock = sock
    existing.reactFn = reactFn
    return true
  }
  const entry = { sock, reactFn, running: false, timer: null }
  pollers.set(num, entry)
  const tick = () => {
    runChreactPass(entry, num).catch(() => {})
  }
  entry.timer = setInterval(tick, POLL_MS)
  if (entry.timer && typeof entry.timer.unref === 'function') entry.timer.unref()
  const first = setTimeout(tick, FIRST_PASS_MS)
  if (first && typeof first.unref === 'function') first.unref()
  console.log(`[CHREACT] poller started for ${num}`)
  return true
}

module.exports = {
  parseChannelPostLink,
  parseChreactArgs,
  splitEmojiGraphemes,
  pickJobEmoji,
  resolveChannelJid,
  queueChreactJob,
  startChreactPoller,
  // Exposed for local tests only.
  _internals: { pollers, runChreactPass, extractChannelMeta, rawMexResolve, extractJidFromRawText, metaFromMexJson, REACT_EMOJIS, POLL_MS, MAX_JOBS_PER_PASS },
}
