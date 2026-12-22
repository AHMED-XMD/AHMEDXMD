// ============================================================
// AHMED XMD — lib/xmd-features.js
// ============================================================
'use strict'
// ============================================
// AHMED XMD FEATURES (owner batch 2026-11-26, ChatGPT-rechecked)
// One shared event layer for the final bot's per-session features:
//   - message cache + ANTI-DELETE / ANTI-EDIT capture (other users'
//     messages only; reports go to the session's own DM)
//   - AUTO-REACT (rate limited), AUTO STATUS VIEW
//   - group moderation: ANTILINK (del/warn/kick), ANTIGM (status
//     mentions), ANTISTATUS (group status posts: always deleted;
//     mode del / warn — 3 strikes = remove / kick),
//     ANTIALL (@all mention: instant delete, admins included)
// All settings live in the session facade (lib/xmd-adapter), so every
// connected number has its own independent switches. Defaults are
// OFF except always-online (handled in the adapter/shim).
// ============================================
const { getContentType, downloadMediaMessage, downloadContentFromMessage, generateWAMessageFromContent } = require('@whiskeysockets/baileys')
const { downloadMediaBounded, mediaSessionId, runMediaJob } = require('./media-budget')
const { getFacade } = require('./xmd-adapter')
const { withMessageSecret } = require('./relay-secret')
const store = require('./dbsession')
const crypto = require('crypto')
const { AHMED_REACT_EMOJIS } = require('./xmd-emojis')
const { runStatusAutomation } = require('./status-automation')
const { prepareStickerContent, sendNativeStickerReaction } = require('./sticker-reaction')

const digits = (s) => String(s || '').replace(/\D/g, '')
// The session facade is keyed by the CLEAN bot number everywhere
// else (adapter, dispatch). conn.user.id carries a device suffix
// ("923…:12@s.whatsapp.net") — digits() alone would glue the device
// number onto the phone number and land on a phantom facade whose
// settings/cache nothing else ever reads.
const facadeForConn = (conn) =>
  getFacade(digits(String(conn?.user?.id || '').split('@')[0].split(':')[0]))
const userPart = (x) => String(x || '').split('@')[0].split(':')[0]
const { captureStoreForSocket } = require('./bounded-capture-store')
const LINK_RE = /(https?:\/\/|www\.|chat\.whatsapp\.com|whatsapp\.com\/channel|t\.me\/|bit\.ly|tinyurl\.com|wa\.me\/)/i

function unwrap(m) {
  let cur = m || {}
  for (let i = 0; i < 5; i++) {
    const t = getContentType(cur)
    if (t === 'ephemeralMessage' || t === 'viewOnceMessage' || t === 'viewOnceMessageV2' || t === 'viewOnceMessageV2Extension' || t === 'editedMessage') {
      cur = cur[t].message
    } else break
  }
  return cur
}
function textOf(m) {
  const c = unwrap(m)
  return (
    c.conversation ||
    c.extendedTextMessage?.text ||
    c.imageMessage?.caption ||
    c.videoMessage?.caption ||
    c.documentMessage?.caption ||
    ''
  )
}
// .antiall detection (owner order 2026-12-05): WhatsApp's native
// @all (mention-everyone) is NOT an enumerated mentionedJid list —
// the sending client sets contextInfo.nonJidMentions = 1 on the
// message node (Baileys 7.0.1 encodes its own mentionAll sends the
// exact same way — lib/Utils/messages.js). That flag is the
// dedicated @all signal; partial/tagged mentions never set it, so
// detection keys on it alone.
function isMentionAll(c) {
  if (!c || typeof c !== 'object') return false
  for (const node of [c.extendedTextMessage, c.imageMessage, c.videoMessage, c.documentMessage]) {
    if (node?.contextInfo && Number(node.contextInfo.nonJidMentions || 0) > 0) return true
  }
  return false
}
function normScope(s) {
  const v = String(s || 'off').toLowerCase()
  return { off: 'off', p: 'p', chats: 'p', g: 'g', groups: 'g', all: 'all' }[v] || 'off'
}
function scopeAllows(scope, isGroup) {
  const s = normScope(scope)
  if (s === 'all') return true
  if (s === 'g') return isGroup
  if (s === 'p') return !isGroup
  return false
}
// RAM round 2 (Ahmed's order 2026-12-05): the anti-delete/anti-edit
// capture store is gated PER CHAT, exactly mirroring how
// handleProtocol resolves the settings for that chat — a number (or
// chat scope) with nothing on stores NOTHING. Antidelete: the chat's
// scoped destination (antideleteGc for groups, antideletePm for
// private chats, each falling back to antideleteDest, then 'self')
// decides; 'off' = off. Antiedit: antieditScope via scopeAllows.
function antiCaptureForChat(settings, jid) {
  if (!settings || !jid) return false
  const isGroup = String(jid).endsWith('@g.us')
  const scopedDest = isGroup ? settings.antideleteGc : settings.antideletePm
  const dest = scopedDest || settings.antideleteDest || 'self'
  if (dest !== 'off') return true
  return scopeAllows(settings.antieditScope, isGroup)
}
function groupSettings(facade, jid) {
  if (!facade.settings.groups) facade.settings.groups = {}
  if (!facade.settings.groups[jid]) {
    facade.settings.groups[jid] = { antilink: false, welcome: false, goodbye: false, pdm: false, antiviewonce: false }
  }
  return facade.settings.groups[jid]
}
function antilinkMode(gs) {
  if (gs.antilinkMode) return gs.antilinkMode
  return gs.antilink ? 'warn' : 'off' // legacy boolean = delete + warn
}
// .antistatus mode (owner order 2026-12-05): gs.antistatus stores the
// mode string 'del' | 'warn' | 'kick' | 'off'. The legacy on/off
// boolean (pre-2026-12-05 build) meant delete + warn + remove on
// sight, so a stored `true` normalizes to 'kick'.
function antistatusMode(gs) {
  const v = gs && gs.antistatus
  if (v === true) return 'kick'
  if (v === 'del' || v === 'warn' || v === 'kick') return v
  return 'off'
}

async function selfJid(conn) {
  const p = userPart(conn.user?.id)
  return p ? `${p}@s.whatsapp.net` : null
}

// View-once arrival capture (Toxic-style saver, added 2026-11-29;
// made ALWAYS-ON 2026-11-30 on Ahmed's order ".vv must just work"):
// when a view-once arrives, download the media IMMEDIATELY — at
// arrival the mediaKey is still fresh, so the buffer can be kept
// for .vv. Later, WhatsApp strips the key from every copy a
// companion can reach, which is why after-the-fact .vv lookups fail
// with "did not deliver this media". The per-chat .antiviewonce
// toggle no longer gates the SAVE; it only controls whether the
// saved copy is ALSO auto-sent to the owner's DM at arrival.
// PROTO-ONLY (Ahmed's order 2026-12-04): the arrival download is
// OFF — saveViewOnceAtArrival stores ONLY the proto record and
// .vv opens from that proto at command time (see
// forwardVoOnArrival below for the one remaining, consumer-gated
// forward download).
function voInnerOf(message) {
  if (!message) return null
  let m = message
  if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message
  const vo = m.viewOnceMessageV2?.message || m.viewOnceMessageV2Extension?.message || m.viewOnceMessage?.message || null
  if (vo) {
    for (const t of ['imageMessage', 'videoMessage', 'audioMessage']) {
      if (vo[t]) return { type: t, node: vo[t] }
    }
  }
  // Flag style: modern WhatsApp often sends a plain media node with
  // viewOnce:true on the node itself — no wrapper at all.
  for (const t of ['imageMessage', 'videoMessage', 'audioMessage']) {
    if (m[t]?.viewOnce) return { type: t, node: m[t] }
  }
  return null
}

