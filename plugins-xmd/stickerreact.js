'use strict'

/*
 * AHMED XMD — .stickerreact + .autostickerreact (TEST ONLY).
 *
 * .stickerreact (owner order 2026-12-04, upgraded 2026-12-15):
 *   Reply to the message you want to react to with .stickerreact.
 *   The user does NOT send a sticker first (owner order
 *   2026-12-15). MULTIPLE stickers per react (owner order
 *   2026-12-15 "multiple sticker kry"): the per-number sticker
 *   saved by .autostickerreact first (when set), then the bot's
 *   own bundled stickers (assets/stickers/: heart/fire/bolt,
 *   start rotated by target message id), deduped, capped at 5.
 *   ".stickerreact 3" sends only the first 3 (clamped 1-5); the
 *   bare command sends the full set. A sticker the owner sent
 *   earlier in the chat is used (and saved) only when nothing is
 *   saved yet. WhatsApp's own sticker tray/favourites are not
 *   reachable via Baileys, so "saved" means bot-side
 *   saved/bundled stickers.
 * The bot sends each as a NATIVE sticker reaction
 * (lib/sticker-reaction.js), sequentially with a small delay.
 * One failure never stops the rest; if every relay fails, fall
 * back to the old quoted-sticker send (NO-ERROR rule).
 * .autostickerreact stays SINGLE-sticker (every incoming message
 * must not get a burst).
 *
 * .autostickerreact (owner order 2026-12-15, TEST ONLY):
 *   Reply to any sticker with .autostickerreact on — that sticker
 *   is saved per number and the engine in lib/xmd-features.js
 *   reacts with it to EVERY incoming message while ON.
 *   .autostickerreact off / all / group / chat — same scope words
 *   as .autoreact. Bare command shows the panel.
 */

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { downloadMediaMessage } = require('@whiskeysockets/baileys')
const features = require('../lib/xmd-features')
const {
  parentKeyFor,
  prepareStickerContent,
  sendNativeStickerReaction,
} = require('../lib/sticker-reaction')

