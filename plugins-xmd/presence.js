// ============================================================
// AHMED XMD — plugins-xmd/presence.js
// ============================================================
'use strict'
// Presence toggles (owner batch 2026-11-26). All default OFF except
// always-online, which already lives in ownerx.js (.alwaysonline).
// Settings live in the session facade; the adapter's command wrapper
// applies typing/recording, xmd-features applies react/status-view.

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
        return ctx.reply(`${emoji} ${label} is currently *${s[key] ? 'ON' : 'OFF'}*.\n◦ *Use:* .${pattern} on / .${pattern} off`)
      }
      ctx.saveSettings()
      await ctx.reply(`${emoji} ${label} is now *${s[key] ? 'ON' : 'OFF'}*`)
    },
  }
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
      `${BANNER}\n\n┌─── ❖ *𝐀𝐔𝐓𝐎 𝐑𝐄𝐀𝐂𝐓* ❖ ───┐\n` +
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
    if (a === 'on') { s.autoReact = true; ctx.saveSettings(); return ctx.reply(`💖 Auto React is now *ON* — ${scopeLabel(s.autoReactScope || 'all')}, emoji ${s.autoReactEmoji && s.autoReactEmoji !== '❤️' ? s.autoReactEmoji : 'Ahmed\'s list (rotating)'}`) }
    if (a === 'off') { s.autoReact = false; ctx.saveSettings(); return ctx.reply('💖 Auto React is now *OFF*') }
    if (a === 'all' || a === 'group' || a === 'groups' || a === 'chat' || a === 'chats') {
      s.autoReactScope = a.startsWith('group') ? 'group' : a.startsWith('chat') ? 'chat' : 'all'
      s.autoReact = true
      ctx.saveSettings()
      return ctx.reply(`💖 Auto React is now *ON* — ${scopeLabel(s.autoReactScope)}`)
    }
    if (a && !/^[a-z]+$/.test(a) && [...a].length <= 4) {
      s.autoReactEmoji = args.trim()
      ctx.saveSettings()
      return ctx.reply(`💖 Auto React emoji is now ${s.autoReactEmoji}`)
    }
    return ctx.reply(panel())
  },
}

module.exports = {
  commands: [
    autoReactCmd,
    toggle('autotyping', 'autoTyping', 'Auto Typing', '⌨️'),
    toggle('autorecording', 'autoRecording', 'Auto Recording', '🎙️'),
    toggle('autostatus', 'autoStatusView', 'Auto Status View', '👀'),
  ],
}
