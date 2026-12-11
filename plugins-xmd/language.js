// ============================================================
// AHMED XMD — plugins-xmd/language.js (TEST BUILD 2026-12-11)
// .language — each number picks its own reply language.
// Commands stay English; replies/menu headings follow the pick.
// Saved in per-number settings (Postgres), default English.
// ============================================================
'use strict'
const i18n = require('../lib/i18n')

module.exports = {
  commands: [
    {
      pattern: 'language',
      aliases: ['lang'],
      fromMe: true,
      desc: 'choose your bot language. .language list',
      usage: '.language list / .language urdu / .language hinglish',
      type: 'settings',
      handler: async (sock, msg, args, ctx) => {
        const prefix = ctx.prefix || '.'
        const settings = ctx.session.settings
        const current = i18n.normalize(settings.language)
        const want = String(args || '').trim()
        if (!want || want.toLowerCase() === 'list') {
          const lines = [
            `┌──── *${ctx.t('language_title')}* ────┐`,
            `│ 🌍 *${ctx.t('language_current')}:* ${i18n.languageName(current)}`,
            '│',
            ...i18n.LANGUAGES.map(
              (l) => `│ ${l.code === current ? '✅' : '◦'} ${prefix}language ${l.name.toLowerCase()}${l.native !== l.name ? ` — ${l.native}` : ''}`
            ),
            '└━━━━━━━━━━━━━━━━━━━━━━━━┘',
            '',
            `◦ ${ctx.t('language_choose')}: ${prefix}language urdu`,
          ]
          return ctx.reply(lines.join('\n'))
        }
        const code = i18n.resolveLanguage(want)
        if (!code) {
          return ctx.reply(i18n.t(current, 'language_invalid', { prefix }))
        }
        settings.language = code
        ctx.saveSettings()
        // Confirm in the NEW language so the user sees it working.
        return ctx.reply(i18n.t(code, 'language_set', { name: i18n.languageName(code) }))
      },
    },
  ],
}
