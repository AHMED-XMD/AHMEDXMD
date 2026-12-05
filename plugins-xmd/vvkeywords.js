'use strict'

/*
 * AHMED XMD — .addkeyword / .removekeyword / .vvkeywords
 * (owner order 2026-12-05: the keyword system rebuilt on OUR
 * engine — Arslan's version in plugins/view-once.js kept its words
 * in a RAM array that died on every restart, and its opener
 * downloaded from the quoted copy and leaked raw errors like
 * "Unsupported media type!" into the chat.)
 *
 *   .addkeyword <word>     set a trigger word
 *   .removekeyword <word>  remove a trigger word
 *   .vvkeywords            list the trigger words
 *
 * Words live in settings.vvKeywords (per bot number, Postgres-
 * backed via the session facade — they survive restarts). When
 * the owner replies to a view-once message with exactly one of
 * these words, the engine in lib/xmd-features.js (vvKeywordTry)
 * opens it through the shared proto-based .vv opener and sends
 * the media to the owner's own inbox; a view-once that can no
 * longer be opened puts the clean expired notice in the inbox
 * too. The chat the word was typed in stays silent.
 */

const MAX_KEYWORDS = 50
const MAX_WORD_LEN = 40

function getWords(ctx) {
  const s = ctx.session.settings
  if (!Array.isArray(s.vvKeywords)) s.vvKeywords = []
  return s.vvKeywords
}

function normWord(args) {
  return String(args || '').trim().toLowerCase()
}

module.exports = {
  // Exposed for local tests only — the plugin loader ignores this key.
  _internals: { getWords, normWord },
  commands: [
    {
      pattern: 'addkeyword',
      aliases: ['addvv', 'newkeyword'],
      fromMe: true,
      desc: 'set a view-once trigger word — reply to a view-once with it and the media lands in your inbox (owner)',
      usage: '.addkeyword <word>',
      type: 'settings',
      handler: async (sock, msg, args, ctx) => {
        const word = normWord(args)
        const prefix = typeof ctx.session.settings.prefix === 'string' ? ctx.session.settings.prefix : '.'
        if (!word) return ctx.reply(`❌ *Use:* ${prefix}addkeyword <word>`)
        if (prefix && word.startsWith(prefix)) {
          return ctx.reply('❌ A keyword cannot start with the command prefix — it would never trigger.')
        }
        if (word.length > MAX_WORD_LEN) {
          return ctx.reply(`❌ That word is too long — keep it under ${MAX_WORD_LEN} characters.`)
        }
        const words = getWords(ctx)
        if (words.includes(word)) {
          return ctx.reply(`ℹ️ Keyword "${word}" is already set (${words.length} total).`)
        }
        if (words.length >= MAX_KEYWORDS) {
          return ctx.reply(`❌ Your keyword list is full (${MAX_KEYWORDS}). Remove one first with ${prefix}removekeyword <word>.`)
        }
        words.push(word)
        ctx.saveSettings()
        return ctx.reply(
          `✅ Keyword "${word}" added (${words.length} total).\nReply to any view-once with it — the opened image/video will land in your inbox.`
        )
      },
    },
    {
      pattern: 'removekeyword',
      aliases: ['removevv', 'delvv', 'deletekeyword'],
      fromMe: true,
      desc: 'remove a view-once trigger word (owner)',
      usage: '.removekeyword <word>',
      type: 'settings',
      handler: async (sock, msg, args, ctx) => {
        const word = normWord(args)
        const prefix = typeof ctx.session.settings.prefix === 'string' ? ctx.session.settings.prefix : '.'
        if (!word) return ctx.reply(`❌ *Use:* ${prefix}removekeyword <word>`)
        const words = getWords(ctx)
        const i = words.indexOf(word)
        if (i === -1) {
          return ctx.reply(`ℹ️ Keyword "${word}" is not in your list. See it with ${prefix}vvkeywords.`)
        }
        words.splice(i, 1)
        ctx.saveSettings()
        return ctx.reply(`✅ Keyword "${word}" removed (${words.length} left).`)
      },
    },
    {
      pattern: 'vvkeywords',
      aliases: ['vvlist', 'viewkeywords'],
      fromMe: true,
      desc: 'list your view-once trigger words (owner)',
      usage: '.vvkeywords',
      type: 'settings',
      handler: async (sock, msg, args, ctx) => {
        const words = getWords(ctx)
        const prefix = typeof ctx.session.settings.prefix === 'string' ? ctx.session.settings.prefix : '.'
        const lines = [`│ 📋 *Total:* ${words.length} keyword${words.length === 1 ? '' : 's'}`]
        if (words.length) {
          for (const w of words) lines.push(`│ ◦ ${w}`)
        } else {
          lines.push('│ No keywords set yet.')
          lines.push(`│ Add one with ${prefix}addkeyword <word>`)
        }
        return ctx.reply(
          `┌──── *ᴠᴠ ᴋᴇʏᴡᴏʀᴅs* ────┐\n${lines.join('\n')}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\nReply to a view-once with any keyword — the opened image/video lands in your inbox.`
        )
      },
    },
  ],
}
