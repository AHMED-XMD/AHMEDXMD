'use strict'

/*
 * AHMED XMD — .antivv (owner order 2026-11-30, Levanter-style spec the
 * owner shared). Per-number auto-forward of arriving view-once media:
 * since the proto-only switch (2026-12-04) the arrival handler in
 * lib/xmd-features.js stores only the view-once proto; when antivv
 * is ON it downloads the media once at arrival (bounded, deduped,
 * never stashed) and forwards it — a failed download forwards
 * nothing.
 *
 *   .antivv              status
 *   .antivv off          stop auto-forwarding
 *   .antivv p [scope]    forward to your own DM
 *   .antivv g [scope]    forward back into the same chat it arrived in
 *   .antivv <number> [scope]  forward to that number's DM
 *   scope: pm (DMs only) · gm (groups only) · no-pm · no-gm
 *   .antivv only <number>    only forward view-once from this sender/chat
 *   .antivv ignore <number>  never forward view-once from this sender/chat
 *   .antivv remove <number>  drop a number from only/ignore
 *   .antivv clear            empty the only/ignore lists
 *
 * The setting lives in settings.antivv = { dest, scope, only, ignore };
 * dest '' = off. Engine: antivvForward() in lib/xmd-features.js.
 */

const SCOPES = ['pm', 'gm', 'no-pm', 'no-gm']
const digits = (s) => String(s || '').replace(/\D/g, '')

function getAv(ctx) {
  const s = ctx.session.settings
  if (!s.antivv || typeof s.antivv !== 'object') s.antivv = { dest: '', scope: null, only: [], ignore: [] }
  if (!Array.isArray(s.antivv.only)) s.antivv.only = []
  if (!Array.isArray(s.antivv.ignore)) s.antivv.ignore = []
  return s.antivv
}

function destLabel(av) {
  if (!av.dest) return 'OFF'
  if (av.dest === 'p') return 'your own DM'
  if (av.dest === 'g') return 'the same chat it arrives in'
  return digits(av.dest)
}

function statusText(av) {
  return (
    `👁️ *Antivv Status*\n\n` +
    `◦ *Forward to:* ${destLabel(av)}\n` +
    `◦ *Scope:* ${av.scope || 'all chats'}\n` +
    `◦ *Only:* ${av.only.join(', ') || '-'}\n` +
    `◦ *Ignore:* ${av.ignore.join(', ') || '-'}\n\n` +
    `*Use:* .antivv p / .antivv g / .antivv <number> — add pm, gm, no-pm or no-gm to limit chats\n` +
    `*Use:* .antivv only <number> · .antivv ignore <number> · .antivv remove <number> · .antivv clear · .antivv off`
  )
}

module.exports = {
  commands: [
    {
      pattern: 'antivv',
      fromMe: true,
      desc: 'auto-forward every view-once to your DM, the same chat, or a number (owner)',
      usage: '.antivv p / .antivv g / .antivv <number> / .antivv off',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const av = getAv(ctx)
        const parts = String(args || '').trim().split(/\s+/).filter(Boolean)
        const cmd = (parts[0] || '').toLowerCase()

        if (!cmd) return ctx.reply(statusText(av))

        if (cmd === 'off') {
          av.dest = ''
          av.scope = null
          ctx.saveSettings()
          return ctx.reply('👁️ *Antivv OFF* — view-once media will not be auto-forwarded.')
        }

        if (cmd === 'only' || cmd === 'ignore' || cmd === 'remove') {
          const num = digits(parts[1])
          if (!num || num.length < 7) return ctx.reply('❌ *Use:* .antivv ' + cmd + ' <number>')
          if (cmd === 'remove') {
            av.only = av.only.filter((x) => digits(x) !== num)
            av.ignore = av.ignore.filter((x) => digits(x) !== num)
            ctx.saveSettings()
            return ctx.reply(`👁️ Removed ${num} from the antivv lists.`)
          }
          if (!av[cmd].some((x) => digits(x) === num)) av[cmd].push(num)
          ctx.saveSettings()
          return ctx.reply(cmd === 'only' ? `👁️ Antivv will now only forward view-once from ${num}.` : `👁️ Antivv will now ignore view-once from ${num}.`)
        }

        if (cmd === 'clear') {
          av.only = []
          av.ignore = []
          ctx.saveSettings()
          return ctx.reply('👁️ Antivv only/ignore lists cleared.')
        }

        // Destination forms: p / g / <number>, optional scope as 2nd word.
        let dest = null
        if (cmd === 'p') dest = 'p'
        else if (cmd === 'g') dest = 'g'
        else if (digits(cmd).length >= 7 && digits(cmd) === cmd) dest = `${digits(cmd)}@s.whatsapp.net`
        if (!dest) return ctx.reply(statusText(av))
        const scope = (parts[1] || '').toLowerCase()
        if (scope && !SCOPES.includes(scope)) return ctx.reply(`❌ Scope must be one of: ${SCOPES.join(', ')}`)
        av.dest = dest
        av.scope = scope || null
        ctx.saveSettings()
        let reply = `👁️ *Antivv ON* — every view-once will be forwarded to ${destLabel(av)}.`
        if (av.scope) reply += `\n◦ Scope: ${av.scope}`
        return ctx.reply(reply)
      },
    },
  ],
}
