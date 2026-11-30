'use strict'

/*
 * AHMED XMD — extended group commands plugin (batch: groupx).
 * Destructive commands (.left/.leaveall/.kall/.dll) are owner-only
 * (fromMe). .pdm's alert itself lives in lib/handler.js
 * (handleParticipantsUpdate) — this file only carries the toggle.
 * .gcs/.gst post a REAL group status (WhatsApp's status-inside-a-
 * group, Levanter-style) — wrapped in groupStatusMessageV2 and
 * relayed to the group jid. They must NEVER post to the account's
 * personal status (that is .setstatus, in plugins/owner.js, which
 * uses postStatus/allGroupsAudience below).
 */

const {
  downloadMediaMessage,
  getContentType,
  generateWAMessageFromContent,
  generateWAMessageContent,
  generateMessageID,
  proto,
} = require('@whiskeysockets/baileys')

const { fetchLinkPreview, findFirstUrl } = require('../lib/linkpreview')

const digits = (jid) => (jid || '').split('@')[0].split(':')[0]
const userPart = (jid) => (jid || '').split('@')[0].split(':')[0]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const isAdminEntry = (p) => !!(p && (p.admin === 'admin' || p.admin === 'superadmin'))

// ---------- native invite cards (shared by .linktest and .tsend) ----------
// A hand-built linkPreview does NOT reproduce WhatsApp's native
// invite card (ChatGPT recheck 2026-11-26) — these build the real
// groupInviteMessage / newsletterFollowerInviteMessage protos.
// Each returns a proto content object, or null when unresolvable.
async function dlBuf(u) {
  const r = await fetch(u)
  if (!r.ok) throw new Error('picture download ' + r.status)
  return Buffer.from(await r.arrayBuffer())
}
async function buildGroupCard(sock, code) {
  const info = await sock.groupGetInviteInfo(code)
  if (!info || !info.id) return null
  let thumb
  try {
    const pu = await sock.profilePictureUrl(info.id, 'preview')
    if (pu) thumb = await dlBuf(pu)
  } catch (e) {}
  // WhatsApp renders "Invite expired" when inviteExpiration (unix
  // SECONDS) is missing or in the past. The value Baileys hands back
  // for share-links can be stale/zero — always send a future
  // expiration, the way the phone itself does.
  let exp = Number(info.inviteExpiration) || 0
  if (exp > 1e12) exp = Math.floor(exp / 1000)
  const nowSec = Math.floor(Date.now() / 1000)
  if (!exp || exp < nowSec) exp = nowSec + 30 * 24 * 3600
  return {
    groupInviteMessage: {
      groupJid: info.id,
      inviteCode: code,
      inviteExpiration: exp,
      groupName: info.subject || 'WhatsApp Group',
      ...(thumb ? { jpegThumbnail: thumb } : {}),
      groupType: 'DEFAULT',
    },
  }
}
async function buildChannelCard(sock, code, caption) {
  const meta = await sock.newsletterMetadata('invite', code)
  if (!meta || !meta.id) return null
  const nameOf = (v) => (!v ? '' : typeof v === 'string' ? v : v.text || v.name || '')
  const cname = nameOf(meta.name) || nameOf(meta.thread_metadata && meta.thread_metadata.name) || 'WhatsApp Channel'
  let thumb
  try {
    const pu = await sock.profilePictureUrl(meta.id, 'preview')
    if (pu) thumb = await dlBuf(pu)
  } catch (e) {}
  return {
    newsletterFollowerInviteMessage: {
      newsletterJid: meta.id,
      newsletterName: cname,
      ...(thumb ? { jpegThumbnail: thumb } : {}),
      caption: caption || 'AHMED XMD',
    },
  }
}
async function relayCard(sock, jid, content) {
  const waMsg = generateWAMessageFromContent(jid, content, { userJid: sock.user.id })
  await sock.relayMessage(jid, waMsg.message, { messageId: waMsg.key.id })
}

