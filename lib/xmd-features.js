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
//     mentions), ANTISTATUS (group status posts: delete+warn+kick)
// All settings live in the session facade (lib/xmd-adapter), so every
// connected number has its own independent switches. Defaults are
// OFF except always-online (handled in the adapter/shim).
// ============================================
const { getContentType, downloadMediaMessage, generateWAMessageFromContent } = require('@whiskeysockets/baileys')
const { getFacade } = require('./xmd-adapter')
const store = require('./dbsession')
const crypto = require('crypto')
const { AHMED_REACT_EMOJIS } = require('./xmd-emojis')

const digits = (s) => String(s || '').replace(/\D/g, '')
// The session facade is keyed by the CLEAN bot number everywhere
// else (adapter, dispatch). conn.user.id carries a device suffix
// ("923…:12@s.whatsapp.net") — digits() alone would glue the device
// number onto the phone number and land on a phantom facade whose
// settings/cache nothing else ever reads.
const facadeForConn = (conn) =>
  getFacade(digits(String(conn?.user?.id || '').split('@')[0].split(':')[0]))
const userPart = (x) => String(x || '').split('@')[0].split(':')[0]
const CACHE_CAP = 400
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
function groupSettings(facade, jid) {
  if (!facade.settings.groups) facade.settings.groups = {}
  if (!facade.settings.groups[jid]) {
    facade.settings.groups[jid] = { antilink: false, welcome: false, goodbye: false, pdm: false }
  }
  return facade.settings.groups[jid]
}
function antilinkMode(gs) {
  if (gs.antilinkMode) return gs.antilinkMode
  return gs.antilink ? 'warn' : 'off' // legacy boolean = delete + warn
}

async function selfJid(conn) {
  const p = userPart(conn.user?.id)
  return p ? `${p}@s.whatsapp.net` : null
}

function cachePut(facade, msg) {
  if (!facade._msgCache) facade._msgCache = new Map()
  const cache = facade._msgCache
  const k = `${msg.key.remoteJid}|${msg.key.id}`
  cache.set(k, {
    key: msg.key,
    message: msg.message,
    fromMe: !!msg.key.fromMe,
    sender: msg.key.participant || msg.key.remoteJid,
    ts: Date.now(),
  })
  while (cache.size > CACHE_CAP) cache.delete(cache.keys().next().value)
}
function cacheGet(facade, jid, id) {
  const cache = facade._msgCache
  if (!cache) return null
  const hit = cache.get(`${jid}|${id}`)
  if (hit) return hit
  // LID era: the delete event's jid form can differ from the arrival
  // form (lid vs pn) — fall back to a by-id scan.
  for (const [k, v] of cache) {
    if (k.endsWith(`|${id}`)) return v
  }
  return null
}
// ============================================================
// View-once arrival capture (ported from the test build, where it
// was proven live 2026-11-30). WhatsApp only delivers view-once
// media to a companion whose live connection claims the Android
// device class (see the browser split in main.js xmdPair); when it
// does arrive, the mediaKey is fresh ONLY at arrival — later,
// WhatsApp strips the key from every copy a companion can reach.
// So the copy is downloaded and stashed at arrival, keyed by the
// exact message id, and .vv serves THAT copy. No sender-scan or
// substitution fallbacks: a stash hit is always the same message
// the user replied to.
// ============================================================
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

async function stashVoCopy(conn, facade, msg, inner) {
  const jid = msg.key?.remoteJid
  const buf = await downloadMediaMessage(msg, 'buffer', {}).catch(() => null)
  if (!buf || !buf.length || buf.length > 32 * 1024 * 1024) return
  if (!facade._voSavedById) facade._voSavedById = new Map()
  const entry = {
    ts: Date.now(),
    kind: inner.type.replace('Message', ''),
    buffer: buf,
    mimetype: inner.node.mimetype || '',
    ptt: !!inner.node.ptt,
    caption: inner.node.caption || '',
  }
  facade._voSavedById.set(`${jid}|${msg.key.id}`, entry)
  // Persist in the session DB too — the in-memory copy dies on
  // restart, the DB copy keeps the view-once openable for 3 days.
  if (facade.number) store.saveVoCopy(facade.number, `${jid}|${msg.key.id}`, entry).catch(() => {})
  while (facade._voSavedById.size > 60) facade._voSavedById.delete(facade._voSavedById.keys().next().value)
}

