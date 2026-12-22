// ============================================================
// AHMED XMD — plugins-xmd/presence.js
// ============================================================
'use strict'
// Presence toggles (owner batch 2026-11-26). All default OFF except
// always-online, which already lives in ownerx.js (.alwaysonline).
// Settings live in the session facade; the adapter's command wrapper
// applies typing/recording, xmd-features applies react/status-view.

const SC_MAP = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' }
function tt(t) { return String(t).normalize('NFKC').split('').map((c) => (/[a-z]/i.test(c) ? SC_MAP[c.toUpperCase()] : c)).join('') }
function box(title, lines) {
  const body = lines.map((l) => (l ? `│ ◦ ${l}` : '│')).join('\n')
  return `${BANNER}\n┌──── *${tt(title)}* ────┐\n${body}\n└──────────────┘\n${FOOTER}`
}

function toggle(pattern, key, label, emoji) {
  return {
    pattern,
    fromMe: true,
    desc: `${label} on/off`,
    usage: `.${pattern} on / .${pattern} off`,
    type: 'owner',
    handler: async (sock, msg, args, ctx) => {
      const s = ctx.session.settings
      const a = (args || '').trim().toLowerCase()
      if (a === 'on') s[key] = true
      else if (a === 'off') s[key] = false
      else {
        return ctx.reply(box(label, [
          `${emoji} *Status:* ${s[key] ? 'ON' : 'OFF'}`,
          '',
          `*Use:* ${ctx.prefix}${pattern} on / ${ctx.prefix}${pattern} off`,
        ]))
      }
      ctx.saveSettings()
      await ctx.reply(box(label, [`${emoji} *Status:* ${s[key] ? 'ON' : 'OFF'}`]))
    },
  }
}

const autoStatusCmd = {
  pattern: 'autostatus',
  fromMe: true,
  desc: 'Auto Status View on/off',
  usage: '.autostatus on / .autostatus off',
  type: 'owner',
  handler: async (_sock, _msg, args, ctx) => {
    const session = ctx.session
    if ((await session.load()) !== true) return ctx.reply('Settings temporarily unavailable.')
    const action = String(args || '').trim().toLowerCase()
    if (action === 'on' || action === 'off') {
      if (!(await session.setPrivateAutomation('autoStatusViewOptIn', action === 'on'))) {
        return ctx.reply('Settings could not be saved. Please try again.')
      }
    }
    return ctx.reply(box('Auto Status View', [
      '👀 *Status:* ' + (session.settings.autoStatusViewOptIn === true ? 'ON' : 'OFF'),
      '*Use:* ' + ctx.prefix + 'autostatus on / ' + ctx.prefix + 'autostatus off',
    ]))
  },
}

const BANNER = `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛`
const FOOTER = `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`

// Auto React with the easy one-word panel (owner order 2026-11-26,
// Levanter-style): bare .autoreact shows status + every option.
const autoReactCmd = {
  pattern: 'autoreact',
  fromMe: true,
  desc: 'auto react on/off — react to incoming messages with an emoji; can be limited to groups only or private chats only',
  usage: '.autoreact (panel) • .autoreact on / off • .autoreact all / group / chat • .autoreact <emoji>',
  type: 'owner',
  handler: async (sock, msg, args, ctx) => {
    const s = ctx.session.settings
    const a = (args || '').trim().toLowerCase()
    const scopeLabel = (v) => (v === 'group' ? 'Groups only' : v === 'chat' ? 'Private chats only' : 'All chats')
    const panel = () =>
      `${BANNER}\n\n┌──── *ᴀᴜᴛᴏ ʀᴇᴀᴄᴛ* ────┐\n` +
      `│ 💖 *Status:* ${s.autoReact ? 'ON' : 'OFF'}\n` +
      `│ 🎯 *Applies to:* ${scopeLabel(s.autoReactScope || 'all')}\n` +
      `│ 😀 *Emoji:* ${s.autoReactEmoji && s.autoReactEmoji !== '❤️' ? s.autoReactEmoji : 'Ahmed\'s list — rotating'}\n` +
      `│\n` +
      `│ *Options — just add one word:*\n` +
      `│ ◦ .autoreact on — turn on\n` +
      `│ ◦ .autoreact off — turn off\n` +
      `│ ◦ .autoreact all — groups + private chats\n` +
      `│ ◦ .autoreact group — groups only\n` +
      `│ ◦ .autoreact chat — private chats only\n` +
      `│ ◦ .autoreact 😍 — change the emoji\n` +
      `└──────────────────────┘\n\n${FOOTER}`
    if (a === 'on') { s.autoReact = true; ctx.saveSettings(); return ctx.reply(box('Auto React', [`💖 *Status:* ON`, `🎯 *Applies to:* ${scopeLabel(s.autoReactScope || 'all')}`, `😀 *Emoji:* ${s.autoReactEmoji && s.autoReactEmoji !== '❤️' ? s.autoReactEmoji : 'Ahmed\'s list (rotating)'}`])) }
    if (a === 'off') { s.autoReact = false; ctx.saveSettings(); return ctx.reply(box('Auto React', ['💖 *Status:* OFF'])) }
    if (a === 'all' || a === 'group' || a === 'groups' || a === 'chat' || a === 'chats') {
      s.autoReactScope = a.startsWith('group') ? 'group' : a.startsWith('chat') ? 'chat' : 'all'
      s.autoReact = true
      ctx.saveSettings()
      return ctx.reply(box('Auto React', [`💖 *Status:* ON`, `🎯 *Applies to:* ${scopeLabel(s.autoReactScope)}`]))
    }
    if (a && !/^[a-z]+$/.test(a) && [...a].length <= 4) {
      s.autoReactEmoji = args.trim()
      ctx.saveSettings()
      return ctx.reply(box('Auto React', [`💖 *Emoji:* ${s.autoReactEmoji}`]))
    }
    return ctx.reply(panel())
  },
}

module.exports = {
  commands: [
    autoReactCmd,
    toggle('autotyping', 'autoTyping', 'Auto Typing', '⌨️'),
    toggle('autotype', 'autoTyping', 'Auto Typing', '⌨️'),
    toggle('autorecording', 'autoRecording', 'Auto Recording', '🎙️'),
    autoStatusCmd,
  ],
}