async function needGroup(ctx) {
  if (!ctx.isGroup) {
    await ctx.reply('❌ Group only command.')
    return false
  }
  return true
}

async function needAdmin(ctx, { bot = false } = {}) {
  if (!(await ctx.senderIsAdmin())) {
    await ctx.reply('🔒 This command is for group admins only.')
    return false
  }
  if (bot && !(await ctx.botIsAdmin())) {
    await ctx.reply('⛔ Make me admin first.')
    return false
  }
  return true
}

/** Every identity form of the bot itself (PN JID + LID), user-part keyed. */
function botUserParts(sock) {
  return new Set([sock.user?.id, sock.user?.lid].filter(Boolean).map(userPart))
}

/**
 * Resolve what .gcs/.gst should post, in Ahmed's order: the QUOTED
 * message first (image/video/audio/text), then media sent together
 * with the command itself, then the typed argument text.
 * Returns { content, isText } or null when there is nothing to post.
 */
async function resolveStatusContent(sock, msg, ctx) {
  const sources = []
  const q = ctx.quoted()
  if (q) sources.push(q)
  sources.push(msg)
  for (const target of sources) {
    const tm = ctx.unwrap(target)
    const t = getContentType(tm)
    const inner = t ? tm[t] : null
    if (t === 'imageMessage' || t === 'videoMessage' || t === 'audioMessage') {
      const buf = await downloadMediaMessage(target, 'buffer', {}).catch(() => null)
      if (!buf) return { error: '❌ Failed to download that media.' }
      const caption = (ctx.args || '').trim() || inner?.caption || undefined
      // A caption that IS the command itself (media sent with .gcs as
      // its caption) must not become the status caption.
      const cleanCaption = caption && !/^\.(gcs|gst|setstatus)\b/i.test(caption) ? caption : undefined
      if (t === 'imageMessage') return { content: { image: buf, caption: cleanCaption }, isText: false }
      if (t === 'videoMessage') return { content: { video: buf, caption: cleanCaption }, isText: false }
      return {
        content: {
          audio: buf,
          mimetype: inner?.mimetype || 'audio/ogg; codecs=opus',
          ptt: !!inner?.ptt,
        },
        isText: false,
      }
    }
    if (t === 'conversation' || t === 'extendedTextMessage') {
      const txt = (t === 'conversation' ? inner : inner?.text || '').trim()
      // The command message itself is a text source only via its
      // arguments — never post the raw ".gcs" command as a status.
      if (target !== msg && txt) return { content: { text: txt }, isText: true }
    }
  }
  const argText = (ctx.args || '').trim()
  if (argText) return { content: { text: argText }, isText: true }
  return null
}

async function postStatus(sock, content, isText, statusJidList) {
  const options = { statusJidList }
  if (isText) {
    options.backgroundColor = '#25D366'
    options.font = 1
    // Text status carrying a link goes out WITH its link preview
    // (owner order 2026-11-30 — previews everywhere the bot sends
    // a channel/group link, status included).
    try {
      const url = findFirstUrl(content.text || '')
      if (url) {
        const preview = await fetchLinkPreview(url, sock.waUploadToServer)
        if (preview) content = { ...content, linkPreview: preview }
      }
    } catch {}
  }
  await sock.sendMessage('status@broadcast', content, options)
}

/**
 * Post a REAL group status into ONE group. Mechanism (rc13 proto +
 * the November 2026 Baileys group-status investigation, reviewed
 * with ChatGPT 2026-11-25): wrap the content in
 * groupStatusMessageV2 with contextInfo.isGroupStatus on the inner
 * message, and relay it to the GROUP jid together with the
 * group-status stanza metadata node. Media is uploaded FIRST via
 * generateWAMessageContent — relayMessage never uploads.
 */