async function saveViewOnceAtArrival(conn, facade, msg) {
  try {
    const jid = msg.key?.remoteJid
    if (!jid || msg.key.fromMe) return
    const inner = voInnerOf(msg.message)
    if (!inner) {
      // Modern WhatsApp can also deliver a view-once as a PLAIN
      // media message — no wrapper, no viewOnce flag — that still
      // carries its mediaKey; the phone-side copy is the one marked
      // view-once. If the key is here, capture the copy anyway
      // under the arrival id: the .vv quoted copy proves the
      // view-once-ness, this stash provides the media.
      const keys = Object.keys(msg.message || {})
      const mediaKeyName = keys.find((k) => /^(image|video|audio)Message$/.test(k))
      if (mediaKeyName) {
        const node = msg.message[mediaKeyName] || {}
        if (node.mediaKey) {
          if (!facade._voProtos) facade._voProtos = new Map()
          facade._voProtos.set(msg.key.id, { key: msg.key, message: msg.message, ts: Date.now() })
          while (facade._voProtos.size > 120) facade._voProtos.delete(facade._voProtos.keys().next().value)
          await stashVoCopy(conn, facade, msg, { type: mediaKeyName, node })
        }
      }
      return
    }
    // Dedicated proto store for .vv, keyed by message id alone —
    // jid forms differ between arrival and reply in the LID era,
    // and the shared _msgCache evicts long before a busy chat's .vv.
    if (!facade._voProtos) facade._voProtos = new Map()
    facade._voProtos.set(msg.key.id, { key: msg.key, message: msg.message, ts: Date.now() })
    while (facade._voProtos.size > 120) facade._voProtos.delete(facade._voProtos.keys().next().value)
    if (!inner.node?.mediaKey) return
    await stashVoCopy(conn, facade, msg, inner)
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
      ? `${banner}\n\n┌─── ❖ *𝐀𝐍𝐓𝐈-𝐃𝐄𝐋𝐄𝐓𝐄* ❖ ───┐\n│ 🗑️ *From:* @${senderNum}\n│ 💬 *Chat:* ${chatName}\n└──────────────────────┘\n\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
      : `${banner}\n\n┌─── ❖ *𝐀𝐍𝐓𝐈-𝐄𝐃𝐈𝐓* ❖ ───┐\n│ ✏️ *From:* @${senderNum}\n│ 💬 *Chat:* ${chatName}\n│\n│ *Original:*\n│ ${body || '(media)'}\n│\n│ *Edited to:*\n│ ${newText || '(media)'}\n└──────────────────────┘\n\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
  // Try to re-send the captured media itself; fall back to text.
  if (kind === 'delete' && mediaType) {
    try {
      const buf = await downloadMediaMessage(
        { key: original.key, message: original.message },
        'buffer',
        {}
      )
      if (buf) {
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
        return
      }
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
  const original = cacheGet(facade, jid, proto.key.id)
  if (!original) return
  if (original.fromMe) return // owner order: never capture the bot's own messages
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
  const warnText =
    kind === 'antilink' ? 'links are not allowed in this group' :
    kind === 'antigm' ? 'status mentions are not allowed in this group' :
    'posting a status in this group is not allowed'
  try {
    await conn.sendMessage(jid, { delete: msg.key })
  } catch {}
  if (mode === 'warn' || kind === 'antistatus') {
    await conn
      .sendMessage(jid, { text: `⚠️ @${userPart(sender)} — ${warnText}.`, mentions: [sender] })
      .catch(() => {})
  }
  if (mode === 'kick' || kind === 'antistatus') {
    await conn.groupParticipantsUpdate(jid, [sender], 'remove').catch(() => {})
  }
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

// ---------- .alink forwarder + .autojoin (owner order 2026-11-27) ----------
// .alink design + safeguards per the ChatGPT recheck of 2026-11-27:
// groups only as sources (DMs excluded), native invite card with the
// group DP (never plain text — approval-mode groups are skipped
// because their card cannot load), Postgres dedupe by invite hash
// (24h), max 1 post / 2 min, 100 posts/day, uncertain sends are never
// retried, a forbidden send disables the feature + notifies the owner.
// .autojoin (his old Levanter plugin): joins open groups, sends a join
// REQUEST to approval groups (the same invite-accept call — the
// server files it as a membership request), max 1 attempt / 3 min,
// 20/day, a group is never re-tried inside 7 days.
const INVITE_RE = /chat\.whatsapp\.com\/(?:invite\/)?([0-9A-Za-z]{20,})/g
const ALINK_HEADER = '✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨'
const ALINK_GAP_MS = 2 * 60 * 1000
const ALINK_DAILY_CAP = 100
const AUTOJOIN_GAP_MS = 3 * 60 * 1000
const AUTOJOIN_DAILY_CAP = 20
const AUTOJOIN_RETRY_MS = 7 * 24 * 3600 * 1000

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

async function buildInviteCard(conn, code, info) {
  let thumb
  try {
    const pu = await conn.profilePictureUrl(info.id, 'preview')
    if (pu) {
      const r = await fetch(pu)
      if (r.ok) thumb = Buffer.from(await r.arrayBuffer())
    }
  } catch (e) {}
  return {
    groupInviteMessage: {
      groupJid: info.id,
      inviteCode: code,
      ...(info.inviteExpiration ? { inviteExpiration: info.inviteExpiration } : {}),
      groupName: info.subject || 'WhatsApp Group',
      ...(thumb ? { jpegThumbnail: thumb } : {}),
      groupType: 'DEFAULT',
    },
  }
}

async function alinkForward(conn, facade, sourceJid, text) {
  const cfg = facade.settings.alink
  if (!cfg?.enabled || !cfg.targetJid || sourceJid === cfg.targetJid) return
  const codes = inviteCodes(text).slice(0, 2)
  if (!codes.length) return
  if (facade._alinkLastAt && Date.now() - facade._alinkLastAt < ALINK_GAP_MS) return
  for (const code of codes) {
    const info = await resolveInvite(conn, facade, code)
    if (!info?.id || info.id === cfg.targetJid) continue
    if (info.joinApprovalMode) continue // card cannot load; owner order: never plain text
    if ((await store.countAlinkToday(facade.number, cfg.targetJid)) >= ALINK_DAILY_CAP) return
    const hash = crypto.createHash('sha256').update(code).digest('hex')
    if (!(await store.claimAlinkInvite(facade.number, cfg.targetJid, hash))) continue
    facade._alinkLastAt = Date.now()
    try {
      await conn.sendMessage(cfg.targetJid, { text: ALINK_HEADER })
      const card = await buildInviteCard(conn, code, info)
      const waMsg = generateWAMessageFromContent(cfg.targetJid, card, { userJid: conn.user.id })
      await conn.relayMessage(cfg.targetJid, waMsg.message, { messageId: waMsg.key.id })
      console.log('[alink] forwarded', JSON.stringify({ number: facade.number, to: cfg.targetJid, group: info.id }))
    } catch (e) {
      const m = String((e && e.message) || e || '')
      console.log('[alink] send failed', JSON.stringify({ number: facade.number, reason: m.slice(0, 120) }))
      if (/forbidden|403|not-authorized|not authorized/i.test(m)) {
        cfg.enabled = false
        facade.saveSettings()
        const self = await selfJid(conn).catch(() => null)
        if (self) {
          await conn
            .sendMessage(self, { text: '⚠️ *.alink turned OFF* — I could not post into your registered group (I may have been removed, or posting was restricted). Register it again with .alink to re-enable.' })
            .catch(() => {})
        }
      }
    }
    break // at most one forwarded card per incoming message
  }
}

async function botGroupSet(conn, facade) {
  if (facade._ajGroups && facade._ajGroupsAt && Date.now() - facade._ajGroupsAt < 5 * 60 * 1000) return facade._ajGroups
  const all = await conn.groupFetchAllParticipating().catch(() => ({}))
  facade._ajGroups = new Set(Object.keys(all || {}))
  facade._ajGroupsAt = Date.now()
  return facade._ajGroups
}

async function autojoinTry(conn, facade, sourceJid, text) {
  if (!facade.settings.autojoin) return
  const codes = inviteCodes(text).slice(0, 1)
  if (!codes.length) return
  const today = new Date().toISOString().slice(0, 10)
  if (facade._ajDay !== today) { facade._ajDay = today; facade._ajToday = 0 }
  if ((facade._ajToday || 0) >= AUTOJOIN_DAILY_CAP) return
  if (facade._ajLastAt && Date.now() - facade._ajLastAt < AUTOJOIN_GAP_MS) return
  const info = await resolveInvite(conn, facade, codes[0])
  if (!info?.id || info.id === sourceJid) return
  const seen = await store.getAutojoinSeen(facade.number, info.id)
  if (seen && seen.ageMs < AUTOJOIN_RETRY_MS) return
  const mine = await botGroupSet(conn, facade)
  if (mine.has(info.id)) {
    await store.markAutojoinSeen(facade.number, info.id, 'joined')
    return
  }
  facade._ajLastAt = Date.now()
  facade._ajToday = (facade._ajToday || 0) + 1
  try {
    await conn.groupAcceptInvite(codes[0])
    await store.markAutojoinSeen(facade.number, info.id, info.joinApprovalMode ? 'requested' : 'joined')
    if (facade._ajGroups) facade._ajGroups.add(info.id)
    console.log('[autojoin]', JSON.stringify({ number: facade.number, group: info.id, mode: info.joinApprovalMode ? 'requested' : 'joined' }))
  } catch (e) {
    await store.markAutojoinSeen(facade.number, info.id, 'failed')
    console.log('[autojoin] failed', JSON.stringify({ number: facade.number, group: info.id, reason: String((e && e.message) || e || '').slice(0, 120) }))
  }
}

async function onUpsert(conn, ev) {
  try {
    if (!conn?.user?.id) return
    const facade = facadeForConn(conn)
    facade.sock = conn
    await facade.load()
    const s = facade.settings
    const messages = ev?.messages || []
    for (const msg of messages) {
      if (!msg?.key?.remoteJid || !msg.message) continue
      const jid = msg.key.remoteJid
      if (jid.endsWith('@newsletter')) continue
      // status view (owner toggle; default OFF)
      if (jid === 'status@broadcast') {
        if (ev.type === 'notify') {
          // TEMP [ST-DIAG] 2026-11-27: prove whether status upserts
          // arrive and whether readMessages actually marks them seen
          // (Ahmed reports auto status seen does not work). Remove
          // once the fix is confirmed live.
          console.log('[ST-DIAG] status upsert', JSON.stringify({ number: facade.number, id: msg.key.id, participant: msg.key.participant || null, fromMe: !!msg.key.fromMe, viewOn: !!s.autoStatusView }))
          if (s.autoStatusView && !msg.key.fromMe) {
            await conn
              .readMessages([msg.key])
              .then(() => console.log('[ST-DIAG] per-number status seen ok', JSON.stringify({ number: facade.number, id: msg.key.id })))
              .catch((e) => console.log('[ST-DIAG] per-number status seen FAILED:', e.message))
          }
        }
        continue
      }
      // protocol events (delete / edit) can ride inside upsert
      const directProto = msg.message.protocolMessage
      const wrappedProto = msg.message.editedMessage?.message?.protocolMessage
      if (directProto) await handleProtocol(conn, facade, directProto, jid)
      if (wrappedProto) await handleProtocol(conn, facade, wrappedProto, jid)
      // cache originals for anti-delete / anti-edit
      if (!directProto && !wrappedProto && msg.key.id) cachePut(facade, msg)
      // view-once: save the media copy at arrival (fire-and-forget)
      if (!directProto && !wrappedProto && msg.key.id) saveViewOnceAtArrival(conn, facade, msg).catch(() => {})
      if (ev.type !== 'notify' || msg.key.fromMe) continue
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
            .then(() => console.log(`[AR] reacted ${reactEmoji} jid=${jid}`))
            .catch((e) => console.log('[AR] react FAILED:', e.message))
        }
      }
      // group moderation
      if (jid.endsWith('@g.us')) {
        const gs = groupSettings(facade, jid)
        const c = unwrap(msg.message)
        const ctype = getContentType(c)
        const ci = c.extendedTextMessage?.contextInfo || c.imageMessage?.contextInfo || c.videoMessage?.contextInfo || null
        const isStatusPost = ctype === 'groupStatusMessageV2' || !!c.groupStatusMessageV2
        const isStatusMention =
          ctype === 'groupStatusMentionMessage' || !!c.groupStatusMentionMessage ||
          (Array.isArray(ci?.mentionedJid) && ci.mentionedJid.includes('status@broadcast'))
        if (isStatusPost && gs.antistatus) {
          await moderate(conn, facade, msg, 'antistatus', 'kick')
          continue
        }
        const gmMode = gs.antigmMode || 'off'
        if (isStatusMention && gmMode !== 'off') {
          await moderate(conn, facade, msg, 'antigm', gmMode)
          continue
        }
        const alMode = antilinkMode(gs)
        if (alMode !== 'off' && LINK_RE.test(textOf(msg.message))) {
          await moderate(conn, facade, msg, 'antilink', alMode)
          continue
        }
      }
      // .alink + .autojoin link engines — placed AFTER moderation, so
      // a message antilink acted on is never forwarded or joined from.
      // .alink sources: groups AND private chats (owner order
      // 2026-11-27 21:47 PKT — DMs included; channels/status never
      // reach this point as sources).
      const bodyText = textOf(msg.message)
      if (bodyText && bodyText.includes('chat.whatsapp.com/')) {
        if (!jid.endsWith('@newsletter')) await alinkForward(conn, facade, jid, bodyText).catch(() => {})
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
      // View-once re-deliveries (media retry) can surface as
      // messages.update carrying the full message — run the same
      // arrival capture on them, or .vv never sees the copy that
      // finally carries a mediaKey.
      const updMsg = u?.update?.message
      if (updMsg && u?.key?.id && u?.key?.remoteJid && !u.key.fromMe) {
        saveViewOnceAtArrival(conn, facade, { key: u.key, message: updMsg }).catch(() => {})
      }
    }
  } catch (e) {
    console.error('[xmd-features] update error:', e.message)
  }
}

module.exports = { onUpsert, onUpdate, getRank }
