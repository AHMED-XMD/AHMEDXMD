// ============================================================
// AHMED XMD (TEST BUILD) — plugins-xmd/profile.js
// ============================================================
'use strict'

/*
 * Profile commands (owner order 2026-11-29):
 *   .setabout <text>   — set the account's About line
 *   .setmyname <text>  — set the account's profile name
 * (.setname was NOT used for the profile name: it is already
 * the group-name command in group.js.)
 *
 * Both map onto stock Baileys socket methods (updateProfileStatus
 * / updateProfileName). Owner-only (fromMe) — a profile change is
 * the account owner's call, nobody else's. No external API.
 * WhatsApp limits: About max 139 chars, profile name max 25.
 */

const { healCall, cleanLine } = require('../lib/no-error')
const BANNER = `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛`
const FOOTER = `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
const SC = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' }
function tt(title) {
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

function profileSetter({ pattern, title, label, max, method }) {
  return {
    pattern,
    fromMe: true,
    desc: `set your ${label}`,
    usage: `.${pattern} <text>`,
    type: 'tools',
    handler: async (sock, msg, args, ctx) => {
      const text = (args || '').trim()
      if (!text) {
        return ctx.reply(box(title, [`Use: *.${pattern} <text>*`, `${label} can be up to ${max} characters.`]))
      }
      if (text.length > max) {
        return ctx.reply(box(title, [`❌ Too long — ${label} can be up to ${max} characters, yours is ${text.length}.`]))
      }
      if (typeof sock[method] !== 'function') {
        return ctx.reply(box(title, [`❌ Not supported on this connection.`]))
      }
      try {
        await healCall(sock, () => sock[method](text))
      } catch (err) {
        console.error(`[CMD-FAIL] ${title}:`, String(err?.message || err))
        return ctx.reply(box(title, [cleanLine(err)]))
      }
      return ctx.reply(box(title, [`✅ *${label} updated:*`, text]))
    },
  }
}

module.exports = [
  profileSetter({ pattern: 'setabout', title: 'set about', label: 'About', max: 139, method: 'updateProfileStatus' }),
  profileSetter({ pattern: 'setmyname', title: 'set name', label: 'Name', max: 25, method: 'updateProfileName' }),
]