async function postGroupStatus(sock, groupJid, resolved) {
  let inner
  if (resolved.isText) {
    const ext = {
      text: resolved.content.text,
      backgroundArgb: 0xff25d366,
      font: 1,
      contextInfo: { isGroupStatus: true },
    }
    // Link preview inside the group status too (owner order
    // 2026-11-30 — previews everywhere a link is sent). The raw
    // proto takes the WAUrlInfo fields directly.
    try {
      const url = findFirstUrl(resolved.content.text || '')
      if (url) {
        const p = await fetchLinkPreview(url, sock.waUploadToServer)
        if (p) {
          ext.matchedText = p['matched-text']
          ext.canonicalUrl = p['canonical-url']
          ext.title = p.title
          if (p.description) ext.description = p.description
          if (p.jpegThumbnail) ext.jpegThumbnail = p.jpegThumbnail
          const hq = p.highQualityThumbnail
          if (hq) {
            if (hq.jpegThumbnail) ext.jpegThumbnail = hq.jpegThumbnail
            if (hq.directPath) ext.thumbnailDirectPath = hq.directPath
            if (hq.mediaKey) ext.thumbnailMediaKey = hq.mediaKey
            if (hq.mediaKeyTimestamp) ext.mediaKeyTimestamp = hq.mediaKeyTimestamp
            if (hq.fileEncSha256) ext.thumbnailEncSha256 = hq.fileEncSha256
            if (hq.fileSha256) ext.thumbnailSha256 = hq.fileSha256
            if (hq.width) ext.thumbnailWidth = hq.width
            if (hq.height) ext.thumbnailHeight = hq.height
          }
          ext.previewType = 0
        }
      }
    } catch {}
    inner = { extendedTextMessage: ext }
  } else {
    const prepared = await generateWAMessageContent(resolved.content, { upload: sock.waUploadToServer })
    const type = Object.keys(prepared || {}).find((k) => /^(image|video|audio)Message$/.test(k))
    if (!type) throw new Error('media preparation failed')
    inner = {
      [type]: {
        ...prepared[type],
        contextInfo: { ...(prepared[type].contextInfo || {}), isGroupStatus: true },
      },
    }
  }
  const waMsg = generateWAMessageFromContent(
    groupJid,
    proto.Message.fromObject({ groupStatusMessageV2: { message: inner } }),
    { messageId: generateMessageID() }
  )
  await sock.relayMessage(groupJid, waMsg.message, {
    messageId: waMsg.key.id,
    additionalNodes: [{ tag: 'meta', attrs: { is_group_status: 'true', origin: 'group_status' } }],
  })
}

/** Is the BOT an admin of the group this metadata describes? */
function botAdminIn(sock, meta) {
  const parts = botUserParts(sock)
  const me = (meta?.participants || []).find(
    (p) =>
      (p?.id && parts.has(userPart(p.id))) ||
      (p?.phoneNumber && parts.has(userPart(p.phoneNumber))) ||
      (p?.lid && parts.has(userPart(p.lid)))
  )
  return isAdminEntry(me)
}

/**
 * Best status-audience JID for one group participant. On rc13 a
 * participant's `id` is often the LID form (@lid) while the phone
 * number rides in `phoneNumber` (or `participantAlt` on message
 * keys). A status audience addressed by raw LIDs reaches nobody,
 * so the phone-number form wins whenever Baileys supplies it; the
 * participant's own id is the fallback, used as-is.
 */
function audienceJidOf(p) {
  const pn = p?.phoneNumber || p?.participantAlt || ''
  const digits = String(pn).split('@')[0].split(':')[0].replace(/\D/g, '')
  if (digits) return `${digits}@s.whatsapp.net`
  return p?.id || null
}

/** Deduped status audience from a participant list. */
function buildAudience(participants) {
  const set = new Set()
  for (const p of participants || []) {
    const j = audienceJidOf(p)
    if (j) set.add(j)
  }
  return [...set]
}

