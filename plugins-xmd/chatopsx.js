// ============================================================
// AHMED XMD (TEST BUILD) — plugins-xmd/chatopsx.js
// ============================================================
'use strict'

/*
 * Chat operations ported from Toxic-MD (test build, 2026-11-29),
 * restyled to the AHMED XMD house style. All of these are local
 * WhatsApp operations — no external API. Owner-only commands keep
 * Toxic's owner gate (fromMe: true in our adapter).
 *
 * Notes:
 *  - .pinm keeps Toxic's two-step flow without buttons (legacy
 *    buttons do not render on this bot): reply to a message with
 *    .pinm, then send .pinm 7d — or do it in one go:
 *    .pinm 7d as a reply.
 *  - .chstatus posts to the AHMED X main channel by default
 *    (120363401537659292@newsletter) — Toxic's own default channel
 *    JID was NOT carried over. The bot must be an admin of the
 *    channel or WhatsApp will drop the status.
 *  - .run is owner/sudo-only, exactly like Toxic's: it evaluates
 *    JavaScript inside the bot process. See BUILD-REPORT.md for
 *    the risk note before this ships anywhere shared.
 */

const { downloadMediaMessage, getContentType, generateWAMessageContent, generateMessageIDV2, proto } = require('@whiskeysockets/baileys')
const sharp = require('sharp')
const { healChatModify, cleanLine } = require('../lib/no-error')
const { runChatClear } = require('../lib/chat-clear')
const util = require('util')

