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
const { getContentType, downloadMediaMessage } = require('@whiskeysockets/baileys')
const { getFacade } = require('./xmd-adapter')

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
        if (ev.type === 'notify' && s.autoStatusView && !msg.key.fromMe) {
          await conn.readMessages([msg.key]).catch(() => {})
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
      if (ev.type !== 'notify' || msg.key.fromMe) continue
      // auto-react (rate limited: at most 1 per 3s per session).
      // Scope (owner order 2026-11-26): 'group' = groups only,
      // 'chat' = private chats only, 'all' = both.
      if (s.autoReact) {
        const scope = s.autoReactScope || 'all'
        const inScope = scope === 'all' || (scope === 'group') === jid.endsWith('@g.us')
        const now = Date.now()
        if (inScope && (!facade._lastReactAt || now - facade._lastReactAt > 3000)) {
          facade._lastReactAt = now
          await conn
            .sendMessage(jid, { react: { text: s.autoReactEmoji || '❤️', key: msg.key } })
            .then(() => console.log(`[AR] reacted jid=${jid}`))
            .catch(() => {})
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
    }
  } catch (e) {
    console.error('[xmd-features] update error:', e.message)
  }
}

module.exports = { onUpsert, onUpdate }