// .antivv auto-forward (owner order 2026-11-30, Levanter-style spec):
// per-number setting settings.antivv = { dest, scope, only, ignore }.
// dest 'p' = owner's own DM, 'g' = the chat it arrived in, otherwise a
// full JID. Scope pm/gm/no-pm/no-gm limits which chats forward. The
// only/ignore lists match sender or chat by digits. Silent by design.
async function antivvForward(conn, facade, msg, entry, jid) {
  const av = facade.settings && facade.settings.antivv
  if (!av || !av.dest) return
  // Defense in depth (fix 2026-12-04): never forward a message
  // that is not a CONFIRMED view-once, whatever the caller
  // believed — voInnerOf must match a view-once wrapper or the
  // viewOnce flag on the node itself. Silent, like every antivv
  // skip.
  if (!voInnerOf(msg?.message)) return
  const isGroup = String(jid).endsWith('@g.us')
  const scope = av.scope || null
  if (scope === 'pm' && isGroup) return
  if (scope === 'gm' && !isGroup) return
  if (scope === 'no-pm' && !isGroup) return
  if (scope === 'no-gm' && isGroup) return
  const num = (s) => String(s || '').replace(/@.*$/, '').replace(/\D/g, '')
  const senderNum = num(entry.sender)
  const chatNum = num(jid)
  const inList = (list) =>
    (Array.isArray(list) ? list : []).some((x) => {
      const d = num(x)
      return d && (d === senderNum || d === chatNum)
    })
  if (Array.isArray(av.only) && av.only.length && !inList(av.only)) return
  if (inList(av.ignore)) return
  let dest = null
  if (av.dest === 'p') dest = await selfJid(conn)
  else if (av.dest === 'g') dest = jid
  else dest = av.dest
  if (!dest) return
  if (av.dest !== 'g' && dest === jid) return // already in the target chat
  const cap = entry.caption || undefined
  if (entry.kind === 'image') await conn.sendMessage(dest, { image: entry.buffer, caption: cap })
  else if (entry.kind === 'video') await conn.sendMessage(dest, { video: entry.buffer, caption: cap })
  else await conn.sendMessage(dest, { audio: entry.buffer, mimetype: entry.mimetype || 'audio/ogg; codecs=opus', ptt: entry.ptt })
}

// .vv keyword engine (owner order 2026-12-05 — ".addkeyword ko
// chalao: jo word set ho, wo type karne par view-once wali image
// ya video inbox mai aa jay; error hai to wo bhi inbox mai aye").
// Trigger words live in settings.vvKeywords (per number, Postgres-
// backed; managed by .addkeyword/.removekeyword/.vvkeywords in
// plugins-xmd/vvkeywords.js). When the OWNER himself (fromMe)
// replies to a view-once with exactly one of those words, the
// view-once is opened through the shared proto-based .vv opener
// (plugins-xmd/tools.js vvOpen — the same store + relay/download
// chain .vv uses, no second path) and delivered to the owner's
// own inbox, the same destination style .antivv uses. The
// opener's text replies (the clean expired notice) are redirected
// to the inbox too — the chat the word was typed in stays silent,
// and no raw error can ever surface. This replaces the old
// keyword hook in plugins/view-once.js (in-RAM word list, opener
// downloaded from the quoted copy and leaked "Unsupported media
// type!" into the chat) — that hook and its registrations are
// removed, so this is the only keyword path left.
async function vvKeywordTry(conn, facade, msg, jid) {
  const words = facade.settings?.vvKeywords
  if (!Array.isArray(words) || !words.length) return
  const text = (textOf(msg.message) || '').trim().toLowerCase()
  if (!text) return
  const pfx = String(facade.settings.prefix || '.')
  if (pfx && text.startsWith(pfx)) return // a command is never a trigger
  if (!words.some((w) => String(w || '').trim().toLowerCase() === text)) return
  // The word must arrive as a REPLY quoting a view-once message.
  const c = unwrap(msg.message)
  const ci =
    c.extendedTextMessage?.contextInfo ||
    c.imageMessage?.contextInfo ||
    c.videoMessage?.contextInfo ||
    c.audioMessage?.contextInfo ||
    c.documentMessage?.contextInfo ||
    null
  if (!ci?.quotedMessage || !ci.stanzaId) return
  if (!voInnerOf(ci.quotedMessage)) return
  // Absorb a double delivery of the same reply (upsert + update).
  if (!facade._vvKwHits) facade._vvKwHits = new Map()
  const dk = `${jid}|${ci.stanzaId}`
  const last = facade._vvKwHits.get(dk) || 0
  if (Date.now() - last < 60000) return
  facade._vvKwHits.set(dk, Date.now())
  if (facade._vvKwHits.size > 200) facade._vvKwHits.clear()
  const inbox = await selfJid(conn)
  if (!inbox) return
  const quotedObj = {
    key: { remoteJid: jid, id: ci.stanzaId, participant: ci.participant },
    message: ci.quotedMessage,
  }
  const kwCtx = {
    session: facade,
    jid,
    logger: {
      info: () => {},
      error: (o) => console.error('[xmd]', o?.err || o?.message || o),
    },
    quoted: () => quotedObj,
    reply: async (txt) => {
      if (typeof txt === 'string' && txt.trim()) {
        await conn.sendMessage(inbox, { text: txt }).catch(() => {})
      }
    },
    _vvDest: inbox,
    _vvSent: false,
  }
  const { vvOpen } = require('../plugins-xmd/tools')
  await vvOpen(conn, msg, '', kwCtx)
  if (kwCtx._vvSent) console.log('[vv-keyword] opened to inbox:', facade.number, jid)
}

// ── AVO RAM-storm guards (2026-12-04) ────────────────────────
// The old capture called downloadMediaMessage(msg,'buffer') with
// NO size limit and NO dedup: a giant view-once video in a busy
// group was fully buffered on EVERY re-delivery (upsert + update
// events), then thrown away by a post-hoc 32MB check — single
// buffers of 43–149MB, RSS 289MB→838MB, dyno crash-loop (host-10
// canary; same pattern killed host-14 at 01:50 PKT). Three guards:
//  1. CAP — one copy may buffer at most VO_MAX_BYTES. The node's
//     declared fileLength is checked BEFORE any download, and the
//     download itself is streamed with a running total that aborts
//     the moment the cap is crossed (never concat-then-check).
//     20MB: under the old 32MB post-hoc limit, and just under the
//     21,853,780-byte video that crashed host-14 — phone-sent VO
//     photos/clips are normally far below it. Oversize copies are
//     skipped; the stored proto still lets .vv try its proto-level
//     open, else the clean VV_EXPIRED reply (never a crash).
//  2. DEDUP — one download attempt per message id per 10 minutes
//     (marked synchronously before the first await, so concurrent
//     upsert/update deliveries of the same message cannot race a
//     second download), and never again once a copy is stashed.
//  3. BUDGET — the RAM buffer store evicts oldest-first past 60
//     entries OR VO_RAM_BUDGET total bytes, and drops the evicted
//     entry from its per-sender list too so the buffer is freed.
const VO_MAX_BYTES = 20 * 1024 * 1024
const VO_RAM_BUDGET = 128 * 1024 * 1024
const VO_ATTEMPT_WINDOW_MS = 10 * 60 * 1000

// Mark a capture attempt for this message id. Returns true when an
// attempt is already in flight / was made inside the window — the
// caller must not download again. The attempts map is bounded.
function voAttemptMark(facade, idKey) {
  if (!facade._voAttempts) facade._voAttempts = new Map()
  const now = Date.now()
  const last = facade._voAttempts.get(idKey)
  if (last && now - last < VO_ATTEMPT_WINDOW_MS) return true
  facade._voAttempts.set(idKey, now)
  while (facade._voAttempts.size > 300) facade._voAttempts.delete(facade._voAttempts.keys().next().value)
  return false
}