const BANNER = `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛`
const FOOTER = `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
const AHMED_X_CHANNEL = '120363401537659292@newsletter'

const SC = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' }
function tt(title) {
  // Panel title style (Ahmed's pick 2026-11-29): small-caps font.
  return String(title).normalize('NFKC').split('').map((c) => (/[a-z]/i.test(c) ? SC[c.toUpperCase()] : c)).join('')
}
function box(title, lines) {
  // 2026-12-05 branding sweep: full house frame (banner + section
  // box + footer), matching the menu cards. Lines get the │ ◦
  // marker unless they already carry it.
  const body = lines.map((l) => {
    const s = String(l)
    if (!s) return '│'
    return s.startsWith('◦') ? `│ ${s}` : `│ ◦ ${s}`
  }).join('\n')
  return `${BANNER}\n┌──── *${tt(title)}* ────┐\n${body}\n└──────────────┘\n${FOOTER}`
}
function fail(ctx, title, err) {
  // NO-ERROR RULE (owner 2026-11-29): real error to the log only,
  // the user gets one clean line — never a technical message.
  console.error(`[CMD-FAIL] ${title}:`, String(err?.message || err))
  return ctx.reply(box(title, [cleanLine(err)]))
}
const digits = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// contextInfo of an unwrapped message content (same field chain the
// adapter and lib/xmd-features.js use).
function contextInfoOf(c) {
  return (
    c?.extendedTextMessage?.contextInfo ||
    c?.imageMessage?.contextInfo ||
    c?.videoMessage?.contextInfo ||
    c?.audioMessage?.contextInfo ||
    c?.stickerMessage?.contextInfo ||
    c?.documentMessage?.contextInfo ||
    null
  )
}
// A reply to someone's status quotes the status itself: the command
// message's contextInfo carries remoteJid 'status@broadcast',
// participant = the status owner, stanzaId = the status message id
// and quotedMessage = the status content (the same signal the
// .astatus engine in lib/xmd-features.js keys on). Returns null for
// ordinary quotes.
function statusQuoteOf(content) {
  const ci = contextInfoOf(content)
  if (!ci?.quotedMessage || ci.remoteJid !== 'status@broadcast') return null
  return {
    participant: ci.participant || '',
    participantAlt: ci.participantAlt || '',
    stanzaId: ci.stanzaId || '',
    quotedMessage: ci.quotedMessage,
  }
}
// Display label for a status owner: the phone number when it can be
// known (participantAlt is the PN form; a bare LID is resolved
// through the lid store), otherwise a neutral fallback.
async function statusOwnerLabel(sock, sq) {
  let jid = sq.participantAlt || sq.participant || ''
  if (jid.endsWith('@lid')) {
    try {
      jid = (await sock.signalRepository?.lidMapping?.getPNForLID(jid)) || ''
    } catch {
      jid = ''
    }
  }
  const d = digits(jid)
  return d ? `+${d}` : 'a contact'
}

function parseDuration(text) {
  const m = String(text || '').trim().match(/^(\d+)\s*(s|m|h|d)?$/i)
  if (!m) return null
  const n = parseInt(m[1], 10)
  const mult = { s: 1, m: 60, h: 3600, d: 86400 }[(m[2] || 's').toLowerCase()]
  return n * mult
}

// pending .pinm targets: `${chatJid}|${senderDigits}` → { key, at }
const pinPending = new Map()

// Media payload builder shared by .save and .forward. The media is
// DOWNLOADED and re-sent as a fresh normal message — never a raw
// proto relay, whose copy renders on our own devices but often not
// for other participants (the .vv lesson, 2026-12-11). No branding:
// media keeps only its own original caption.
function mediaSend(type, c, buf) {
  return type === 'imageMessage'
    ? { image: buf, ...(c.imageMessage?.caption ? { caption: c.imageMessage.caption } : {}) }
    : type === 'videoMessage'
      ? {
          video: buf,
          ...(c.videoMessage?.caption ? { caption: c.videoMessage.caption } : {}),
          ...(c.videoMessage?.gifPlayback ? { gifPlayback: true } : {}),
        }
      : type === 'stickerMessage'
        ? { sticker: buf }
        : type === 'audioMessage'
          ? {
              audio: buf,
              mimetype: c.audioMessage?.mimetype || 'audio/mp4',
              ...(c.audioMessage?.ptt ? { ptt: true } : {}),
            }
          : {
              document: buf,
              mimetype: c.documentMessage?.mimetype || 'application/octet-stream',
              fileName: c.documentMessage?.fileName || 'saved-file',
            }
}
const MEDIA_TYPES = ['imageMessage', 'videoMessage', 'stickerMessage', 'audioMessage', 'documentMessage']

const commands = [
  {
    pattern: 'pinm',
    fromMe: false,
    desc: 'pin a message for a duration (24h default)',
    usage: '.pinm — reply to a message, then .pinm 7d • or reply with .pinm 7d directly',
    type: 'tools',
    handler: async (sock, msg, args, ctx) => {
      const a = (args || '').trim()
      const secs = parseDuration(a)
      const q = ctx.quoted()
      const pKey = `${ctx.jid}|${digits(ctx.sender)}`
      try {
        if (q && q.key) {
          if (secs) {
            await sock.sendMessage(ctx.jid, { pin: q.key, type: 1, time: secs })
            return ctx.reply(`📌 Message pinned for ${a}.`)
          }
          pinPending.set(pKey, { key: q.key, at: Date.now() })
          return ctx.reply('📌 Got it — now send *.pinm 7d* (or 30s / 5m / 1h / 24h) within 60 seconds to set how long it stays pinned. No duration = 24h: send *.pinm 24h*.')
        }
        if (secs) {
          const pend = pinPending.get(pKey)
          if (pend && Date.now() - pend.at < 60000) {
            pinPending.delete(pKey)
            await sock.sendMessage(ctx.jid, { pin: pend.key, type: 1, time: secs })
            return ctx.reply(`📌 Message pinned for ${a}.`)
          }
          return ctx.reply('❌ Nothing to pin — reply to a message with .pinm first.')
        }
        return ctx.reply('❌ *Use:* reply to a message with .pinm 7d — durations: 30s, 5m, 1h, 7d (bare number = seconds).')
      } catch (e) {
        return fail(ctx, '𝐏𝐈𝐍 𝐌𝐄𝐒𝐒𝐀𝐆𝐄', e)
      }
    },
  },
  {
    pattern: 'pinchat',
    fromMe: true,
    desc: 'pin this chat in your chat list',
    usage: '.pinchat',
    type: 'owner',
    handler: async (sock, msg, args, ctx) => {
      try {
        await healChatModify(sock, { pin: true }, ctx.jid)
        return ctx.reply('📌 Chat pinned.')
      } catch (e) {
        return fail(ctx, '𝐏𝐈𝐍 𝐂𝐇𝐀𝐓', e)
      }
    },
  },
  {
    pattern: 'unpinchat',
    fromMe: true,
    desc: 'unpin this chat in your chat list',
    usage: '.unpinchat',
    type: 'owner',
    handler: async (sock, msg, args, ctx) => {
      try {
        await healChatModify(sock, { pin: false }, ctx.jid)
        return ctx.reply('📌 Chat unpinned.')
      } catch (e) {
        return fail(ctx, '𝐏𝐈𝐍 𝐂𝐇𝐀𝐓', e)
      }
    },
  },
  {
    pattern: 'archive',
    fromMe: true,
    desc: 'archive this chat',
    usage: '.archive',
    type: 'owner',
    handler: async (sock, msg, args, ctx) => {
      try {
        await healChatModify(sock, { archive: true, lastMessages: [msg] }, ctx.jid)
        return ctx.reply('🗄️ Chat archived.')
      } catch (e) {
        return fail(ctx, '𝐀𝐑𝐂𝐇𝐈𝐕𝐄', e)
      }
    },
  },
  {
    pattern: 'unarchive',
    fromMe: true,
    desc: 'unarchive this chat',
    usage: '.unarchive',
    type: 'owner',
    handler: async (sock, msg, args, ctx) => {
      try {
        await healChatModify(sock, { archive: false, lastMessages: [msg] }, ctx.jid)
        return ctx.reply('🗄️ Chat unarchived.')
      } catch (e) {
        return fail(ctx, '𝐀𝐑𝐂𝐇𝐈𝐕𝐄', e)
      }
    },
  },
  {
    pattern: 'clearchat',
    fromMe: true,
    desc: 'clear all messages in this chat',
    usage: '.clearchat',
    type: 'owner',
    handler: (sock, msg, args, ctx) => runChatClear(sock, msg, args, ctx, { currentOnly: true }),
  },
  {
    pattern: 'blocklist',
    fromMe: true,
    desc: 'list every number you have blocked',
    usage: '.blocklist',
    type: 'owner',
    handler: async (sock, msg, args, ctx) => {
      try {
        const list = await sock.fetchBlocklist()
        if (!list || !list.length) return ctx.reply(box('𝐁𝐋𝐎𝐂𝐊 𝐋𝐈𝐒𝐓', ['✅ *Blocked:* 0 numbers — nobody is blocked.']))
        // WhatsApp now returns many blocked entries as LIDs, not phone
        // numbers — resolve each LID back to its real number for display.
        const resolvePn = async (jid) => {
          if (!String(jid).endsWith('@lid')) return jid
          try {
            const pn = await sock.signalRepository?.lidMapping?.getPNForLID(jid)
            return pn || jid
          } catch { return jid }
        }
        const shown = []
        for (const j of list.slice(0, 100)) shown.push(await resolvePn(j))
        const lines = [`🚫 *Blocked:* ${list.length} number${list.length === 1 ? '' : 's'}`, '']
        shown.forEach((j, i) => lines.push(`${i + 1}. +${digits(j)}`))
        if (list.length > 100) lines.push(`…and ${list.length - 100} more`)
        return ctx.reply(box('𝐁𝐋𝐎𝐂𝐊 𝐋𝐈𝐒𝐓', lines))
      } catch (e) {
        return fail(ctx, '𝐁𝐋𝐎𝐂𝐊 𝐋𝐈𝐒𝐓', e)
      }
    },
  },
  {
    pattern: 'blockall',
    fromMe: true,
    desc: 'block every member of this group except the admins',
    usage: '.blockall — inside a group',
    type: 'owner',
    handler: async (sock, msg, args, ctx) => {
      if (!ctx.isGroup) return ctx.reply('❌ *Use:* .blockall inside a group — it blocks every member of that group except the admins.')
      try {
        const meta = await sock.groupMetadata(ctx.jid)
        const parts = meta.participants || []
        const meD = digits(sock.user && sock.user.id)
        const resolvePn = async (p) => {
          if (p.phoneNumber) return `${digits(p.phoneNumber)}@s.whatsapp.net`
          const id = String(p.id || '')
          if (!id.endsWith('@lid')) return id
          try { return (await sock.signalRepository?.lidMapping?.getPNForLID(id)) || id } catch { return id }
        }
        let blocked = 0, failed = 0, admins = 0
        for (const p of parts) {
          if (p.admin === 'admin' || p.admin === 'superadmin') { admins++; continue }
          const jid = await resolvePn(p)
          if (!jid || digits(jid) === meD) continue
          try {
            await sock.updateBlockStatus(jid, 'block')
            blocked++
          } catch { failed++ }
          await sleep(300)
        }
        return ctx.reply(box('𝐁𝐋𝐎𝐂𝐊 𝐀𝐋𝐋', [
          `👥 *Members:* ${parts.length}`,
          `🛡️ *Admins skipped:* ${admins}`,
          `🚫 *Blocked:* ${blocked}`,
          ...(failed ? [`⚠️ *Failed:* ${failed}`] : []),
        ]))
      } catch (e) {
        return fail(ctx, '𝐁𝐋𝐎𝐂𝐊 𝐀𝐋𝐋', e)
      }
    },
  },
  {
    pattern: 'broadcast',
    fromMe: true,
    desc: 'send a text announcement to every group the bot is in',
    usage: '.broadcast <message>',
    type: 'owner',
    handler: async (sock, msg, args, ctx) => {
      const text = (args || '').trim()
      if (!text) return ctx.reply('❌ *Use:* .broadcast <message>')
      try {
        const groups = await sock.groupFetchAllParticipating()
        const jids = Object.keys(groups || {})
        if (!jids.length) return ctx.reply('❌ This bot is not in any group yet.')
        await ctx.reply(`📣 Broadcasting to ${jids.length} groups…`)
        const body = `${BANNER}\n\n📣 *𝐁𝐑𝐎𝐀𝐃𝐂𝐀𝐒𝐓*\n\n${text}\n\n${FOOTER}`
        let sent = 0
        let failed = 0
        for (const jid of jids) {
          try {
            await sock.sendMessage(jid, { text: body })
            sent++
          } catch {
            failed++
          }
          await sleep(300)
        }
        return ctx.reply(box('𝐁𝐑𝐎𝐀𝐃𝐂𝐀𝐒𝐓', [`✅ *Sent:* ${sent} groups`, `❌ *Failed:* ${failed} groups`]))
      } catch (e) {
        return fail(ctx, '𝐁𝐑𝐎𝐀𝐃𝐂𝐀𝐒𝐓', e)
      }
    },
  },
  // NOTE: .clear is NOT here — plugins-xmd/owner.js already ships a
  // verified .clear (same chatModify shape). The test build extends
  // THAT command in place with Toxic's targeting (number / JID /
  // group invite link / keepstarred) instead of shadowing it.
  {
    pattern: 'fullpp',
    fromMe: true,
    desc: 'set your profile picture FULL (uncropped) — reply to an image, or run bare to use the current DP',
    usage: '.fullpp — reply to an image',
    type: 'owner',
    handler: async (sock, msg, args, ctx) => {
      try {
        let buf = null
        const q = ctx.quoted()
        if (q && q.message && getContentType(ctx.unwrap(q)) === 'imageMessage') {
          buf = await downloadMediaMessage(q, 'buffer', {}).catch(() => null)
        }
        if (!buf) {
          const me = `${digits(sock.user?.id)}@s.whatsapp.net`
          const url = await sock.profilePictureUrl(me, 'image').catch(() => null)
          if (url) {
            const res = await fetch(url, { signal: AbortSignal.timeout(30000) })
            if (res.ok) buf = Buffer.from(await res.arrayBuffer())
          }
        }
        if (!buf) return ctx.reply('❌ *Use:* .fullpp — reply to an image (no current DP found to reuse).')
        // Toxic's original scales the image to FIT inside 720x720 keeping
        // its shape (Jimp scaleToFit) — fit:'cover' here cropped it instead.
        const square = await sharp(buf).resize(720, 720, { fit: 'inside' }).jpeg({ quality: 92 }).toBuffer()
        const me = `${digits(sock.user?.id)}@s.whatsapp.net`
        try {
          // raw iq — the uncropped-picture trick (Toxic's route)
          await sock.query({
            tag: 'iq',
            attrs: { to: 's.whatsapp.net', type: 'set', xmlns: 'w:profile:picture' },
            content: [{ tag: 'picture', attrs: { type: 'image' }, content: square }],
          })
        } catch {
          await sock.updateProfilePicture(me, square)
        }
        return ctx.reply('🖼️ Profile picture updated (full, uncropped).')
      } catch (e) {
        return fail(ctx, '𝐅𝐔𝐋𝐋 𝐏𝐏', e)
      }
    },
  },
  {
    pattern: 'save',
    fromMe: false,
    desc: 'save a quoted message/media — or a replied status — to your own DM',
    usage: '.save — reply to any message, media or status',
    type: 'tools',
    handler: async (sock, msg, args, ctx) => {
      const q = ctx.quoted()
      if (!q || !q.message) return ctx.reply('❌ *Use:* .save — reply to a message, media or a status')
      const me = `${digits(ctx.sender)}@s.whatsapp.net`
      const content = ctx.unwrap(q)
      const t = getContentType(content)
      const MEDIA = MEDIA_TYPES
      const buildSend = mediaSend
      try {
        // ── Status case (owner order 2026-12-05): replying to
        // someone's status with .save brings THAT status into the
        // inbox too, with a short note naming its owner. The quote
        // is detected on the raw command message (statusQuoteOf) —
        // ctx.quoted() alone cannot see it, because the adapter keys
        // every quote to the current chat.
        const sq = statusQuoteOf(ctx.unwrap(msg))
        if (sq) {
          const sContent = ctx.unwrap({ message: sq.quotedMessage })
          const st = getContentType(sContent)
          const typeLabel = { imageMessage: 'Photo', videoMessage: 'Video', stickerMessage: 'Sticker', audioMessage: 'Audio', documentMessage: 'Document' }[st] || 'Text'
          const note = async () =>
            sock.sendMessage(me, {
              text: box('𝐒𝐀𝐕𝐄𝐃 𝐒𝐓𝐀𝐓𝐔𝐒', [`*Status of:* ${await statusOwnerLabel(sock, sq)}`, `*Type:* ${typeLabel}`]),
            })
          if (MEDIA.includes(st)) {
            // Download with the status's own key (status@broadcast +
            // owner as participant) so a media re-fetch targets the
            // right place — the generic path keys the quote to this
            // DM, which can never re-fetch a status.
            const sMsg = { key: { remoteJid: 'status@broadcast', id: sq.stanzaId, participant: sq.participant || sq.participantAlt }, message: sq.quotedMessage }
            const buf = await downloadMediaMessage(sMsg, 'buffer', {}).catch(() => null)
            if (!buf) return ctx.reply('❌ That status is no longer available.')
            await sock.sendMessage(me, buildSend(st, sContent, buf))
            await note()
            return ctx.reply('💾')
          }
          const sText = (sContent.conversation || sContent.extendedTextMessage?.text || '').trim()
          if (sText) {
            await sock.sendMessage(me, { text: sText })
            await note()
            return ctx.reply('💾')
          }
          return ctx.reply('❌ That status type cannot be saved.')
        }
        if (MEDIA.includes(t)) {
          const buf = await downloadMediaMessage(q, 'buffer', {}).catch(() => null)
          if (!buf) return ctx.reply('❌ Could not download that media.')
          await sock.sendMessage(me, buildSend(t, content, buf))
          return ctx.reply('💾')
        }
        const text = (ctx.quotedText || '').trim()
        if (text) {
          await sock.sendMessage(me, { text })
          return ctx.reply('💾')
        }
        return ctx.reply('❌ That message type cannot be saved.')
      } catch (e) {
        return fail(ctx, '𝐒𝐀𝐕𝐄', e)
      }
    },
  },
  {
    pattern: 'forward',
    aliases: ['fwd'],
    fromMe: true,
    desc: 'forward a replied message to a number, group or channel (owner)',
    usage: '.forward <number> — reply to a message • .forward 923001234567, 120363000000000000@g.us',
    type: 'tools',
    handler: async (sock, msg, args, ctx) => {
      // Levanter-style .forward (owner order 2026-12-11, TEST ONLY),
      // easier targets: plain numbers become DM JIDs, full group /
      // newsletter / lid JIDs pass through (lib/forward.js, capped
      // at 10 chats). Media is downloaded once and re-sent fresh to
      // every target — a raw relay copy often never renders for the
      // other participants (the .vv lesson). ~1.2s gap between
      // targets, like Levanter, so it never looks like a blast.
      const q = ctx.quoted()
      if (!q || !q.message) {
        return ctx.reply('❌ *Use:* .forward <number> — reply to the message you want to forward')
      }
      const { parseForwardTargets } = require('../lib/forward')
      const { jids, invalid, capped } = parseForwardTargets(args)
      if (!jids.length) {
        return ctx.reply(
          '❌ *Use:* .forward <number> — reply to a message\n' +
            '◦ Example: .forward 923001234567\n' +
            '◦ Group: .forward 120363000000000000@g.us'
        )
      }
      try {
        const content = ctx.unwrap(q)
        const t = getContentType(content)
        let payload
        if (MEDIA_TYPES.includes(t)) {
          const buf = await downloadMediaMessage(q, 'buffer', {}).catch(() => null)
          if (!buf) return ctx.reply('❌ Could not download that media.')
          payload = mediaSend(t, content, buf)
        } else {
          const text = (ctx.quotedText || '').trim()
          if (!text) return ctx.reply('❌ That message type cannot be forwarded.')
          payload = { text }
        }
        let sent = 0
        const failed = []
        for (let i = 0; i < jids.length; i++) {
          if (i > 0) await sleep(1234)
          try {
            await sock.sendMessage(jids[i], payload)
            sent++
          } catch (e) {
            console.log('[forward] send failed', jids[i], String((e && e.message) || e).slice(0, 160))
            failed.push(jids[i])
          }
        }
        if (!sent) {
          return ctx.reply(
            '❌ Could not forward to that chat. For a channel, the bot must be a channel admin.'
          )
        }
        const lines = [`✅ *Forwarded* to ${sent} chat${sent === 1 ? '' : 's'}.`]
        if (failed.length) lines.push(`⚠️ Failed: ${failed.length} (channel needs bot as admin)`)
        if (invalid.length) lines.push(`⚠️ Skipped invalid: ${invalid.join(', ')}`)
        if (capped) lines.push('⚠️ Only the first 10 targets were used.')
        return ctx.reply(lines.join('\n'))
      } catch (e) {
        return fail(ctx, '𝐅𝐎𝐑𝐖𝐀𝐑𝐃', e)
      }
    },
  },
  {
    pattern: 'vcf',
    fromMe: false,
    desc: 'export all group members as a contacts VCF file',
    usage: '.vcf — in a group',
    type: 'group',
    handler: async (sock, msg, args, ctx) => {
      if (!ctx.isGroup) return ctx.reply('❌ Group only command.')
      try {
        const meta = await ctx.getGroupMeta()
        const parts = (meta?.participants || [])
          .map((p, i) => {
            const number = digits(p.phoneNumber || p.id || '')
            if (!number) return null
            return `BEGIN:VCARD\nVERSION:3.0\nFN:[${i}] +${number}\nTEL;type=CELL;type=VOICE;waid=${number}:+${number}\nEND:VCARD`
          })
          .filter(Boolean)
        if (!parts.length) return ctx.reply('❌ No member numbers found in this group.')
        await ctx.send({
          document: Buffer.from(parts.join('\n'), 'utf8'),
          mimetype: 'text/vcard',
          fileName: 'Group contacts.vcf',
          caption: box('𝐕𝐂𝐅', [
            `👥 *Group:* ${String(meta.subject || 'Group').slice(0, 60)}`,
            `📇 *Contacts:* ${parts.length}`,
            '◦ Import this VCF in a separate account to avoid messing up your own contacts.',
          ]),
        })
      } catch (e) {
        return fail(ctx, '𝐕𝐂𝐅', e)
      }
    },
  },
  {
    pattern: 'chstatus',
    fromMe: true,
    desc: 'post a status to a WhatsApp channel (default: AHMED X main channel)',
    usage: '.chstatus <text> • .chstatus <channel JID> <text> • reply to media with .chstatus',
    type: 'owner',
    handler: async (sock, msg, args, ctx) => {
      let target = AHMED_X_CHANNEL
      let text = (args || '').trim()
      const first = text.split(/\s+/)[0] || ''
      if (first.endsWith('@newsletter')) {
        target = first
        text = text.slice(first.length).trim()
      }
      try {
        let content = null
        const q = ctx.quoted()
        if (q && q.message) {
          const qc = ctx.unwrap(q)
          const t = getContentType(qc)
          if (t === 'imageMessage' || t === 'videoMessage' || t === 'audioMessage') {
            const buf = await downloadMediaMessage(q, 'buffer', {}).catch(() => null)
            if (!buf) return ctx.reply('❌ Could not download that media.')
            content =
              t === 'imageMessage'
                ? { image: buf, caption: text || undefined }
                : t === 'videoMessage'
                  ? { video: buf, caption: text || undefined }
                  : { audio: buf, mimetype: qc.audioMessage?.mimetype || 'audio/mp4' }
          }
        }
        if (!content) {
          const body = text || (ctx.quotedText || '').trim()
          if (!body) return ctx.reply('❌ *Use:* .chstatus <text> — or reply to an image/video/audio with .chstatus')
          content = { text: body }
        }
        const waContent = await generateWAMessageContent(content, { upload: sock.waUploadToServer })
        const bytes = proto.Message.encode(waContent).finish()
        await sock.sendNode({
          tag: 'status',
          attrs: { to: target, id: generateMessageIDV2(sock.user?.id), type: 'text' },
          content: [{ tag: 'plaintext', attrs: {}, content: Buffer.from(bytes) }],
        })
        return ctx.reply(
          box('𝐂𝐇𝐀𝐍𝐍𝐄𝐋 𝐒𝐓𝐀𝐓𝐔𝐒', [
            '✅ *Status node sent* to the channel.',
            `📣 *Channel:* ${target}`,
            '◦ If the bot is not a channel admin, WhatsApp drops it silently — check the channel to confirm it posted.',
          ])
        )
      } catch (e) {
        return fail(ctx, '𝐂𝐇𝐀𝐍𝐍𝐄𝐋 𝐒𝐓𝐀𝐓𝐔𝐒', e)
      }
    },
  },
]

module.exports = { commands, _internals: { contextInfoOf, statusQuoteOf, statusOwnerLabel } }
