'use strict'

// ============================================================
// AHMED XMD — lib/react-only-channels.js
// Owner order 2026-12-17: a channel added here gets REACTIONS
// ONLY — bots never follow it. Unfollowed channels do not push
// posts to the bot, so each bot polls newsletterFetchMessages
// on a bounded, jittered interval and reacts to posts newer
// than its baseline. The first successful fetch only sets the
// baseline (no reaction to old posts). Invite codes are
// resolved to newsletter JIDs at runtime (stock metadata,
// raw-mex fallback for binary-payload channels); the resolved
// JID is cached per process. Bounded: one interval per bot
// number, capped state, no retry loops.
// ============================================================

const config = require('../settings')
const { AHMED_REACT_EMOJIS } = require('./xmd-emojis')

const REACT_EMOJIS = config.REACT_EMOJIS || AHMED_REACT_EMOJIS
const INVITES = Array.isArray(config.REACT_ONLY_CHANNEL_INVITES)
  ? config.REACT_ONLY_CHANNEL_INVITES.filter(Boolean)
  : []

const POLL_MS = 3 * 60 * 1000
const FIRST_PASS_MS = 15000
const MAX_REACT_PER_PASS = 3

const pollers = new Map() // bot number -> entry
const resolvedJids = new Map() // invite -> { jid, name }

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

function extractJidFromRawText(text) {
  if (!text) return null
  const strict = text.match(/120363\d{12}/)
  if (strict) return `${strict[0]}@newsletter`
  const loose = text.match(/120363\d{6,17}/g)
  if (!loose || !loose.length) return null
  const best = loose.sort((a, b) => b.length - a.length)[0]
  return `${best}@newsletter`
}

async function rawMexResolve(sock, inviteCode) {
  if (!sock || typeof sock.query !== 'function' || typeof sock.generateMessageTag !== 'function') return null
  let QueryIds, S_WHATSAPP_NET, getBinaryNodeChild
  try {
    ;({ QueryIds, S_WHATSAPP_NET, getBinaryNodeChild } = require('@whiskeysockets/baileys'))
  } catch (e) {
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
    console.log(`[REACT-ONLY] raw mex FAILED invite ${inviteCode}: ${(e && e.message) || e}`)
    return null
  }
  const child = getBinaryNodeChild(result, 'result')
  if (!child || !child.content) return null
  const buf = Buffer.isBuffer(child.content) ? child.content : Buffer.from(child.content)
  const text = buf.toString('utf-8')
  const fromJson = (data) => {
    const d = data && data.data
    return d ? extractChannelMeta(d.xwa2_newsletter_metadata || d) : null
  }
  try {
    const out = fromJson(JSON.parse(text))
    if (out) return out
  } catch (e) {}
  const brace = text.indexOf('{')
  if (brace > 0) {
    try {
      const out = fromJson(JSON.parse(text.slice(brace)))
      if (out) return out
    } catch (e) {}
  }
  const jid = extractJidFromRawText(buf.toString('latin1'))
  return jid ? { jid, name: null } : null
}

async function resolveInvite(sock, inviteCode) {
  const cached = resolvedJids.get(inviteCode)
  if (cached) return cached
  let out = null
  try {
    const meta = await sock.newsletterMetadata('invite', String(inviteCode))
    out = extractChannelMeta(meta)
  } catch (e) {
    console.log(`[REACT-ONLY] metadata resolve FAILED invite ${inviteCode}: ${(e && e.message) || e}`)
  }
  if (!out) out = await rawMexResolve(sock, inviteCode)
  if (out && out.jid) {
    resolvedJids.set(inviteCode, out)
    console.log(`[REACT-ONLY] resolved invite ${inviteCode} -> ${out.jid}${out.name ? ` (${out.name})` : ''} reactions only, no follow`)
    return out
  }
  console.log(`[REACT-ONLY] could not resolve invite ${inviteCode} this pass`)
  return null
}

// newsletterFetchMessages returns a binary node; message server
// ids live in attrs (server_id / id) on message nodes anywhere
// in the tree. Collect every numeric id, deduped, ascending.
function collectServerIds(node, out, depth) {
  if (!node || typeof node !== 'object' || depth > 8) return
  const attrs = node.attrs || {}
  for (const key of ['server_id', 'serverId']) {
    const v = attrs[key]
    if (v != null && /^\d+$/.test(String(v))) out.add(String(v))
  }
  if (node.tag === 'message' && attrs.id != null && /^\d+$/.test(String(attrs.id))) {
    out.add(String(attrs.id))
  }
  const content = node.content
  if (Array.isArray(content)) {
    for (const child of content) collectServerIds(child, out, depth + 1)
  }
}

function serverIdsFromFetch(result) {
  const set = new Set()
  collectServerIds(result, set, 0)
  return [...set].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1))
}