// Bounded replacement for downloadMediaMessage(msg, 'buffer'):
// same primitive Baileys itself uses (the inner media node + its
// content type), but the encrypted stream is consumed chunk by
// chunk and destroyed the moment the running total crosses the
// cap — an oversize file is never fully pulled into RAM.
async function fetchVoBufferBounded(inner) {
  const stream = await downloadContentFromMessage(inner.node, inner.type.replace('Message', ''), {})
  const chunks = []
  let total = 0
  for await (const chunk of stream) {
    total += chunk.length
    if (total > VO_MAX_BYTES) {
      try { stream.destroy() } catch {}
      const e = new Error('view-once media over size cap')
      e.code = 'VO_OVERSIZE'
      throw e
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, total)
}

function enforceVoRamBudget(facade) {
  const byId = facade._voSavedById
  if (!byId) return
  let bytes = 0
  for (const e of byId.values()) bytes += e.buffer?.length || 0
  while (byId.size > 60 || bytes > VO_RAM_BUDGET) {
    const oldestKey = byId.keys().next().value
    if (oldestKey === undefined) break
    const old = byId.get(oldestKey)
    byId.delete(oldestKey)
    bytes -= old?.buffer?.length || 0
    if (old && facade._voSaved) {
      const skey = `${old.jid}|${old.sender}`
      const list = facade._voSaved.get(skey)
      if (list) {
        const next = list.filter((x) => x !== old)
        if (next.length) facade._voSaved.set(skey, next)
        else facade._voSaved.delete(skey)
      }
    }
  }
}

// Download + stash one media copy for .vv (buffer by chat+id and by
// chat+sender), then — only when this chat's .antiviewonce toggle is
// ON — also auto-send the copy to the owner's own DM.
// RETIRED from the arrival path by the proto-only switch
// (2026-12-04): saveViewOnceAtArrival no longer calls this. Kept
// intact so the switch can be rolled back with a one-line change.
async function stashVoCopy(conn, facade, msg, inner, gs) {
  const jid = msg.key?.remoteJid
  const idKey = `${jid}|${msg.key.id}`
  if (!facade._voSavedById) facade._voSavedById = new Map()
  if (facade._voSavedById.has(idKey)) return // copy already captured — never download twice
  if (voAttemptMark(facade, idKey)) return // attempt in flight / recent — storm guard
  // Declared-size precheck: WhatsApp stamps the real size on the
  // node (fileLength); a giant video is skipped without pulling a
  // single byte. The proto stored by the caller still lets .vv
  // try its normal open; failing that, VV_EXPIRED — never a crash.
  const declared = Number(inner.node?.fileLength || 0)
  if (declared > VO_MAX_BYTES) { console.log('[AVO] skipped oversize view-once (declared)', jid, declared); return }
  let buf = null
  try {
    buf = await fetchVoBufferBounded(inner)
  } catch (e) {
    if (e?.code === 'VO_OVERSIZE') console.log('[AVO] skipped oversize view-once (streamed over cap)', jid)
    else console.log('[AVO] arrival download failed:', e?.message || e)
    return
  }
  if (!buf || !buf.length) { console.log('[AVO] buffer unusable', jid, 0); return }
  console.log('[AVO] saved view-once copy', jid, inner.type, buf.length)
  if (!facade._voSaved) facade._voSaved = new Map()
  const entry = {
    ts: Date.now(),
    jid,
    kind: inner.type.replace('Message', ''),
    buffer: buf,
    mimetype: inner.node.mimetype || '',
    ptt: !!inner.node.ptt,
    caption: inner.node.caption || '',
    sender: msg.key.participant || msg.key.remoteJid,
  }
  facade._voSavedById.set(idKey, entry)
  const skey = `${jid}|${entry.sender}`
  const list = facade._voSaved.get(skey) || []
  list.unshift(entry)
  facade._voSaved.set(skey, list.slice(0, 5))
  // Persist in the session DB too — the in-memory copy dies on
  // restart, the DB copy keeps the view-once openable for 3 days.
  if (facade.number) store.saveVoCopy(facade.number, idKey, entry).catch(() => {})
  enforceVoRamBudget(facade)
  while (facade._voSaved.size > 60) facade._voSaved.delete(facade._voSaved.keys().next().value)
  if (gs.antiviewonce) {
    try {
      const me = await selfJid(conn)
      if (me && me !== jid) {
        const cap = entry.caption || undefined
        if (entry.kind === 'image') await conn.sendMessage(me, { image: buf, caption: cap })
        else if (entry.kind === 'video') await conn.sendMessage(me, { video: buf, caption: cap })
        else await conn.sendMessage(me, { audio: buf, mimetype: entry.mimetype || 'audio/ogg; codecs=opus', ptt: entry.ptt })
      }
    } catch {}
  }
  try {
    await antivvForward(conn, facade, msg, entry, jid)
  } catch {}
}

// ── PROTO-ONLY view-once (Ahmed's order 2026-12-04) ─────────
// Arrival stores ONLY the tiny proto record (facade._voProtos,
// bounded 120); no media bytes are downloaded or stashed in RAM.
// The proto record itself is persisted to xmd_vo_protos (3 days,
// 120/number) so .vv survives restarts. .vv opens from the stored
// proto at command time (relay-first, download-fallback — both
// keyed on the arrival proto's mediaKey). Copies persisted BEFORE
// this switch stay in xmd_vo_store and still open via .vv's
// on-demand PG fallback. The single arrival-time download left is
// for the two auto-forward consumers — the per-chat .antiviewonce
// DM copy and .antivv — and only when one of them is actually
// configured for this number/chat: the bounded streamed fetch
// runs at most once per message id (dedup-marked), the buffer is
// sent and dropped, never stashed. A failed or oversize forward
// download sends NOTHING — silent skip, no fake success.
async function forwardVoOnArrival(conn, facade, msg, inner, gs) {
  // CONFIRMED view-once only (fix 2026-12-04): re-derive the
  // view-once inner from the message itself before any download
  // or forward — voInnerOf must match a view-once wrapper or a
  // node carrying viewOnce === true. A mediaKey alone proves
  // nothing (every ordinary media message has one). The
  // plain-media fallback branch no longer calls this at all;
  // this gate is the second layer, antivvForward has the third.
  if (!voInnerOf(msg.message)) return
  const wantDm = !!(gs && gs.antiviewonce)
  const av = facade.settings && facade.settings.antivv
  const wantAv = !!(av && av.dest)
  if (!wantDm && !wantAv) return // proto-only default: zero downloads at arrival
  const jid = msg.key?.remoteJid
  if (!jid || !inner.node?.mediaKey) return
  const idKey = `${jid}|${msg.key.id}`
  if (voAttemptMark(facade, idKey)) return // one forward attempt per id per 10 min — storm guard
  const declared = Number(inner.node?.fileLength || 0)
  if (declared > VO_MAX_BYTES) { console.log('[AVO] proto-only: skipped oversize forward (declared)', jid, declared); return }
  let buf = null
  try {
    buf = await fetchVoBufferBounded(inner)
  } catch (e) {
    if (e?.code === 'VO_OVERSIZE') console.log('[AVO] proto-only: skipped oversize forward (streamed over cap)', jid)
    else console.log('[AVO] proto-only: forward download failed:', e?.message || e)
    return // silent skip
  }
  if (!buf || !buf.length) return
  const entry = {
    ts: Date.now(),
    jid,
    kind: inner.type.replace('Message', ''),
    buffer: buf,
    mimetype: inner.node.mimetype || '',
    ptt: !!inner.node.ptt,
    caption: inner.node.caption || '',
    sender: msg.key.participant || msg.key.remoteJid,
  }
  if (wantDm) {
    try {
      const me = await selfJid(conn)
      if (me && me !== jid) {
        const cap = entry.caption || undefined
        if (entry.kind === 'image') await conn.sendMessage(me, { image: buf, caption: cap })
        else if (entry.kind === 'video') await conn.sendMessage(me, { video: buf, caption: cap })
        else await conn.sendMessage(me, { audio: buf, mimetype: entry.mimetype || 'audio/ogg; codecs=opus', ptt: entry.ptt })
      }
    } catch {}
  }
  try {
    await antivvForward(conn, facade, msg, entry, jid)
  } catch {}
  // buf goes out of scope here — never stashed, never persisted.
}

// Store one arrival proto in the RAM store (bounded 120,
// oldest-first eviction) AND persist it to Postgres
// fire-and-forget (store.saveVoProto) so .vv survives restarts —
// the proto record only, never media bytes (proto-only design,
// Ahmed's order 2026-12-04). Before this, protos lived only in
// RAM and every restart turned pre-restart view-once "Expired".
function stashVoProto(facade, msg) {
  if (!facade._voProtos) facade._voProtos = new Map()
  facade._voProtos.set(msg.key.id, { key: msg.key, message: msg.message, ts: Date.now() })
  while (facade._voProtos.size > 120) facade._voProtos.delete(facade._voProtos.keys().next().value)
  if (facade.number && msg.key?.id) store.saveVoProto(facade.number, msg.key.id, { key: msg.key, message: msg.message })
}

// Boot warm-up (called from main.js on connect): merge protos
// persisted before a restart back into the RAM store. Merge is by
// ts and the merged map is rebuilt oldest->newest, so the
// 120-cap eviction still drops the truly oldest entries and a
// proto that arrived live during this boot is never displaced by
// an older restored one.
function warmVoProtos(facade, rows) {
  if (!facade || !Array.isArray(rows) || !rows.length) return 0
  const merged = new Map(facade._voProtos || [])
  for (const r of rows) {
    if (r && r.id && r.key && r.message && !merged.has(r.id)) merged.set(r.id, { key: r.key, message: r.message, ts: r.ts || 0 })
  }
  const sorted = [...merged.entries()].sort((a, b) => (a[1].ts || 0) - (b[1].ts || 0))
  facade._voProtos = new Map(sorted.slice(-120))
  return facade._voProtos.size
}

async function saveViewOnceAtArrival(conn, facade, msg) {
  try {
    const jid = msg.key?.remoteJid
    if (!jid) return // own sent view-once captured too (Ahmed's order 2026-12-02): .vv must open the bot number's own sent VOs as well
    const gs = groupSettings(facade, jid)
    const inner = voInnerOf(msg.message)
    if (!inner) {
      // stay quiet for plain text; for media, dump the node's own
      // shape so a view-once variant we do not recognise is visible
      const keys = Object.keys(msg.message || {})
      const mediaKeyName = keys.find((k) => /^(image|video|audio|document|sticker)Message$/.test(k))
      if (mediaKeyName) {
        const node = msg.message[mediaKeyName] || {}
        console.log('[AVO] media not matched', jid, msg.key.id, mediaKeyName, 'msgKeys:', keys.join(','), 'nodeKeys:', Object.keys(node).join(','), 'viewOnce=', node.viewOnce, 'hasMediaKey=', !!node.mediaKey)
        // 2026-11-30 live evidence (16:24 PKT test): modern WhatsApp
        // delivers view-once photos to this companion as a PLAIN
        // imageMessage — no wrapper, no viewOnce flag — that still
        // carries its mediaKey; the phone-side copy is the one
        // marked view-once. Store the PROTO under the arrival id so
        // .vv can still open it (the .vv quoted copy proves the
        // view-once-ness) — but NEVER auto-forward from this
        // branch (fix 2026-12-04): a mediaKey is not proof of
        // view-once, and ordinary photos/videos/voice notes were
        // landing in the owner's inbox via .antivv/.antiviewonce.
        if (node.mediaKey && (mediaKeyName === 'imageMessage' || mediaKeyName === 'videoMessage' || mediaKeyName === 'audioMessage')) {
          stashVoProto(facade, msg)
        }
      }
      return
    }
    // [VO-ARRIVE] evidence line: every view-once arrival, carrying
    // the one fact that decides whether .vv can ever work on this
    // pairing — did WhatsApp deliver a mediaKey to the bot at all?
    console.log('[VO-ARRIVE]', JSON.stringify({ jid, id: msg.key.id, type: inner.type, hasKey: !!inner.node?.mediaKey, antiVo: !!gs.antiviewonce }))
    // Dedicated proto store for .vv, keyed by message id alone —
    // jid forms differ between arrival and reply in the LID era, and
    // the shared _msgCache evicts long before a busy chat's .vv.
    stashVoProto(facade, msg)
    if (!inner.node?.mediaKey) { console.log('[AVO] view-once seen but NO mediaKey at arrival', jid, inner.type); return }
    await forwardVoOnArrival(conn, facade, msg, inner, gs)
  } catch {}
}

function alreadyReported(facade, kind, id) {
  if (!facade._reported) facade._reported = new Map()
  const k = `${kind}|${id}`
  const now = Date.now()
  if (facade._reported.has(k) && now - facade._reported.get(k) < 10 * 60 * 1000) return true
  facade._reported.set(k, now)
  if (facade._reported.size > 500) facade._reported.clear()
  return false
}

async function sendCaptureReport(conn, facade, kind, original, newText, destJid) {
  const me = destJid || (await selfJid(conn))
  if (!me) return
  const isGroup = String(original.key.remoteJid).endsWith('@g.us')
  let chatName = 'Private chat'
  if (isGroup) {
    const meta = await conn.groupMetadata(original.key.remoteJid).catch(() => null)
    chatName = meta?.subject || 'Group'
  }
  const senderNum = userPart(original.sender)
  const body = textOf(original.message)
  const c = unwrap(original.message)
  const mediaType = c.imageMessage ? 'image' : c.videoMessage ? 'video' : c.audioMessage ? 'audio' : c.stickerMessage ? 'sticker' : c.documentMessage ? 'document' : null
  // Bot menu style (owner's standing rule): banner box + section box + footer.
  const banner = `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛`
  const head =
    kind === 'delete'
      ? `${banner}\n\n┌──── *ᴀɴᴛɪ-ᴅᴇʟᴇᴛᴇ* ────┐\n│ 🗑️ *From:* @${senderNum}\n│ 💬 *Chat:* ${chatName}\n└──────────────────────┘\n\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
      : `${banner}\n\n┌──── *ᴀɴᴛɪ-ᴇᴅɪᴛ* ────┐\n│ ✏️ *From:* @${senderNum}\n│ 💬 *Chat:* ${chatName}\n│\n│ *Original:*\n│ ${body || '(media)'}\n│\n│ *Edited to:*\n│ ${newText || '(media)'}\n└──────────────────────┘\n\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
  // Ordinary anti-delete media uses the same bounded lane as conversion commands.
  // The existing text alert is also the fallback when the host is busy or a file exceeds budget.
  if (kind === 'delete' && mediaType) {
    try {
      const sentMedia = await runMediaJob(mediaSessionId(conn), async () => {
        const buf = await downloadMediaBounded(
          signal => downloadMediaMessage(
            { key: original.key, message: original.message },
            'stream',
            { options: { signal } }
          ),
          { fileLength: c[mediaType + 'Message']?.fileLength }
        )
        if (!buf) return false
        const content =
          mediaType === 'image' ? { image: buf, caption: head } :
          mediaType === 'video' ? { video: buf, caption: head } :
          mediaType === 'audio' ? { audio: buf, mimetype: 'audio/mp4' } :
          mediaType === 'sticker' ? { sticker: buf } :
          { document: buf, caption: head, fileName: 'recovered' }
        await conn.sendMessage(me, content)
        if (mediaType === 'audio' || mediaType === 'sticker') {
          await conn.sendMessage(me, { text: head })
        }
        return true
      })
      if (sentMedia) return
    } catch {}
  }
  const tail = kind === 'delete' ? `\n\n${body || `(${mediaType || 'message'} — content could not be recovered)`}` : ''
  await conn.sendMessage(me, { text: head + tail, mentions: original.sender ? [original.sender] : [] }).catch(() => {})
}

async function handleProtocol(conn, facade, proto, fromJid) {
  if (!proto || !proto.key || !proto.key.id) return
  const type = proto.type
  if (type !== 0 && type !== 14) return
  const jid = proto.key.remoteJid || fromJid
  const original = captureStoreForSocket(conn).take(jid, proto.key.id, proto.key.remoteJidAlt)
  if (!original || original.fromMe) return
  const isGroup = String(jid).endsWith('@g.us')
  if (type === 0) {
    // Levanter-style (owner order 2026-11-26): antideleteDest is the
    // master switch + destination — 'self' = bot's own number (DM),
    // 'chat' = the chat where the message was deleted, 'off' = off.
    // antideleteScope ('p'/'g') only restricts which chats report;
    // the legacy saved value 'off' is ignored (dest rules now).
    // Separate destinations for private chats and groups (owner order
    // 2026-11-26): antideletePm / antideleteGc override the shared
    // antideleteDest when set.
    const scopedDest = isGroup ? facade.settings.antideleteGc : facade.settings.antideletePm
    const dest = scopedDest || facade.settings.antideleteDest || 'self'
    if (dest === 'off') return
    // No scope gate: dest is the only control (owner's saved legacy
    // antideleteScope 'p' silently blocked ALL group deletes —
    // log-proven 2026-11-26, the "messages miss ho rhy" bug).
    if (alreadyReported(facade, 'del', proto.key.id)) return
    const destJid = dest === 'chat' ? jid : await selfJid(conn)
    await sendCaptureReport(conn, facade, 'delete', original, undefined, destJid)
  } else {
    if (!scopeAllows(facade.settings.antieditScope, isGroup)) return
    if (alreadyReported(facade, 'edit', proto.key.id)) return
    const newText = proto.editedMessage ? textOf(proto.editedMessage) : ''
    await sendCaptureReport(conn, facade, 'edit', original, newText)
  }
}

// ---------- group moderation ----------
async function groupAdmins(conn, facade, jid) {
  if (!facade._modMeta) facade._modMeta = new Map()
  const hit = facade._modMeta.get(jid)
  if (hit && Date.now() - hit.at < 60 * 1000) return hit
  const meta = await conn.groupMetadata(jid).catch(() => null)
  const admins = new Set()
  if (meta?.participants) {
    for (const p of meta.participants) {
      if (p.admin === 'admin' || p.admin === 'superadmin') admins.add(userPart(p.id))
    }
  }
  const entry = { admins, at: Date.now() }
  facade._modMeta.set(jid, entry)
  return entry
}

async function moderate(conn, facade, msg, kind, mode) {
  const jid = msg.key.remoteJid
  const sender = msg.key.participant || msg.key.remoteJid
  const { admins } = await groupAdmins(conn, facade, jid)
  const botParts = [userPart(conn.user?.id), userPart(conn.user?.lid)]
  if (!botParts.some((p) => p && admins.has(p))) return // bot is not admin — cannot act
  if (admins.has(userPart(sender))) return // never act on admins
  const mgs = groupSettings(facade, jid)
  if (Array.isArray(mgs.whitelist) && mgs.whitelist.some((w) => userPart(w) === userPart(sender))) return // whitelisted members are exempt
  const warnText =
    kind === 'antilink' ? 'links are not allowed in this group' :
    kind === 'antiimage' ? 'images are not allowed in this group' :
    kind === 'antivideo' ? 'videos are not allowed in this group' :
    kind === 'antispam' ? 'do not spam in this group' :
    kind === 'badword' ? 'that word is not allowed in this group' :
    kind === 'antigm' ? 'status mentions are not allowed in this group' :
    'posting a status in this group is not allowed'
  try {
    await conn.sendMessage(jid, { delete: msg.key })
  } catch {}
  if (mode === 'warn') {
    await conn
      .sendMessage(jid, { text: `⚠️ @${userPart(sender)} — ${warnText}.`, mentions: [sender] })
      .catch(() => {})
  }
  if (mode === 'kick') {
    await conn.groupParticipantsUpdate(jid, [sender], 'remove').catch(() => {})
  }
}

// .antistatus enforcement (owner order 2026-12-05): a group status
// post in a protected group is ALWAYS deleted the moment it lands —
// the mode only decides the extra action:
//   del  → delete only
//   warn → delete + warn; strikes counted per member in the group
//          settings (gs.antistatusWarns, Postgres-backed with the
//          rest of the settings); the 3rd status deletes + removes
//          the member and resets their counter
//   kick → delete + remove at once, first offence — the delete goes
//          FIRST so the status is gone at that same moment
// Admins and whitelisted members are exempt (mirrors moderate());
// the bot's own posts never reach here (fromMe is skipped in
// onUpsert). Every failure is swallowed — log-free, never a raw
// error in the chat.
const ANTISTATUS_WARN_LIMIT = 3
async function moderateAntistatus(conn, facade, msg, mode) {
  const jid = msg.key.remoteJid
  const sender = msg.key.participant || msg.key.remoteJid
  const { admins } = await groupAdmins(conn, facade, jid)
  const botParts = [userPart(conn.user?.id), userPart(conn.user?.lid)]
  if (!botParts.some((p) => p && admins.has(p))) return // bot is not admin — cannot act
  if (admins.has(userPart(sender))) return // never act on admins
  const gs = groupSettings(facade, jid)
  if (Array.isArray(gs.whitelist) && gs.whitelist.some((w) => userPart(w) === userPart(sender))) return // whitelisted members are exempt
  try {
    await conn.sendMessage(jid, { delete: msg.key })
  } catch {}
  if (mode === 'del') return
  if (mode === 'kick') {
    await conn.groupParticipantsUpdate(jid, [sender], 'remove').catch(() => {})
    await conn
      .sendMessage(jid, { text: `🚫 @${userPart(sender)} — posting a status in this group is not allowed. Removed.`, mentions: [sender] })
      .catch(() => {})
    return
  }
  // warn mode — per-member strike counter in the group settings
  if (!gs.antistatusWarns || typeof gs.antistatusWarns !== 'object') gs.antistatusWarns = {}
  const key = userPart(sender)
  const n = (Number(gs.antistatusWarns[key]) || 0) + 1
  if (n >= ANTISTATUS_WARN_LIMIT) {
    delete gs.antistatusWarns[key]
    if (facade.saveSettings) facade.saveSettings()
    await conn.groupParticipantsUpdate(jid, [sender], 'remove').catch(() => {})
    await conn
      .sendMessage(jid, {
        text: `🚫 @${key} — posting a status in this group is not allowed. Warning ${ANTISTATUS_WARN_LIMIT}/${ANTISTATUS_WARN_LIMIT} — removed from the group.`,
        mentions: [sender],
      })
      .catch(() => {})
    return
  }
  gs.antistatusWarns[key] = n
  // hard bound — the counter can never grow into an unbounded store
  if (Object.keys(gs.antistatusWarns).length > 500) gs.antistatusWarns = { [key]: n }
  if (facade.saveSettings) facade.saveSettings()
  await conn
    .sendMessage(jid, {
      text: `⚠️ @${key} — posting a status in this group is not allowed. Warning ${n}/${ANTISTATUS_WARN_LIMIT} — at ${ANTISTATUS_WARN_LIMIT} warnings you will be removed.`,
      mentions: [sender],
    })
    .catch(() => {})
}

// ---------- .rank counting (owner order 2026-11-27) ----------
// Per-number, per-group message counts, persisted as one JSON file in
// the bot's file store (xmd-rank/<number>.json). In-memory first;
// flushed every 25 counted messages.
async function loadRank(facade) {
  if (facade._rank) return facade._rank
  if (!facade._rankLoading) {
    facade._rankLoading = (async () => {
      let data = null
      try { data = await store.getGitHubFile(`xmd-rank/${facade.number}.json`) } catch (e) {}
      facade._rank = data && data.groups ? data : { groups: {} }
      return facade._rank
    })()
  }
  return facade._rankLoading
}
function getRank(facade) {
  loadRank(facade).catch(() => {})
  return facade._rank || { groups: {} }
}
function countRank(facade, jid, senderJid) {
  loadRank(facade)
    .then((rank) => {
      const g = rank.groups[jid] || (rank.groups[jid] = {})
      g[senderJid] = (g[senderJid] || 0) + 1
      facade._rankDirty = (facade._rankDirty || 0) + 1
      if (facade._rankDirty >= 25) {
        facade._rankDirty = 0
        store.saveGitHubFile(`xmd-rank/${facade.number}.json`, rank, `rank ${facade.number}`).catch(() => {})
      }
    })
    .catch(() => {})
}

// ---------- .autojoin (owner order 2026-11-27) ----------
// .autojoin (his old Levanter plugin): joins open groups, sends a join
// REQUEST to approval groups (the same invite-accept call — the
// server files it as a membership request). Safeguards (owner order
// 2026-12-04): default OFF, exactly 1 join attempt per minute,
// 20 attempts per day, and a group is never re-tried within 7 days.
// Attempts are queued per number and processed in the background, so
// the 1-minute gap never blocks message handling.
// (.alink was removed entirely on the owner's order 2026-12-02.)
const AUTOJOIN_INTERVAL_MS = 60 * 1000
const AUTOJOIN_DAILY_CAP = 20
const AUTOJOIN_RETRY_MS = 7 * 24 * 60 * 60 * 1000
const INVITE_RE = /chat\.whatsapp\.com\/(?:invite\/)?([0-9A-Za-z]{20,})/g

function inviteCodes(text) {
  if (!text) return []
  return [...new Set([...String(text).matchAll(INVITE_RE)].map((m) => m[1]))]
}

async function resolveInvite(conn, facade, code) {
  const cache = facade._inviteCache || (facade._inviteCache = new Map())
  const hit = cache.get(code)
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.info
  let info = null
  try { info = await conn.groupGetInviteInfo(code) } catch (e) { info = null }
  cache.set(code, { info, at: Date.now() })
  if (cache.size > 100) cache.clear()
  return info
}

async function botGroupSet(conn, facade) {
  if (facade._ajGroups && facade._ajGroupsAt && Date.now() - facade._ajGroupsAt < 5 * 60 * 1000) return facade._ajGroups
  const all = await conn.groupFetchAllParticipating().catch(() => ({}))
  facade._ajGroups = new Set(Object.keys(all || {}))
  facade._ajGroupsAt = Date.now()
  return facade._ajGroups
}

async function autojoinProcessQueue(conn, facade) {
  if (facade._ajProcessing) return
  facade._ajProcessing = true
  try {
    while (facade._ajQueue && facade._ajQueue.length) {
      if (!facade.settings.autojoin) { facade._ajQueue.length = 0; break }
      const { code, sourceJid } = facade._ajQueue.shift()
      // Daily cap: 20 attempts per calendar day (per number).
      const today = new Date().toISOString().slice(0, 10)
      if (!facade._ajDay || facade._ajDay.day !== today) facade._ajDay = { day: today, count: 0 }
      if (facade._ajDay.count >= AUTOJOIN_DAILY_CAP) { facade._ajQueue.length = 0; break }
      // Per-join interval: exactly 1 minute between attempts.
      const waitMs = (facade._ajLastAt || 0) + AUTOJOIN_INTERVAL_MS - Date.now()
      if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs))
      if (!facade.settings.autojoin) { facade._ajQueue.length = 0; break }
      const info = await resolveInvite(conn, facade, code)
      if (!info?.id || info.id === sourceJid) continue
      const mine = await botGroupSet(conn, facade)
      if (mine.has(info.id)) continue
      // 7-day no-retry: a group already attempted is not tried again
      // within 7 days (attempt memory in the session store).
      let seen = null
      try { seen = await store.getAutojoinSeen(facade.number, info.id) } catch (e) { seen = null }
      if (seen && typeof seen.ageMs === 'number' && seen.ageMs < AUTOJOIN_RETRY_MS) continue
      facade._ajLastAt = Date.now()
      facade._ajDay.count++
      try {
        await conn.groupAcceptInvite(code)
        await store.markAutojoinSeen(facade.number, info.id, info.joinApprovalMode ? 'requested' : 'joined')
        if (facade._ajGroups) facade._ajGroups.add(info.id)
        mine.add(info.id)
        console.log('[autojoin]', JSON.stringify({ number: facade.number, group: info.id, mode: info.joinApprovalMode ? 'requested' : 'joined' }))
      } catch (e) {
        await store.markAutojoinSeen(facade.number, info.id, 'failed')
        console.log('[autojoin] failed', JSON.stringify({ number: facade.number, group: info.id, reason: String((e && e.message) || e || '').slice(0, 120) }))
      }
    }
  } finally {
    facade._ajProcessing = false
  }
}

