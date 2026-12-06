'use strict'

// ============================================================
// AHMED XMD — lib/chreact.js (LIVE WORKER ONLY)
// ============================================================
// Channel react worker (owner order 2026-12-06): the owner
// queues a WhatsApp channel post ONCE from the TEST bot's
// owner-only .chreact command; every bot running this code polls
// the shared Postgres job queue (xmd_chreact_jobs) and reacts to
// the post itself. Jobs usually target OTHER channels (not only
// AHMED X's own three), so a bot that is not following the job's
// channel follows it first, then reacts — the same unconditional
// newsletterFollow approach the connect-time auto-follow uses.
//
// This live copy is the WORKER HALF ONLY: no command is
// registered, nothing is user-visible, the catalog is untouched.
// The .chreact command itself lives in the test build and must
// never be ported here.
//
// Bounds (lightweight rule): one 60s interval per bot number,
// max 5 jobs per pass, jobs expire after 24h, receipts are
// deleted with their job, follow is attempted at most once per
// channel per process. A job is attempted once per bot and then
// marked done either way — no retry loops, no growth. Every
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

// ---------- emoji set picking (pure — harness-tested) ----------
// The job's emoji column holds the owner's emoji SET as one
// concatenated string (graphemes, spaced or stuck in the original
// command). Splitting must be by GRAPHEME: ❤️ is two code points
// (2764 + FE0F) and ZWJ sequences are longer. Intl.Segmenter
// (Node 18+) does this correctly; the regex is the fallback.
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

// Which emoji one bot uses for a job: a SET of exactly one wins
// for every bot; a SET of several means each bot picks randomly
// from the set; no set means each bot picks randomly from
// REACT_EMOJIS (natural auto-react behaviour).
function pickJobEmoji(jobEmoji, reactEmojis) {
  const set = splitEmojiGraphemes(jobEmoji)
  if (set.length === 1) return set[0]
  const pool = set.length > 1 ? set : reactEmojis
  return pool[Math.floor(Math.random() * pool.length)]
}

// ---------- per-bot poller ----------
const pollers = new Map() // bot number -> { sock, reactFn, running, timer, followed:Set }

// Follow-first for unfamiliar channels (owner use case 2026-12-06:
// jobs target other people's channels). There is no cheap
// follow-state read in the Baileys newsletter API, and the
// codebase's own auto-follow calls newsletterFollow
// unconditionally, so we do the same — at most once per channel
// per process (the entry's followed set), always logged.
async function ensureFollowing(entry, sock, channelJid, number) {
  if (entry.followed.has(channelJid)) return true
  entry.followed.add(channelJid)
  if (entry.followed.size > 500) entry.followed.clear()
  if (typeof sock.newsletterFollow !== 'function') {
    console.log(`[CHREACT] follow unavailable (no newsletterFollow) for ${channelJid} by ${number}`)
    return false
  }
  try {
    await sock.newsletterFollow(channelJid)
    console.log(`[CHREACT] followed ${channelJid} by ${number}`)
    return true
  } catch (e) {
    console.log(`[CHREACT] follow FAILED for ${channelJid} by ${number}: ${e.message}`)
    return false
  }
}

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
      await ensureFollowing(entry, sock, job.channel_jid, number)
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
  const entry = { sock, reactFn, running: false, timer: null, followed: new Set() }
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
  startChreactPoller,
  // Exposed for local tests only.
  _internals: { pollers, runChreactPass, ensureFollowing, splitEmojiGraphemes, pickJobEmoji, REACT_EMOJIS, POLL_MS, MAX_JOBS_PER_PASS },
}