const BANNER = `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛`
const FOOTER = `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
const SC_MAP = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' }
const tt = (t) => String(t).normalize('NFKC').split('').map((c) => (/[a-z]/i.test(c) ? SC_MAP[c.toUpperCase()] : c)).join('')
function box(title, lines) {
  const body = lines.map((l) => (l ? `│ ◦ ${l}` : '│')).join('\n')
  return `${BANNER}\n┌──── *${tt(title)}* ────┐\n${body}\n└──────────────┘\n${FOOTER}`
}
const scopeLabel = (v) => (v === 'group' ? 'Groups only' : v === 'chat' ? 'Private chats only' : 'All chats')

const stickerOf = (m) => {
  const inner = (m && m.message) || {}
  return inner.stickerMessage ? inner : null
}

// Find a sticker the owner already sent in this chat (so plain
// ".autostickerreact on" works right after sending a sticker).
function ownerStickerInChat(sock, chatJid) {
  const candidates = [
    sock && sock.user && sock.user.id,
    sock && sock.user && sock.user.lid,
    chatJid, // DM: owner-sent stickers are noted under remoteJid
  ]
  for (const c of candidates) {
    if (!c) continue
    const hit = features.getLastSticker(chatJid, c)
    if (hit) return hit
  }
  return null
}

async function saveStickerFromMsg(s, stickerMsg) {
  let buffer = null
  try {
    buffer = await downloadMediaMessage(stickerMsg, 'buffer', {})
  } catch (e) {
    console.error('[autostickerreact] sticker download failed:', e?.message || e)
  }
  if (!buffer || !buffer.length) return false
  // Bounded: a normal sticker is tens of KB. Refuse anything huge
  // so settings storage can never bloat.
  if (buffer.length > 512 * 1024) return false
  s.autoStickerReactData = buffer.toString('base64')
  s.autoStickerReactAnimated = !!(
    stickerMsg.message &&
    stickerMsg.message.stickerMessage &&
    stickerMsg.message.stickerMessage.isAnimated
  )
  return true
}


// Bot-side saved stickers bundled with the bot (assets/stickers/).
// Loaded once, lazily; three small webp files, bounded by design.
let bundledStickers = null
function loadBundledStickers() {
  if (bundledStickers) return bundledStickers
  const dir = path.join(__dirname, '..', 'assets', 'stickers')
  bundledStickers = []
  for (const name of ['heart.webp', 'fire.webp', 'bolt.webp']) {
    try {
      const buffer = fs.readFileSync(path.join(dir, name))
      if (buffer.length) bundledStickers.push({ buffer, isAnimated: false, source: 'bundled:' + name })
    } catch (e) {
      console.error('[stickerreact] bundled sticker missing:', name, e?.message || e)
    }
  }
  return bundledStickers
}

const MAX_STICKER_REACTIONS = 5

// Pick the stickers to react with — no sticker send needed first.
// Order: per-number saved sticker first, else a sticker already
// sent in this chat (saved for next time when it is the owner's),
// then the bundled bot stickers (start rotated by target id so
// a limited count still varies). Deduped by content hash, capped
// at MAX_STICKER_REACTIONS, sliced to `count` when given.
async function pickStickers(sock, msg, ctx, target, count) {
  const s = (ctx.session && ctx.session.settings) || {}
  const picked = []
  const seen = new Set()
  const add = (item) => {
    if (!item || !item.buffer || !item.buffer.length) return
    const hash = crypto.createHash('sha256').update(item.buffer).digest('hex')
    if (seen.has(hash)) return
    seen.add(hash)
    picked.push(item)
  }
  if (s.autoStickerReactData) {
    add({
      buffer: Buffer.from(s.autoStickerReactData, 'base64'),
      isAnimated: !!s.autoStickerReactAnimated,
      source: 'saved',
    })
  }
  if (!picked.length) {
    const chatJid = msg.key.remoteJid
    const sender = msg.key.participant || msg.key.remoteJid
    const stickerMsg = features.getLastSticker(chatJid, sender)
    if (stickerMsg) {
      let buffer = null
      try {
        buffer = await downloadMediaMessage(stickerMsg, 'buffer', {})
      } catch (e) {
        console.error('[stickerreact] sticker download failed:', e?.message || e)
      }
      if (buffer && buffer.length) {
        const isAnimated = !!(
          stickerMsg.message &&
          stickerMsg.message.stickerMessage &&
          stickerMsg.message.stickerMessage.isAnimated
        )
        // Save the owner's sticker bot-side so later reactions
        // need nothing sent first. Bounded like .autostickerreact.
        if (msg.key.fromMe && buffer.length <= 512 * 1024 && ctx.session) {
          s.autoStickerReactData = buffer.toString('base64')
          s.autoStickerReactAnimated = isAnimated
          if (typeof ctx.saveSettings === 'function') ctx.saveSettings()
        }
        add({ buffer, isAnimated, source: 'chat' })
      }
    }
  }
  const bundled = loadBundledStickers()
  if (bundled.length) {
    const seed = String((target && target.key && target.key.id) || '')
    const start = crypto.createHash('sha256').update(seed).digest()[0] % bundled.length
    for (let i = 0; i < bundled.length; i++) {
      add(bundled[(start + i) % bundled.length])
    }
  }
  const limit = Math.min(
    MAX_STICKER_REACTIONS,
    Math.max(1, Number.isFinite(count) ? Math.floor(count) : MAX_STICKER_REACTIONS)
  )
  return picked.slice(0, limit)
}

// Prepared (uploaded) sticker contents cached per socket, keyed
// by sticker hash, so a multi-sticker react (and repeat reacts)
// do not re-upload the same sticker every time (lightweight
// rule). Bounded: at most 8 entries per socket, oldest evicted.
// WeakMap: dead sockets drop out on their own.
const preparedBySock = new WeakMap()
const MAX_CACHED_STICKERS = 8
async function sendSavedStickerReaction(sock, chatJid, target, picked) {
  const hash = crypto.createHash('sha256').update(picked.buffer).digest('hex')
  let cache = preparedBySock.get(sock)
  if (!cache) {
    cache = new Map()
    preparedBySock.set(sock, cache)
  }
  let content = cache.get(hash)
  if (!content) {
    content = await prepareStickerContent(sock, picked.buffer, picked.isAnimated)
    if (cache.size >= MAX_CACHED_STICKERS) {
      cache.delete(cache.keys().next().value)
    }
    cache.set(hash, content)
  }
  try {
    await sendNativeStickerReaction(sock, chatJid, target, null, picked.isAnimated, content)
  } catch (e) {
    // Cached upload may have expired — refresh once, then give up
    // to the caller's handling (next sticker / quoted fallback).
    cache.delete(hash)
    const fresh = await prepareStickerContent(sock, picked.buffer, picked.isAnimated)
    cache.set(hash, fresh)
    await sendNativeStickerReaction(sock, chatJid, target, null, picked.isAnimated, fresh)
  }
}

const autoStickerReactCmd = {
  pattern: 'autostickerreact',
  aliases: ['autosr'],
  fromMe: true,
  desc: 'auto sticker react on/off — react to every incoming message with your saved sticker; reply to a sticker to set it',
  usage: '.autostickerreact (panel) • reply to a sticker with .autostickerreact on • .autostickerreact off / all / group / chat',
  type: 'owner',
  handler: async (sock, msg, args, ctx) => {
    const s = ctx.session.settings
    const chatJid = msg.key.remoteJid
    const a = (args || '').trim().toLowerCase()
    const panel = () =>
      box('Auto Sticker React', [
        `🩷 *Status:* ${s.autoStickerReact ? 'ON' : 'OFF'}`,
        `🎯 *Applies to:* ${scopeLabel(s.autoStickerReactScope || 'all')}`,
        `🎨 *Sticker:* ${s.autoStickerReactData ? 'Saved ✅' : 'Not set yet'}`,
        '',
        '*Options — just add one word:*',
        '◦ Reply to a sticker: .autostickerreact on',
        '◦ .autostickerreact off — turn off',
        '◦ .autostickerreact all — groups + private chats',
        '◦ .autostickerreact group — groups only',
        '◦ .autostickerreact chat — private chats only',
      ])
    const needSticker = () =>
      ctx.reply(
        box('Auto Sticker React', [
          '🎨 *Sticker not set yet*',
          '',
          'Send a sticker, then reply to it with:',
          '◦ .autostickerreact on',
        ])
      )
    // Replying to a sticker sets (or replaces) the saved sticker.
    const quoted = typeof ctx.quoted === 'function' ? ctx.quoted() : null
    if (quoted && stickerOf(quoted) && a !== 'off') {
      const ok = await saveStickerFromMsg(s, quoted)
      if (!ok) {
        return ctx.reply('That sticker could not be fetched. Send it again, then retry .autostickerreact on')
      }
      if (a === 'all' || a === 'group' || a === 'groups' || a === 'chat' || a === 'chats') {
        s.autoStickerReactScope = a.startsWith('group') ? 'group' : a.startsWith('chat') ? 'chat' : 'all'
      }
      s.autoStickerReact = true
      ctx.saveSettings()
      return ctx.reply(
        box('Auto Sticker React', [
          '🩷 *Status:* ON',
          `🎯 *Applies to:* ${scopeLabel(s.autoStickerReactScope || 'all')}`,
          '🎨 *Sticker:* Saved ✅',
        ])
      )
    }
    if (a === 'off') {
      s.autoStickerReact = false
      ctx.saveSettings()
      return ctx.reply(box('Auto Sticker React', ['🩷 *Status:* OFF']))
    }
    if (a === 'on' || a === 'all' || a === 'group' || a === 'groups' || a === 'chat' || a === 'chats') {
      if (a !== 'on') {
        s.autoStickerReactScope = a.startsWith('group') ? 'group' : a.startsWith('chat') ? 'chat' : 'all'
      }
      if (!s.autoStickerReactData) {
        const mine = ownerStickerInChat(sock, chatJid)
        if (mine) await saveStickerFromMsg(s, mine)
      }
      if (!s.autoStickerReactData) return needSticker()
      s.autoStickerReact = true
      ctx.saveSettings()
      return ctx.reply(
        box('Auto Sticker React', [
          '🩷 *Status:* ON',
          `🎯 *Applies to:* ${scopeLabel(s.autoStickerReactScope || 'all')}`,
          '🎨 *Sticker:* Saved ✅',
        ])
      )
    }
    return ctx.reply(panel())
  },
}

module.exports = {
  commands: [
    {
      pattern: 'stickerreact',
      aliases: ['sr'],
      desc: 'react to a message with multiple stickers (reply to the message; optional count, e.g. .stickerreact 3)',
      usage: 'reply to a message with .stickerreact (optional count 1-5)',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        const chatJid = msg.key.remoteJid
        const target = typeof ctx.quoted === 'function' ? ctx.quoted() : null
        if (!target || !target.key || !target.key.id) {
          return ctx.reply('Reply to the message you want to react to with .stickerreact')
        }
        // Optional count: ".stickerreact 3" -> first 3 stickers.
        // Bare command = full set. Clamped 1-5 in pickStickers.
        const parsed = parseInt(String(args || '').trim(), 10)
        const count = Number.isFinite(parsed) ? parsed : undefined
        const pickedList = await pickStickers(sock, msg, ctx, target, count)
        if (!pickedList.length) {
          return ctx.reply('Sticker reaction could not be sent. Please try again.')
        }
        // Sequential relays with a small gap so WhatsApp accepts
        // every sticker; one failure never stops the rest and the
        // user never sees a raw error (NO-ERROR rule).
        let sent = 0
        const sentSources = []
        for (let i = 0; i < pickedList.length; i++) {
          if (i > 0) await new Promise((r) => setTimeout(r, 400))
          try {
            await sendSavedStickerReaction(sock, chatJid, target, pickedList[i])
            sent++
            sentSources.push(pickedList[i].source)
          } catch (e) {
            console.error(
              '[stickerreact] native reaction failed source=' + pickedList[i].source + ':',
              e?.message || e
            )
          }
        }
        // One log line per manual react so a test is verifiable
        // in the app logs (success was silent before, which made
        // the 2026-12-15 "Nhi chla" report impossible to trace).
        console.log(
          '[stickerreact] native sent chat=' + chatJid +
            ' target=' + target.key.id +
            ' count=' + sent + '/' + pickedList.length +
            ' sources=' + sentSources.join(',')
        )
        if (sent > 0) return
        // Every native relay failed — old quoted-sticker fallback
        // with the first sticker so the command still does
        // something real.
        try {
          await sock.sendMessage(chatJid, { sticker: pickedList[0].buffer }, { quoted: target })
        } catch (e) {
          console.error('[stickerreact] fallback send failed:', e?.message || e)
          return ctx.reply('Sticker reaction could not be sent. Please try again.')
        }
      },
    },
    autoStickerReactCmd,
  ],
  // exported for the offline handler test only
  _parentKeyFor: parentKeyFor,
  _sendNativeStickerReaction: sendNativeStickerReaction,
  _pickStickers: pickStickers,
  _loadBundledStickers: loadBundledStickers,
}