async function autojoinTry(conn, facade, sourceJid, text) {
  if (!facade.settings.autojoin) return
  const codes = inviteCodes(text)
  if (!codes.length) return
  if (!facade._ajQueue) facade._ajQueue = []
  for (const code of codes) {
    if (!facade._ajQueue.some((q) => q.code === code)) facade._ajQueue.push({ code, sourceJid })
  }
  // Bounded queue: a link flood can never grow memory without limit.
  if (facade._ajQueue.length > 50) facade._ajQueue.length = 50
  autojoinProcessQueue(conn, facade).catch(() => {})
}


// .stickerreact (owner order 2026-12-04): remember the latest
// sticker each user sent per chat (message ref only, media is
// downloaded at command time). Bounded — oldest entries drop.
const lastStickerByUser = new Map()
function noteSticker(msg, jid) {
  try {
    const m = msg.message || {}
    if (!m.stickerMessage) return
    const sender = msg.key.participant || msg.key.remoteJid
    if (!sender) return
    const key = jid + '|' + sender
    if (lastStickerByUser.size > 100 && !lastStickerByUser.has(key)) {
      const first = lastStickerByUser.keys().next().value
      if (first) lastStickerByUser.delete(first)
    }
    lastStickerByUser.set(key, msg)
  } catch {}
}
function getLastSticker(jid, sender) {
  return lastStickerByUser.get(jid + '|' + sender) || null
}