/** { total, pn, lid } split of an audience list — for decision logs. */
function audienceStats(list) {
  let pn = 0
  for (const j of list || []) if (String(j).endsWith('@s.whatsapp.net')) pn++
  return { total: (list || []).length, pn, lid: (list || []).length - pn }
}

/** One-line error text for replies/logs (never a stack). */
function shortErr(e) {
  const m = (e && e.message) || String(e || 'unknown error')
  return m.length > 120 ? m.slice(0, 120) + '…' : m
}

/** Deduped union of the participants of ALL groups this bot is in. */
async function allGroupsAudience(sock) {
  const groups = await sock.groupFetchAllParticipating().catch(() => null)
  if (!groups) return null
  const audience = new Set()
  for (const g of Object.values(groups)) {
    for (const j of buildAudience(g?.participants || [])) audience.add(j)
  }
  return [...audience]
}

module.exports = {
  // Exposed for plugins/owner.js (.setstatus) — the plugin loader
  // ignores this key.
  _internals: { resolveStatusContent, postStatus, postGroupStatus, botAdminIn, allGroupsAudience, buildAudience, audienceStats, shortErr, buildGroupCard, relayCard },
  commands: [
    {
      pattern: 'left',
      fromMe: true,
      desc: 'leave this group (owner)',
      usage: '.left — run it inside the group to leave',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!ctx.isGroup) return ctx.reply('❌ *Use:* .left — run it inside the group to leave.')
        await ctx.reply('👋 Leaving this group')
        await sock.groupLeave(ctx.jid).catch(() => {})
      },
    },
    {
      pattern: 'leaveall',
      fromMe: true,
      desc: 'leave ALL groups this bot is in (owner)',
      usage: '.leaveall',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        const groups = await sock.groupFetchAllParticipating().catch(() => null)
        if (!groups) return ctx.reply('❌ Could not fetch the group list.')
        const ids = Object.values(groups).map((g) => g?.id).filter(Boolean)
        if (!ids.length) return ctx.reply('✅ This bot is not in any group.')
        await ctx.reply(`⏳ Leaving all ${ids.length} groups…`)
        // The current group is left LAST — the final report has to be
        // sent from inside it before the bot goes.
        const currentIsGroup = ctx.isGroup && ids.includes(ctx.jid)
        const others = ids.filter((id) => id !== ctx.jid)
        let left = 0
        for (const gid of others) {
          const ok = await sock.groupLeave(gid).then(() => true).catch(() => false)
          if (ok) left++
          await sleep(600)
        }
        if (currentIsGroup) {
          await ctx
            .reply(`✅ Left ${left + 1} groups.`)
            .catch(() => {})
          await sock.groupLeave(ctx.jid).catch(() => {})
        } else {
          await ctx.reply(`✅ Left ${left} groups.`)
        }
      },
    },
    {
      pattern: 'kall',
      fromMe: true,
      desc: 'remove ALL members of this group except the bot (owner)',
      usage: '.kall — run it inside the group',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx, { bot: true }))) return
        const meta =
          (await sock.groupMetadata(ctx.jid).catch(() => null)) || (await ctx.getGroupMeta())
        if (!meta) return ctx.reply('❌ Could not read group info.')
        const mine = botUserParts(sock)
        const targets = (meta.participants || [])
          .filter((p) => !mine.has(userPart(p.id)))
          .map((p) => p.id)
        if (!targets.length) return ctx.reply('✅ No members to remove.')
        let removed = 0
        let failed = 0
        const CHUNK = 50
        for (let i = 0; i < targets.length; i += CHUNK) {
          const chunk = targets.slice(i, i + CHUNK)
          const res = await sock
            .groupParticipantsUpdate(ctx.jid, chunk, 'remove')
            .catch(() => null)
          if (!res) {
            failed += chunk.length
          } else if (Array.isArray(res) && res.length) {
            // Per-participant results: '200' removed, anything else
            // (e.g. '403' for the group creator) refused by WhatsApp.
            for (const r of res) {
              if (String(r?.status) === '200') removed++
              else failed++
            }
            if (res.length < chunk.length) removed += chunk.length - res.length
          } else {
            removed += chunk.length
          }
          if (i + CHUNK < targets.length) await sleep(800)
        }
        let out = `✅ Removed ${removed} members`
        if (failed) out += `\n⚠️ ${failed} could not be removed`
        await ctx.reply(out)
      },
    },
    {
      pattern: 'dll',
      fromMe: true,
      desc: 'demote ALL admins of this group except the bot (owner)',
      usage: '.dll — run it inside the group',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx, { bot: true }))) return
        const meta =
          (await sock.groupMetadata(ctx.jid).catch(() => null)) || (await ctx.getGroupMeta())
        if (!meta) return ctx.reply('❌ Could not read group info.')
        const mine = botUserParts(sock)
        const targets = (meta.participants || [])
          .filter((p) => isAdminEntry(p) && !mine.has(userPart(p.id)))
          .map((p) => p.id)
        if (!targets.length) return ctx.reply('✅ No other admins to demote.')
        const ok = await sock
          .groupParticipantsUpdate(ctx.jid, targets, 'demote')
          .then(() => true)
          .catch(() => false)
        if (!ok) return ctx.reply('❌ Could not demote the admins.')
        await ctx.reply(`✅ Demoted ${targets.length} admins`)
      },
    },
    {
      pattern: 'dlt',
      fromMe: false,
      desc: 'delete any message for everyone (owner/admin, reply to it)',
      usage: '.dlt — reply to the message to delete',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needAdmin(ctx))) return
        const q = ctx.quoted()
        if (!q) return ctx.reply('❌ *Use:* .dlt — reply to the message to delete.')
        const res = await sock.sendMessage(ctx.jid, { delete: q.key }).catch(() => null)
        if (!res) {
          return ctx.reply(
            "❌ Could not delete that message. For other people's messages I need to be admin."
          )
        }
      },
    },
    {
      pattern: 'pdm',
      fromMe: false,
      desc: 'pdm on/off — alert all admins when someone is promoted/demoted',
      usage: '.pdm on / .pdm off',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx))) return
        const gs = ctx.groupSettings()
        if (args === 'on') gs.pdm = true
        else if (args === 'off') gs.pdm = false
        else {
          return ctx.reply(
            `🔔 Promote/Demote alerts are currently *${gs.pdm ? 'ON' : 'OFF'}*.\n◦ *Use:* .pdm on / .pdm off`
          )
        }
        ctx.saveSettings()
        await ctx.reply(`🔔 Promote/Demote alerts are now *${gs.pdm ? 'ON' : 'OFF'}*`)
      },
    },
    {
      pattern: 'gcs',
      fromMe: false,
      desc: 'post a group status in THIS group — shows as the group\u2019s status',
      usage: '.gcs — reply to an image, video, audio or text, or type .gcs <text>',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        // No admin gates (owner's order, 2026-11-25; ChatGPT in the
        // designated chat agreed): a group status may post without
        // the account being admin — the server is the judge, and a
        // rejection comes back as the honest error reply below.
        const resolved = await resolveStatusContent(sock, msg, ctx)
        if (!resolved) {
          return ctx.reply('❌ *Use:* .gcs — reply to an image, video, audio or text, or type .gcs <text>')
        }
        if (resolved.error) return ctx.reply(resolved.error)
        try {
          await postGroupStatus(sock, ctx.jid, resolved)
        } catch (e) {
          console.log('[status]', JSON.stringify({ feature: 'gcs', fired: false, reason: shortErr(e), group: ctx.jid }))
          return ctx.reply(`❌ Could not post the group status. (${shortErr(e)})`)
        }
        console.log('[status]', JSON.stringify({ feature: 'gcs', fired: true, group: ctx.jid }))
        await ctx.reply('✅ *Group status posted* — this group\u2019s members can see it in the group.')
      },
    },
    {
      pattern: 'tsend',
      fromMe: true,
      desc: 'send a message to ALL groups, tagging every member (owner)',
      usage: '.tsend <message>',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        const text = (typeof args === 'string' && args.trim()) || (ctx.quotedText || '').trim()
        if (!text) return ctx.reply('❌ *Use:* .tsend <message> — or reply to a message with .tsend')
        if (ctx.session._tsendRunning) return ctx.reply('⏳ A .tsend is already running — let it finish first.')
        ctx.session._tsendRunning = true
        try {
          const groups = await sock.groupFetchAllParticipating().catch(() => null)
          if (!groups) return ctx.reply('❌ Could not fetch the group list, please try again.')
          // Real chats only: community announce containers are skipped
          // (ChatGPT recheck 2026-11-26).
          const list = Object.values(groups).filter((g) => g && g.id && !g.isCommunityAnnounce)
          if (!list.length) return ctx.reply('ℹ️ The bot is not in any group.')
          // Link preview (owner order 2026-11-30): NOT the native
          // invite card — the broadcast message itself must carry the
          // WhatsApp link preview (thumbnail + title + description),
          // the way a phone shows it when a link is pasted and held,
          // like the channel link posts. Built ONCE via the bot's own
          // lib/linkpreview helper; no preview = plain text fallback.
          let preview = null
          try {
            const url = findFirstUrl(text)
            if (url) preview = await fetchLinkPreview(url, sock.waUploadToServer)
          } catch (e) {
            console.log('[tsend] preview build failed:', shortErr(e))
          }
          await ctx.reply(`📣 *Broadcast started* — sending to ${list.length} groups...`)
          let sent = 0
          let failed = 0
          let skipped = 0
          let stopped = false
          for (const g of list.slice(0, 300)) {
            // Mentions keep each participant's own identity form (@lid
            // stays @lid, number JID stays) — ChatGPT recheck 2026-11-26.
            const mentions = [...new Set((Array.isArray(g.participants) ? g.participants : []).map((p) => p && p.id).filter((j) => typeof j === 'string' && (j.endsWith('@s.whatsapp.net') || j.endsWith('@lid'))))]
            if (!mentions.length) { skipped++; continue }
            try {
              await sock.sendMessage(g.id, { text, mentions, ...(preview ? { linkPreview: preview } : {}) })
              sent++
            } catch (e) {
              failed++
              console.log('[tsend]', JSON.stringify({ group: g.id, reason: shortErr(e) }))
              // Stop the whole run on any rate/restriction signal —
              // never push through a limit (ChatGPT recheck).
              if (/rate|overlimit|restrict|429/i.test(String((e && e.message) || ''))) { stopped = true; break }
            }
            await sleep(1500 + Math.floor(Math.random() * 1500))
          }
          // Honest report (NO FAKE rule): "sent" = the server accepted
          // the send, nothing more.
          let report = `📣 *Broadcast Report*\n\n✅ Sent: ${sent} groups\n❌ Failed: ${failed}\n⏭️ Skipped (empty member list): ${skipped}`
          if (findFirstUrl(text)) report += preview ? '\n🔗 Link preview: attached' : '\n🔗 Link preview: could not be built — sent as plain text'
          if (stopped) report += '\n🛑 Stopped early on a rate limit signal.'
          await ctx.reply(report)
        } finally {
          ctx.session._tsendRunning = false
        }
      },
    },
    {
      pattern: 'linktest',
      fromMe: true,
      desc: 'TEMP test: native invite card for a group/channel link (owner)',
      usage: '.linktest <group or channel link>',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        const url = ((typeof args === 'string' ? args : '').match(/https?:\/\/\S+/) || [])[0] || ''
        if (!url) return ctx.reply('❌ *Use:* .linktest <WhatsApp group or channel link>')
        try {
          if (url.includes('chat.whatsapp.com/')) {
            const code = url.split('chat.whatsapp.com/')[1].split(/[^A-Za-z0-9]/)[0]
            const card = await buildGroupCard(sock, code)
            if (!card) return ctx.reply('❌ Could not fetch the group info.')
            await relayCard(sock, ctx.jid, card)
            return ctx.reply('✅ Group invite card sent — check if the card appeared.')
          }
          if (url.includes('whatsapp.com/channel/')) {
            const code = url.split('whatsapp.com/channel/')[1].split(/[^A-Za-z0-9]/)[0]
            const card = await buildChannelCard(sock, code, 'AHMED XMD')
            if (!card) return ctx.reply('❌ Could not fetch the channel info.')
            await relayCard(sock, ctx.jid, card)
            return ctx.reply('✅ Channel invite card sent — check if the card appeared.')
          }
          return ctx.reply('❌ That link does not look like a group or channel link.')
        } catch (e) {
          console.log('[linktest]', shortErr(e))
          return ctx.reply('❌ Could not build the card: ' + shortErr(e))
        }
      },
    },
    {
      pattern: 'followch',
      fromMe: false,
      desc: 'follow the AHMED X channel',
      usage: '.followch',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        // The welcome's Follow Channel button lands here.
        let ok = true
        try {
          await sock.newsletterFollow('120363401537659292@newsletter')
        } catch (e) {
          ok = false
        }
        return ctx.reply(ok
          ? '✅ *AHMED X* channel followed.\n\n🔗 https://whatsapp.com/channel/0029Vb5fvfG5vKA37OLVvI2V'
          : '🔗 AHMED X channel: https://whatsapp.com/channel/0029Vb5fvfG5vKA37OLVvI2V')
      },
    },
    {
      pattern: 'gst',
      fromMe: true,
      desc: 'post a group status in ALL joined groups (owner)',
      usage: '.gst — reply to an image, video, audio or text, or type .gst <text>',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        const resolved = await resolveStatusContent(sock, msg, ctx)
        if (!resolved) {
          return ctx.reply('❌ *Use:* .gst — reply to an image, video, audio or text, or type .gst <text>')
        }
        if (resolved.error) return ctx.reply(resolved.error)
        const groups = await sock.groupFetchAllParticipating().catch(() => null)
        if (!groups) return ctx.reply('❌ Could not fetch the group list.')
        const list = Object.values(groups).filter((g) => g?.id)
        if (!list.length) return ctx.reply('✅ This bot is not in any group.')
        // No admin preflight (owner's order, 2026-11-25): try
        // EVERY joined group and let the server decide — in his
        // Levanter experience a group status posts without the
        // account being a group admin. Rejections land in the
        // failed list below with their log reason, never hidden.
        let sent = 0
        const failed = []
        for (const g of list) {
          try {
            await postGroupStatus(sock, g.id, resolved)
            sent++
          } catch (e) {
            failed.push(g.subject || g.id)
            console.log('[status]', JSON.stringify({ feature: 'gst', fired: false, reason: shortErr(e), group: g.id }))
          }
          await sleep(600)
        }
        // Honest wording (owner's NO FAKE rule): a resolved relay
        // proves the server ACCEPTED the send, not that a status
        // actually appeared in the group — the 2026-11-25 live run
        // showed some groups degrade it to a plain/empty message
        // or drop it. Never report 'posted' for a mass send.
        let report = `📤 Group status sent to ${sent}/${list.length} groups — the server accepted it, but it is not yet certain that the status appeared in every group`
        if (failed.length) {
          report += `\n❌ *Failed (${failed.length}):* ${failed.slice(0, 10).join(', ')}${failed.length > 10 ? ' …' : ''}`
        }
        console.log('[status]', JSON.stringify({ feature: 'gst', fired: sent > 0, sent, total: list.length, failed: failed.length }))
        await ctx.reply(report)
      },
    },
  ],
}