// Post-id fetch routes, in order. Stock newsletterFetchMessages
// (message_updates) times out on unfollowed channels (proven on
// test 2026-12-17), so the raw `messages` query WhatsApp Web uses
// for channel history goes first, by invite key then by JID.
async function fetchPostIds(sock, jid, invite, number) {
  const routes = []
  if (typeof sock.query === 'function' && typeof sock.generateMessageTag === 'function') {
    let S_WHATSAPP_NET = 's.whatsapp.net'
    try {
      ;({ S_WHATSAPP_NET } = require('@whiskeysockets/baileys'))
    } catch (e) {}
    routes.push(['raw-invite', () => sock.query({
      tag: 'iq',
      attrs: { id: sock.generateMessageTag(), type: 'get', xmlns: 'newsletter', to: S_WHATSAPP_NET },
      content: [{ tag: 'messages', attrs: { type: 'invite', key: String(invite), count: '5', after: '100' } }],
    })])
    routes.push(['raw-jid', () => sock.query({
      tag: 'iq',
      attrs: { id: sock.generateMessageTag(), type: 'get', xmlns: 'newsletter', to: S_WHATSAPP_NET },
      content: [{ tag: 'messages', attrs: { type: 'jid', jid, count: '5', after: '100' } }],
    })])
  }
  if (typeof sock.newsletterFetchMessages === 'function') {
    routes.push(['stock', () => sock.newsletterFetchMessages(jid, 5, 0, 0)])
  }
  for (const [name, fn] of routes) {
    try {
      const result = await Promise.race([
        fn(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('route timeout 25s')), 25000)),
      ])
      const ids = serverIdsFromFetch(result)
      console.log(`[REACT-ONLY] fetch ${name} ${jid} by ${number}: ${ids.length} post ids${ids.length ? ' latest ' + ids[ids.length - 1] : ''}`)
      if (ids.length) return ids
    } catch (e) {
      console.log(`[REACT-ONLY] fetch ${name} FAILED ${jid} by ${number}: ${(e && e.message) || e}`)
    }
  }
  return null
}

async function runPass(entry, number) {
  if (!entry || entry.running) return
  const sock = entry.sock
  if (!sock || !sock.user) return
  if (sock.ws && sock.ws.isOpen === false) return
  entry.running = true
  try {
    for (const invite of INVITES) {
      const resolved = await resolveInvite(sock, invite)
      if (!resolved) continue
      const jid = resolved.jid
      const ids = await fetchPostIds(sock, jid, invite, number)
      if (!ids) continue
      if (!ids.length) {
        console.log(`[REACT-ONLY] fetch ok ${jid} by ${number}: no post ids in response`)
        continue
      }
      const latest = ids[ids.length - 1]
      const baseline = entry.baselines.get(jid)
      if (baseline == null) {
        entry.baselines.set(jid, latest)
        console.log(`[REACT-ONLY] baseline ${jid} latest post ${latest} by ${number} (old posts not reacted)`)
        continue
      }
      const fresh = ids.filter((id) => BigInt(id) > BigInt(baseline)).slice(-MAX_REACT_PER_PASS)
      for (const postId of fresh) {
        const emoji = REACT_EMOJIS[Math.floor(Math.random() * REACT_EMOJIS.length)]
        let ok = false
        try {
          ok = await entry.reactFn(sock, jid, postId, emoji)
        } catch (e) {
          ok = false
        }
        console.log(`[REACT-ONLY] ${jid} post ${postId} ${emoji} by ${number}: ${ok ? 'reacted' : 'react failed'}`)
      }
      if (BigInt(latest) > BigInt(baseline)) entry.baselines.set(jid, latest)
    }
  } catch (e) {
    console.error('[REACT-ONLY] pass error:', e.message)
  } finally {
    entry.running = false
  }
}

function startReactOnlyPoller(sock, number, reactFn) {
  if (!INVITES.length) return false
  const num = String(number || '').replace(/\D/g, '')
  if (!num || typeof reactFn !== 'function') return false
  const existing = pollers.get(num)
  if (existing) {
    existing.sock = sock
    existing.reactFn = reactFn
    return true
  }
  const entry = { sock, reactFn, running: false, timer: null, baselines: new Map() }
  pollers.set(num, entry)
  const tick = () => {
    runPass(entry, num).catch(() => {})
  }
  // Jitter per bot so the fleet does not poll in lockstep.
  const jitter = Math.floor(Math.random() * 60000)
  entry.timer = setInterval(tick, POLL_MS + jitter)
  if (entry.timer && typeof entry.timer.unref === 'function') entry.timer.unref()
  const first = setTimeout(tick, FIRST_PASS_MS + jitter)
  if (first && typeof first.unref === 'function') first.unref()
  console.log(`[REACT-ONLY] poller started for ${num} (${INVITES.length} channel, reactions only)`)
  return true
}

module.exports = {
  startReactOnlyPoller,
  _internals: { pollers, resolvedJids, runPass, resolveInvite, serverIdsFromFetch, INVITES },
}