// .autostickerreact engine (owner order 2026-12-15, TEST ONLY):
// while ON, EVERY in-scope incoming message gets the owner's saved
// sticker as a native sticker reaction. The uploaded sticker
// content is cached per number (one upload, many reactions —
// lightweight rule); an expired cache refreshes once. Reactions,
// sticker-reactions and protocol messages are skipped so two bots
// can never loop-react each other. Fire-and-forget from onUpsert:
// a busy group never blocks the message loop, failures only log.
async function autoStickerReactTry(conn, facade, msg, jid, sendFn) {
  const s = facade.settings
  if (!s.autoStickerReact || !s.autoStickerReactData) return false
  if (!msg?.key?.id) return false
  const scope = s.autoStickerReactScope || 'all'
  const inScope = scope === 'all' || (scope === 'group') === jid.endsWith('@g.us')
  if (!inScope) return false
  const ctype = getContentType(unwrap(msg.message))
  if (!ctype || ctype === 'reactionMessage' || ctype === 'associatedChildMessage' || ctype === 'protocolMessage') return false
  if (!facade._autoSrSeen) facade._autoSrSeen = new Set()
  const dk = jid + '|' + msg.key.id
  if (facade._autoSrSeen.has(dk)) return false
  facade._autoSrSeen.add(dk)
  if (facade._autoSrSeen.size > 200) facade._autoSrSeen.clear()
  const send = sendFn || (async () => {
    const fresh = async () => {
      const buffer = Buffer.from(s.autoStickerReactData, 'base64')
      facade._autoSrContent = await prepareStickerContent(conn, buffer, s.autoStickerReactAnimated)
      facade._autoSrData = s.autoStickerReactData
    }
    if (facade._autoSrData !== s.autoStickerReactData || !facade._autoSrContent) await fresh()
    try {
      await sendNativeStickerReaction(conn, jid, msg, null, s.autoStickerReactAnimated, facade._autoSrContent)
    } catch (e) {
      facade._autoSrContent = null
      facade._autoSrData = null
      await fresh()
      await sendNativeStickerReaction(conn, jid, msg, null, s.autoStickerReactAnimated, facade._autoSrContent)
    }
  })
  await send()
  return true
}

