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

module.exports = {
  commands: [
    toggle('autotyping', 'autoTyping', 'Auto Typing', '⌨️'),
    toggle('autorecording', 'autoRecording', 'Auto Recording', '🎙️'),
    toggle('autoreact', 'autoReact', 'Auto React', '💖'),
    toggle('autostatus', 'autoStatusView', 'Auto Status View', '👀'),
  ],
}
