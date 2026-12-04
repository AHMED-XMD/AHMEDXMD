// ============================================================
// AHMED XMD — plugins-xmd/chatopsx.js
// ============================================================
'use strict'

/*
 * Chat operations (live release 2026-12-04 on the owner's order —
 * .pinchat / .unpinchat only; the rest of the test build's chatops
 * set stays test-only). Local WhatsApp operations via the app-state
 * heal path in lib/no-error.js — no external API. Owner-only
 * (fromMe: true in our adapter).
 */

const { healChatModify, cleanLine } = require('../lib/no-error')

const FOOTER = `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`

const SC = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' }
function tt(title) {
  return String(title).normalize('NFKC').split('').map((c) => (/[a-z]/i.test(c) ? SC[c.toUpperCase()] : c)).join('')
}
function box(title, lines) {
  return `*${tt(title)}*\n${lines.join('\n')}\n${FOOTER}`
}
function fail(ctx, title, err) {
  // NO-ERROR RULE (owner 2026-11-29): real error to the log only,
  // the user gets one clean line — never a technical message.
  console.error(`[CMD-FAIL] ${title}:`, String(err?.message || err))
  return ctx.reply(box(title, [cleanLine(err)]))
}

const commands = [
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
]

module.exports = { commands }