async function onUpsert(conn, ev) {
  try {
    if (!conn?.user?.id) return
    const facade = facadeForConn(conn)
    facade.sock = conn
    const loaded = (await facade.load()) === true
    const s = facade.settings
    const messages = ev?.messages || []
    for (const msg of messages) {
      if (!msg?.key?.remoteJid || !msg.message) continue
      const jid = msg.key.remoteJid
      if (jid.endsWith('@newsletter')) continue
      // status view (owner toggle; default OFF)
      if (jid === 'status@broadcast') {
        if (loaded && ev.type === 'notify' && !msg.key.fromMe) {
          await runStatusAutomation(conn, facade, msg)
          // .statusreact still uses its independent per-session setting.
          if (s.autoStatusReact) {
            try {
              const rIdx = facade._statusReactIdx || 0
              facade._statusReactIdx = rIdx + 1
              const emoji = AHMED_REACT_EMOJIS[rIdx % AHMED_REACT_EMOJIS.length]
              await conn.sendMessage(
                'status@broadcast',
                { react: { text: emoji, key: msg.key } },
                { statusJidList: [msg.key.participant, `${facade.number}@s.whatsapp.net`] }
              )
              console.log(`[Status] ✅ Reacted ${emoji} to status`)
            } catch {}
          }
        }
        continue
      }
      // protocol events (delete / edit) can ride inside upsert
      const directProto = msg.message.protocolMessage
      const wrappedProto = msg.message.editedMessage?.message?.protocolMessage
      if (directProto) await handleProtocol(conn, facade, directProto, jid)
      if (wrappedProto) await handleProtocol(conn, facade, wrappedProto, jid)
      // cache originals for anti-delete / anti-edit — ONLY for
      // chats where one of them is actually on (perf diet 2026-12-01
      // gated per number; RAM round 2, Ahmed's order 2026-12-05,
      // gates per CHAT via antiCaptureForChat: jis chat mai koi
      // feature on hai sirf wahi check/store ho, baaki nahi).
      const needCache = antiCaptureForChat(s, jid)
      if (needCache && !directProto && !wrappedProto && msg.key.id) {
        // Shared with legacy anti-delete. Keep the existing facade lookup for .vv;
        // the dedicated view-once cache, history and retry handling are unchanged.
        const capture = captureStoreForSocket(conn)
        if (capture.put(msg)) facade._msgCache = capture.messages
      }
      // .antiviewonce: save view-once media at arrival (fire-and-forget)
      if (!directProto && !wrappedProto && msg.key.id) saveViewOnceAtArrival(conn, facade, msg).catch(() => {})
      if (!directProto && !wrappedProto) noteSticker(msg, jid)
      // .afk: the owner's own real message turns AFK off (the
      // toggle promises this) — except echoes of the bot's own
      // AFK answers (ids recorded by the engine below) and the
      // .afk commands themselves, which manage the state.
      if (ev.type === 'notify' && msg.key.fromMe && s.afk) {
        const ct = getContentType(unwrap(msg.message))
        const real = ['conversation', 'extendedTextMessage', 'imageMessage', 'videoMessage', 'documentMessage', 'audioMessage', 'stickerMessage'].includes(ct)
        const txt = (textOf(msg.message) || '').trim().toLowerCase()
        const pfx = String(s.prefix || '.').toLowerCase()
        if (real && !txt.startsWith(`${pfx}afk`) && !(facade._afkSentIds && facade._afkSentIds.has(msg.key.id))) {
          delete s.afk
          facade.saveSettings()
          console.log('[afk] cleared by owner message', facade.number)
        }
      }
      // .vv keyword engine: the owner's own word-reply to a
      // view-once opens it into his inbox (see vvKeywordTry above).
      if (ev.type === 'notify' && msg.key.fromMe) {
        await vvKeywordTry(conn, facade, msg, jid).catch(() => {})
      }
      if (ev.type !== 'notify' || msg.key.fromMe) continue
      // Presence in normal chats (owner toggles): auto-recording /
      // auto-typing. The adapter only flashes presence while a
      // command runs; in ordinary chats nothing showed (owner
      // report 2026-12-02: .autorecording "nahi chali").
      if (s.autoRecording || s.autoTyping) {
        const pres = s.autoRecording ? 'recording' : 'composing'
        conn.sendPresenceUpdate(pres, jid).catch(() => {})
        if (!facade._presTimers) facade._presTimers = new Map()
        const pk = `${facade.number}|${jid}`
        if (facade._presTimers.has(pk)) clearTimeout(facade._presTimers.get(pk))
        facade._presTimers.set(pk, setTimeout(() => { conn.sendPresenceUpdate('paused', jid).catch(() => {}) }, 10000))
      }
      // .msgs counter (added 2026-12-02 — .msgs/.inactive read
      // gs.msgCounts but NOTHING ever incremented it, so .msgs
      // always said "no messages counted"): count every group
      // message under its sender's phone JID (the key .msgs
      // displays and mentions by).
      if (jid.endsWith('@g.us')) {
        const pnJid = msg.key.participantAlt || msg.key.participant || ''
        if (pnJid.endsWith('@s.whatsapp.net')) {
          const gs = groupSettings(facade, jid)
          if (!gs.msgCounts) gs.msgCounts = {}
          gs.msgCounts[pnJid] = (gs.msgCounts[pnJid] || 0) + 1
          if (facade.saveSettingsSoon) facade.saveSettingsSoon()
        }
      }
      // .gfilter engine (added 2026-12-02 — the command only stored
      // the filters in settings; nothing ever matched them, the same
      // no-engine disease .afk/.astatus had): global keyword
      // auto-reply in groups. The bot owner's filters apply in every
      // group the bot sits in; 30s per chat+word throttle so a busy
      // group cannot spam it.
      if (jid.endsWith('@g.us') && s.gfilters) {
        const words = Object.keys(s.gfilters)
        if (words.length) {
          const gtext = (textOf(msg.message) || '').toLowerCase()
          const gpfx = String(s.prefix || '.').toLowerCase()
          if (gtext && !gtext.startsWith(gpfx)) {
            for (const w of words) {
              if (!gtext.includes(w)) continue
              if (!facade._gfHits) facade._gfHits = new Map()
              const gk = `${jid}|${w}`
              const glast = facade._gfHits.get(gk) || 0
              if (Date.now() - glast < 30000) break
              facade._gfHits.set(gk, Date.now())
              if (facade._gfHits.size > 200) facade._gfHits.clear()
              await conn.sendMessage(jid, { text: String(s.gfilters[w]) }, { quoted: msg }).catch(() => {})
              break
            }
          }
        }
      }
      // .astatus engine (added 2026-12-02 — the toggle in owner.js
      // never had one, so "send" replies to a status did nothing):
      // a status reply arrives as a DM quoting the status itself;
      // the text "send" relays that status into this DM.
      if (s.autoStatusSend !== false && !jid.endsWith('@g.us')) {
        const ac = unwrap(msg.message)
        const actx = ac.extendedTextMessage?.contextInfo || ac.imageMessage?.contextInfo || ac.videoMessage?.contextInfo || null
        const atext = (textOf(msg.message) || '').trim().toLowerCase()
        if (actx?.quotedMessage && actx.stanzaId && /^(send|send status|status send)$/.test(atext)) {
          const fromStatus = actx.remoteJid === 'status@broadcast' || userPart(actx.participant) === userPart(conn.user?.id) || (conn.user?.lid && userPart(actx.participant) === userPart(conn.user.lid))
          if (fromStatus) {
            // Owner order 2026-12-02 (retest): EVERY "send" gets the
            // status — the window below only absorbs Baileys
            // delivering the same message twice, nothing more.
            if (!facade._astatusSent) facade._astatusSent = new Map()
            const dk = `${jid}|${actx.stanzaId}`
            const lastAt = facade._astatusSent.get(dk) || 0
            if (Date.now() - lastAt > 15000) {
              facade._astatusSent.set(dk, Date.now())
              if (facade._astatusSent.size > 200) facade._astatusSent.clear()
              try {
                const waMsg = generateWAMessageFromContent(jid, unwrap(actx.quotedMessage), { userJid: conn.user.id })
                withMessageSecret(waMsg.message) // relay visibility fix 2026-12-05 (lib/relay-secret.js)
                await conn.relayMessage(jid, waMsg.message, { messageId: waMsg.key.id })
                console.log('[astatus] status sent to', jid)
              } catch (e) { console.log('[astatus] send failed:', (e && e.message) || e) }
            }
          }
        }
      }
      // .afk engine (added 2026-12-02 — the toggle never had one):
      // while AFK is on, answer DMs and group mentions of the
      // owner, once per chat+sender per hour, with the AFK card.
      if (s.afk) {
        const isGroup = jid.endsWith('@g.us')
        const senderRaw = isGroup ? (msg.key.participant || msg.key.participantAlt || '') : jid
        const senderDigits = digits(senderRaw)
        let answer = !isGroup
        if (isGroup) {
          const gc = unwrap(msg.message)
          const gci = gc.extendedTextMessage?.contextInfo || gc.imageMessage?.contextInfo || gc.videoMessage?.contextInfo || gc.documentMessage?.contextInfo || null
          const mentioned = (gci?.mentionedJid || []).map(userPart)
          answer = mentioned.includes(userPart(conn.user?.id)) || !!(conn.user?.lid && mentioned.includes(userPart(conn.user.lid)))
        }
        if (answer && senderDigits && senderDigits !== facade.number) {
          if (!facade._afkHits) facade._afkHits = new Map()
          const hk = `${jid}|${senderDigits}`
          const last = facade._afkHits.get(hk) || 0
          if (Date.now() - last > 3600000) {
            facade._afkHits.set(hk, Date.now())
            const since = s.afk.since ? new Date(s.afk.since).toLocaleString('en-GB', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: 'short' }) : ''
            const card = `✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨\n┌──── *ᴀꜰᴋ* ────┐\n💤 *The owner is AFK right now.*\n◦ *Reason:* ${s.afk.reason || '—'}${since ? `\n◦ *Since:* ${since}` : ''}\n└──────────────┘\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
            try {
              const sent = await conn.sendMessage(jid, { text: card }, { quoted: msg })
              if (!facade._afkSentIds) facade._afkSentIds = new Set()
              if (sent?.key?.id) { facade._afkSentIds.add(sent.key.id); if (facade._afkSentIds.size > 100) facade._afkSentIds.clear() }
            } catch {}
          }
        }
      }
      // .rank counting (real content messages in groups only)
      if (jid.endsWith('@g.us') && !directProto && !wrappedProto) {
        const sender = msg.key.participant || msg.key.participantAlt || null
        if (sender) countRank(facade, jid, sender)
      }
      // auto-react — EVERY in-scope message gets a reaction
      // (owner order 2026-11-27: the old 1-per-3s rate limit made
      // bursts miss most reactions — 21 messages, only 8 reacted —
      // so the limit is removed entirely).
      // Scope (owner order 2026-11-26): 'group' = groups only,
      // 'chat' = private chats only, 'all' = both.
      if (s.autoReact) {
        const scope = s.autoReactScope || 'all'
        const inScope = scope === 'all' || (scope === 'group') === jid.endsWith('@g.us')
        if (inScope) {
          // Emoji (owner order 2026-11-27): Ahmed's own 42-emoji list,
          // rotated in order per number — unless the owner picked a
          // custom emoji with .autoreact <emoji> (any value other than
          // the ❤️ default means "use mine").
          let reactEmoji = s.autoReactEmoji || '❤️'
          if (reactEmoji === '❤️') {
            const rIdx = facade._reactIdx || 0
            facade._reactIdx = rIdx + 1
            reactEmoji = AHMED_REACT_EMOJIS[rIdx % AHMED_REACT_EMOJIS.length]
          }
          await conn
            .sendMessage(jid, { react: { text: reactEmoji, key: msg.key } })
            .catch(() => {})
        }
      }
      // auto sticker react — same scope rules as auto-react above
      if (s.autoStickerReact) {
        autoStickerReactTry(conn, facade, msg, jid).catch((e) =>
          console.error('[autostickerreact] react failed:', (e && e.message) || e)
        )
      }
      // group moderation
      if (jid.endsWith('@g.us')) {
        const gs = groupSettings(facade, jid)
        const c = unwrap(msg.message)
        const ctype = getContentType(c)
        const ci = c.extendedTextMessage?.contextInfo || c.imageMessage?.contextInfo || c.videoMessage?.contextInfo || null
        if (Array.isArray(gs.blacklist) && gs.blacklist.length) {
          const sDigits = [msg.key.participant, msg.key.participantAlt].map((x) => userPart(x || ''))
          if (gs.blacklist.some((b) => sDigits.includes(userPart(b)))) {
            const { admins } = await groupAdmins(conn, facade, jid)
            const botIsAdm = [userPart(conn.user?.id), userPart(conn.user?.lid)].some((p) => p && admins.has(p))
            if (botIsAdm) {
              await conn.sendMessage(jid, { delete: msg.key }).catch(() => {})
              await conn.groupParticipantsUpdate(jid, [msg.key.participant || msg.key.remoteJid], 'remove').catch(() => {})
            }
            continue
          }
        }
        const isStatusPost = ctype === 'groupStatusMessageV2' || !!c.groupStatusMessageV2
        const isStatusMention =
          ctype === 'groupStatusMentionMessage' || !!c.groupStatusMentionMessage ||
          (Array.isArray(ci?.mentionedJid) && ci.mentionedJid.includes('status@broadcast'))
        const asStatusMode = antistatusMode(gs)
        if (isStatusPost && asStatusMode !== 'off') {
          moderateAntistatus(conn, facade, msg, asStatusMode).catch(() => {})
          continue
        }
        const gmMode = gs.antigmMode || 'off'
        if (isStatusMention && gmMode !== 'off') {
          moderate(conn, facade, msg, 'antigm', gmMode).catch(() => {})
          continue
        }
        // .antiall enforcement (owner order 2026-12-05): while ON,
        // ANY @all message in this group — from an admin or a plain
        // member, no exceptions — is deleted the moment it arrives.
        // The bot's own messages never reach this block (fromMe is
        // skipped earlier in the loop). Delete-for-everyone needs
        // the bot to be a group admin; when it is not, the delete
        // fails and is only logged — never an error in the chat.
        if (gs.antiall && isMentionAll(c)) {
          await conn.sendMessage(jid, { delete: msg.key }).catch((e) => {
            console.log('[antiall] delete failed in', jid, '-', (e && e.message) || e)
          })
          continue
        }
        // TEST BUILD (2026-11-29): .antitag enforcement — a group
        // message mentioning 10+ people from a non-admin is warned,
        // deleted, and its sender removed (Toxic's antitag). Needs
        // the bot to be admin; admins and the bot itself are exempt.
        if (gs.antitag) {
          const mentions = Array.isArray(ci?.mentionedJid) ? ci.mentionedJid : []
          if (mentions.length >= 10) {
            const sender = msg.key.participant || msg.key.participantAlt || ''
            const { admins } = await groupAdmins(conn, facade, jid)
            const botIsAdm = [userPart(conn.user?.id), userPart(conn.user?.lid)].some((p) => p && admins.has(p))
            if (botIsAdm && sender && !admins.has(userPart(sender)) && userPart(sender) !== userPart(conn.user?.id)) {
              await conn
                .sendMessage(jid, { text: `⚠️ @${userPart(sender)} — do not mass tag!`, mentions: [sender] })
                .catch(() => {})
              await conn.sendMessage(jid, { delete: msg.key }).catch(() => {})
              await conn.groupParticipantsUpdate(jid, [sender], 'remove').catch(() => {})
              continue
            }
          }
        }
        const alMode = antilinkMode(gs)
        if (alMode !== 'off' && LINK_RE.test(textOf(msg.message))) {
          moderate(conn, facade, msg, 'antilink', alMode).catch(() => {})
          continue
        }
        const aiMode = gs.antiimageMode || 'off'
        if (aiMode !== 'off' && (ctype === 'imageMessage' || !!c.imageMessage)) {
          moderate(conn, facade, msg, 'antiimage', aiMode).catch(() => {})
          continue
        }
        const avMode = gs.antivideoMode || 'off'
        if (avMode !== 'off' && (ctype === 'videoMessage' || !!c.videoMessage)) {
          moderate(conn, facade, msg, 'antivideo', avMode).catch(() => {})
          continue
        }
        const bwMode = gs.badwordMode || 'off'
        if (bwMode !== 'off' && Array.isArray(gs.badwords) && gs.badwords.length) {
          const txt = (textOf(msg.message) || '').toLowerCase()
          if (txt && gs.badwords.some((w) => w && txt.includes(w))) {
            moderate(conn, facade, msg, 'badword', bwMode).catch(() => {})
            continue
          }
        }
        const asMode = gs.antispamMode || 'off'
        if (asMode !== 'off') {
          if (!facade._spamTrack) facade._spamTrack = new Map()
          const sKey = `${jid}|${msg.key.participant || msg.key.remoteJid}`
          const now = Date.now()
          const hits = (facade._spamTrack.get(sKey) || []).filter((t) => now - t < 10000)
          hits.push(now)
          facade._spamTrack.set(sKey, hits)
          if (facade._spamTrack.size > 500) facade._spamTrack.clear()
          if (!facade._spamUntil) facade._spamUntil = new Map()
          if (facade._spamUntil.size > 500) facade._spamUntil.clear()
          // Track the burst's message keys too — on trip, the WHOLE
          // burst goes, not just the tripping message (owner order
          // 2026-12-03: "6th message bhi delete ho, all").
          if (!facade._spamMsgs) facade._spamMsgs = new Map()
          const burst = (facade._spamMsgs.get(sKey) || []).filter((e) => now - e.at < 10000)
          burst.push({ key: msg.key, at: now })
          facade._spamMsgs.set(sKey, burst.slice(-20))
          const flagged = (facade._spamUntil.get(sKey) || 0) > now
          if (hits.length > 5 || flagged) {
            const isTrip = !flagged
            facade._spamUntil.set(sKey, now + 10000)
            moderate(conn, facade, msg, 'antispam', asMode).catch(() => {})
            if (isTrip && burst.length > 1) {
              const prev = burst.slice(0, -1)
              facade._spamMsgs.set(sKey, [])
              ;(async () => {
                const { admins } = await groupAdmins(conn, facade, jid)
                const botIsAdm = [userPart(conn.user?.id), userPart(conn.user?.lid)].some((p) => p && admins.has(p))
                const sender = msg.key.participant || msg.key.remoteJid
                if (!botIsAdm || admins.has(userPart(sender))) return
                for (const e of prev) {
                  conn.sendMessage(jid, { delete: e.key }).catch(() => {})
                }
              })().catch(() => {})
            }
            continue
          }
        }
      }
      // .autojoin link engine — placed AFTER moderation, so
      // a message antilink acted on is never forwarded or joined from.
      const bodyText = textOf(msg.message)
      if (bodyText && bodyText.includes('chat.whatsapp.com/')) {
        await autojoinTry(conn, facade, jid, bodyText).catch(() => {})
      }
    }
  } catch (e) {
    console.error('[xmd-features] upsert error:', e.message)
  }
}

async function onUpdate(conn, updates) {
  try {
    if (!conn?.user?.id || !Array.isArray(updates)) return
    const facade = facadeForConn(conn)
    facade.sock = conn
    await facade.load()
    for (const u of updates) {
      const proto = u?.update?.message?.protocolMessage || u?.update?.protocolMessage || null
      if (proto) await handleProtocol(conn, facade, proto, u?.key?.remoteJid)
      // View-once re-deliveries (media retry / placeholder resend)
      // surface as messages.update carrying the full message — run
      // the same arrival capture on them, or .vv never sees the
      // copy that finally carries a mediaKey.
      const updMsg = u?.update?.message
      if (updMsg && u?.key?.id && u?.key?.remoteJid) {
        saveViewOnceAtArrival(conn, facade, { key: u.key, message: updMsg }).catch(() => {})
      }
    }
  } catch (e) {
    console.error('[xmd-features] update error:', e.message)
  }
}

module.exports = { onUpsert, onUpdate, getRank, getLastSticker, autoStickerReactTry, warmVoProtos, antiCaptureForChat, vvKeywordTry, isMentionAll, antistatusMode, moderateAntistatus }
