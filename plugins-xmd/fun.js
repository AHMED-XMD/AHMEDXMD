'use strict'

/*
 * AHMED XMD — fun commands plugin.
 * Free no-key APIs: dummyjson (quotes), official-joke-api + jokeapi
 * (jokes), uselessfacts (facts), meme-api (memes). All try/catch —
 * a dead API produces a clear reply, never a crash.
 */

async function fetchJson(url, timeout = 15000) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeout)
  try {
    const res = await fetch(url, { signal: ctrl.signal })
    if (!res.ok) throw new Error(`http ${res.status}`)
    return await res.json()
  } finally {
    clearTimeout(t)
  }
}

const FAIL = '❌ That service is not responding right now. Try again in a bit.'

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)]

const digits = (jid) => (jid || '').split('@')[0].split(':')[0]

/*
 * Roast/compliment target: first @mention wins, else the quoted
 * message's sender (ctx.mentionedJids appends the quoted sender
 * after real mentions), else the command sender themselves.
 */
function funTarget(ctx) {
  const list = ctx.mentionedJids()
  return list.length ? list[0] : ctx.sender
}

/*
 * .no / .cringe — reaction GIF commands (ChatGPT recheck 2026-11-27).
 * Media: nekos.best (categories nope / facepalm), converted GIF to MP4
 * with the bundled ffmpeg (gifPlayback needs MP4); converted clips are
 * cached in memory (max 4 per kind) so repeat uses do not depend on
 * the API being up. Target: the quoted message's author first, then
 * the first real mention. Addressing JIDs (including @lid) are kept
 * as-is in mentions. Cooldowns: 5s per user, 3s per chat.
 */
const { execFile: _execFile } = require('child_process')
const _ffmpegPath = require('ffmpeg-static')
const _fs = require('fs')
const _os = require('os')
const _path = require('path')

function _runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    _execFile(_ffmpegPath, args, { timeout: 30000, maxBuffer: 1024 * 1024 * 8 }, (err) =>
      err ? reject(err) : resolve()
    )
  })
}

async function _gifToMp4(buf) {
  const dir = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'xmd-react-'))
  try {
    const inFile = _path.join(dir, 'in.gif')
    const outFile = _path.join(dir, 'out.mp4')
    _fs.writeFileSync(inFile, buf)
    await _runFfmpeg([
      '-y', '-i', inFile, '-t', '6',
      '-vf', 'scale=480:-2:flags=lanczos',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      outFile,
    ])
    if (_fs.existsSync(outFile)) {
      const out = _fs.readFileSync(outFile)
      if (out.length) return out
    }
    return null
  } catch {
    return null
  } finally {
    try { _fs.rmSync(dir, { recursive: true, force: true }) } catch {}
  }
}

const _reactionCache = {}
async function _reactionMp4(kind) {
  const cache = (_reactionCache[kind] ||= [])
  if (cache.length >= 4) return pick(cache)
  const d = await fetchJson(`https://nekos.best/api/v2/${kind}`, 6000)
  const url = d?.results?.[0]?.url
  if (!url) throw new Error('no media')
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), 8000)
  let gif
  try {
    const res = await fetch(url, { signal: ctrl.signal })
    if (!res.ok) throw new Error(`http ${res.status}`)
    gif = Buffer.from(await res.arrayBuffer())
  } finally {
    clearTimeout(t)
  }
  const mp4 = await _gifToMp4(gif)
  if (!mp4) throw new Error('convert failed')
  cache.push(mp4)
  return mp4
}

const _reactionCooldowns = new Map()
function _reactionAllowed(chatId, senderId) {
  const now = Date.now()
  const ku = `${chatId}|${senderId}`
  const kc = `${chatId}|*`
  if (now - (_reactionCooldowns.get(ku) || 0) < 5000) return false
  if (now - (_reactionCooldowns.get(kc) || 0) < 3000) return false
  _reactionCooldowns.set(ku, now)
  _reactionCooldowns.set(kc, now)
  return true
}

function _reactionHandler(kind, makeCaption, reactEmoji, usageCmd) {
  return async (sock, msg, args, ctx) => {
    const q = ctx.quoted()
    let target = (q && q.key && q.key.participant) || null
    if (!target) {
      const mentions = ctx.mentionedJids()
      if (mentions.length) target = mentions[0]
    }
    if (!target && q && !ctx.isGroup) target = ctx.jid
    if (!target) {
      return ctx.reply(`❌ *Use:* reply to a message with ${ctx.prefix}${usageCmd}, or tag a user`)
    }
    if (!_reactionAllowed(ctx.jid, ctx.sender)) return
    try {
      const mp4 = await _reactionMp4(kind)
      const caption = makeCaption(ctx.sender, target)
      const mentions = [...new Set([ctx.sender, target])]
      await ctx.send({ video: mp4, mimetype: 'video/mp4', gifPlayback: true, caption, mentions })
      if (reactEmoji && q && q.key) {
        try {
          await sock.sendMessage(ctx.jid, { react: { text: reactEmoji, key: q.key } })
        } catch {}
      }
    } catch {
      await ctx.reply(FAIL)
    }
  }
}

/*
 * .fancy — Levanter's full style set: all 47 styles, in Levanter's
 * fontType order (names in the trailing comments). A style is data:
 * u/l/d are the replacement glyphs for A-Z / a-z / 0-9 (arrays of
 * single code points; a null d leaves digits unchanged, per the
 * house rule that uncovered characters pass through), `suf` appends
 * a combining mark after every converted alphanumeric, and `rev`
 * reverses the finished string (upside-down). The math-alphabet
 * styles are built from their Unicode block bases; `holes` patches
 * the letters that live in Letterlike Symbols instead of the block
 * (script, oldEnglish, doubleStruck).
 */
const _S = (s) => [...s]
const _range = (base, count) => Array.from({ length: count }, (_, i) => String.fromCodePoint(base + i))
const _R = (A, a, n, holes) => {
  const st = { u: _range(A, 26), l: _range(a, 26), d: n ? _range(n, 10) : null }
  if (holes) {
    for (const [k, v] of Object.entries(holes)) st[k[0]][Number(k.slice(1))] = v
  }
  return st
}
const _M = (u, l, d) => ({ u: _S(u), l: _S(l), d: d ? _S(d) : null })

const SMALLCAPS = 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ'
const MOD_LOWER = 'ᵃᵇᶜᵈᵉᶠᵍʰᶦʲᵏˡᵐⁿᵒᵖᵠʳˢᵗᵘᵛʷˣʸᶻ'
const SUP_DIGITS = '⁰¹²³⁴⁵⁶⁷⁸⁹'

const FANCY_STYLES = [
  _R(0x1d400, 0x1d41a, 0x1d7ce), // 1 bold
  _R(0x1d608, 0x1d622, null), // 2 sans-italic
  _R(0x1d468, 0x1d482, null), // 3 bold-italic
  _R(0x1d5a0, 0x1d5ba, 0x1d7e2), // 4 sans
  _R(0x1d5d4, 0x1d5ee, 0x1d7ec), // 5 boldSans
  _R(0x1d63c, 0x1d656, null), // 6 boldItalic
  { suf: '̲' }, // 7 uu
  { suf: '̱' }, // 8 gg
  _R(0x1d49c, 0x1d4b6, null, { u1: 'ℬ', u4: 'ℰ', u5: 'ℱ', u7: 'ℋ', u8: 'ℐ', u11: 'ℒ', u12: 'ℳ', u17: 'ℛ', l4: 'ℯ', l6: 'ℊ', l14: 'ℴ' }), // 9 script
  _R(0x1d4d0, 0x1d4ea, null), // 10 cursive
  _R(0x1d504, 0x1d51e, null, { u2: 'ℭ', u7: 'ℌ', u8: 'ℑ', u17: 'ℜ', u25: 'ℨ' }), // 11 oldEnglish
  _R(0x1d56c, 0x1d586, null), // 12 medieval
  _R(0x1d538, 0x1d552, 0x1d7d8, { u2: 'ℂ', u7: 'ℍ', u13: 'ℕ', u15: 'ℙ', u16: 'ℚ', u17: 'ℝ', u25: 'ℤ' }), // 13 doubleStruck
  _R(0x1d670, 0x1d68a, 0x1d7f6), // 14 mono
  { suf: '̮' }, // 15 cc
  { u: _range(0x24b6, 26), l: _range(0x24d0, 26), d: _S('⓪①②③④⑤⑥⑦⑧⑨') }, // 16 round
  { u: _range(0x1f150, 26), l: _range(0x1f150, 26), d: null }, // 17 round-b
  { u: _range(0x1f130, 26), l: _range(0x1f130, 26), d: null }, // 18 squares
  { u: _range(0x1f170, 26), l: _range(0x1f170, 26), d: null }, // 19 invertedSquares
  _R(0xff21, 0xff41, 0xff10), // 20 wideText
  _M('ᴬᴮᶜᴰᴱᶠᴳᴴᴵᴶᴷᴸᴹᴺᴼᴾQᴿˢᵀᵁⱽᵂˣʸᶻ', MOD_LOWER, SUP_DIGITS), // 21 superscript
  { suf: '̳' }, // 22 bb
  _M('ₐbcdₑfgₕᵢⱼₖₗₘₙₒₚqᵣₛₜᵤᵥwₓyz', 'ₐbcdₑfgₕᵢⱼₖₗₘₙₒₚqᵣₛₜᵤᵥwₓyz', '₀₁₂₃₄₅₆₇₈₉'), // 23 subscript
  _M(SMALLCAPS, SMALLCAPS, null), // 24 small-caps
  _M('ⲀⲂⲤⲆⲈⲪⲄⲎⲒϪⲔⲖⲘⲚⲞⲠⲬⲢϨⲦⲨⲪⲬⲮⲰⲌ', 'ⲁⲃⲥⲇⲉⲫⲅⲏⲓϫⲕⲗⲙⲛⲟⲡⲭⲣϩⲧⲩⲫⲭⲯⲱⲍ', null), // 25 coptic
  { suf: '̰' }, // 26 wavy
  { u: _range(0x1f1e6, 26), l: _range(0x1f1e6, 26), d: null }, // 27 flag
  _M('ᗩᗷᑕᗪᗴᖴᏀᕼᎥᒎᏦᏞᗰᑎᗝᑭᑫᖇᔕᖶᑌᐯᗯ᙭ᎩᏃ', 'ᗩᗷᑕᗪᗴᖴᏀᕼᎥᒎᏦᏞᗰᑎᗝᑭᑫᖇᔕᖶᑌᐯᗯ᙭ᎩᏃ', null), // 28 bentText
  _M('卂乃匚刀乇下厶卄工丁长乚从𐌽口尸㔿尺丂丅凵𐌡山乂丫乙', '卂乃匚刀乇下厶卄工丁长乚从𐌽口尸㔿尺丂丅凵𐌡山乂丫乙', null), // 29 china
  _M('АБЦДЕФГХИЈКЛМНОПQРСТУВШХУЗ', 'абцдефгхийклмнопqрстувшхуз', null), // 30 cyrilic-to-latin
  { u: _S('∀ᙠƆᗡƎℲƆHIᒐʞ˥WNOpႺᴚS⊥∩ΛMXʎZ'), l: _S('ɐqɔpǝɟƃɥ!ɾʞʅɯuodqɹsʇnʌʍxʎz'), d: _S('0ƖᘔƐᔭƧ9ㄥ86'), rev: true }, // 31 upside-down
  _M('Δß©Ð€ƒ₲ĦłʖҜⱠⲘ₦Ø₱ҨⱤ₴₮ɄV₩ӾɎⱫ', 'ąß©ďęƒğħįʖķⱡɱŋøƥʠŕşŧųʋŵẋƴʑ', null), // 32 futureAlien
  { suf: '̽' }, // 33 xx
  { suf: '҉' }, // 34 squiggle6
  { suf: '̟' }, // 35 squiggle3
  _M('ﾑ乃ᄃり乇ｷムんﾉﾌズﾚﾶ刀のｱゐ尺丂ｲひ√山ﾒﾘ乙', 'ﾑ乃ᄃり乇ｷムんﾉﾌズﾚﾶ刀のｱゐ尺丂ｲひ√山ﾒﾘ乙', null), // 36 asianStyle
  { suf: '͜' }, // 37 squiggle4
  _M('ΛßϾÐΞƑ₲ĦłʖҜŁⲘИØ₽ҨЯ§₮ɄV₩ӾɎⱫ', 'λßϾðξƒ₲ħłʖķłⲘиø₽ʠя§ŧʉʋ₩ẋɎʑ', null), // 38 neon
  _M('₳฿₵Đ€₣₲₴łJ₭Ł₥₦Ø₱QⱤ$₮ɄV₩ӾɎⱫ', 'ą฿©ď€ƒ₲ħįʖķⱡɱŋø₱ʠŕ$ŧųʋŵẋɎʑ', null), // 39 currency
  _M('∆ß©Ð€ƒ₲ħïʖҜⱢʍñøƥʠ®§†µʋ₩×¥ƹ', '∆ß©ð€ƒ₲ħïʖķⱢʍñøƥʠ®§†µʋ₩×¥ƹ', null), // 40 symbols
  { suf: '͏' }, // 41 squiggle
  _M('ΛΒϹƉΕƑƓΗΙʖΚŁΜΝΟΡQRSΤɄVШΧΥƵ', 'ΛΒϹƉΕƑƓΗΙʖΚŁΜΝΟΡQRSΤɄVШΧΥƵ', null), // 42 upperAngles
  _M('ค๒ς๔єŦﻮђเןкɭ๓ภ๏קợгรՇยשฬאץչ', 'ค๒ς๔єŦﻮђเןкɭ๓ภ๏קợгรՇยשฬאץչ', null), // 43 taiViet
  _M(SMALLCAPS, SMALLCAPS, null), // 44 smallcaps
  _M(MOD_LOWER, MOD_LOWER, SUP_DIGITS), // 45 littleTiny
  _M('ᴬᴮᶜᴰᴱᶠᴳᴴᴵᴶᴷᴸᴹᴺᴼᴾQᴿˢᵀᵁⱽᵂˣʸᶻ', MOD_LOWER, SUP_DIGITS), // 46 superTiny
  _R(0x1d670, 0x1d68a, 0x1d7f6), // 47 tt
  _R(0x1d434, 0x1d44e, null, { u0: '\u{1D6E5}', u14: '\u{1D6E9}' }), // 48 linksZone — math italic with Δ/Θ (owner's channel-name font, 2026-11-27)
]

function fancyConvert(text, st) {
  const out = [...String(text)]
    .map((ch) => {
      const c = ch.codePointAt(0)
      let rep = null
      if (c >= 65 && c <= 90 && st.u) rep = st.u[c - 65]
      else if (c >= 97 && c <= 122 && st.l) rep = st.l[c - 97]
      else if (c >= 48 && c <= 57 && st.d) rep = st.d[c - 48]
      if (rep == null) {
        return st.suf && /[A-Za-z0-9]/.test(ch) ? ch + st.suf : ch
      }
      return st.suf ? rep + st.suf : rep
    })
    .join('')
  return st.rev ? [...out].reverse().join('') : out
}

// Light, friendly roasts only — playful habits/tech jokes, never
// abuse, slurs, or anything about appearance, family, or religion.
const ROASTS = [
  'Your Wi-Fi drops less often than your plans do.',
  'You type "typing…" for ten minutes and then send "ok".',
  'Your phone battery lasts longer than your motivation.',
  'You have two speeds: slow, and loading…',
  'Even Google cannot find a good comeback for you.',
  'Your alarm clock has filed a complaint about being ignored.',
  'You carry a charger everywhere because your plans never last.',
  'Your recent searches are just food delivery apps.',
  'You say "5 more minutes" like it is a lifestyle.',
  'Your group contributions are mostly "😂" and "same".',
  'You open the fridge hoping new food magically appeared.',
  'Your camera roll is 90% screenshots you never look at again.',
  'You are the reason the group shows "seen by all" and zero replies.',
  'Your playlist has commitment issues — 30 seconds per song.',
  'You treat "on my way" as a state of mind, not a location.',
  'Your typing is fast; your point arrives by post.',
  'You have more alarms set than goals achieved.',
  'Your "quick nap" has its own sequel.',
]

const COMPLIMENTS = [
  'You make this group a better place just by showing up.',
  'Your vibe could fix a bad day.',
  'You have a real talent for making people smile.',
  'This group is luckier with you in it.',
  'Your messages are always worth reading.',
  'You bring good energy wherever you go.',
  'You are the plot twist everyone is glad happened.',
  'Your kindness is your superpower.',
  'You have main-character energy today.',
  'People like you make the internet a nicer place.',
  'Your laugh is contagious — keep it coming.',
  'You are smarter than you give yourself credit for.',
  'Your presence here is genuinely appreciated.',
  'You turn ordinary chats into good memories.',
  'The world needs more people like you.',
  'You are doing better than you think.',
]

const TRUTHS = [
  'What is the funniest thing that happened to you this week?',
  'What is your most-used emoji, and why?',
  'What is one food you could eat every day?',
  'What is the last song you listened to on repeat?',
  'What is your biggest pet peeve?',
  'If you won the lottery tomorrow, what is the first thing you would buy?',
  'What is the most embarrassing song on your playlist?',
  'What is one skill you wish you had?',
  'What is your favorite movie of all time?',
  'Have you ever pretended to be busy to avoid someone? Who?',
  'What is the weirdest dream you remember?',
  'What is your go-to comfort food?',
  'If you could travel anywhere right now, where would you go?',
  'What is one thing you are really good at that people do not expect?',
  'What was your favorite cartoon as a kid?',
  'What is the last photo you took with your phone?',
  'If you could have dinner with anyone, dead or alive, who would it be?',
  'What is your worst habit?',
]

const DARES = [
  'Send a voice note singing the chorus of your favorite song.',
  'Type your next message with your eyes closed.',
  'Put a funny emoji after every message for the next 10 minutes.',
  'Change your profile picture to a funny face for one hour.',
  'Talk in rhymes for the next 5 messages.',
  'Send the 5th photo in your gallery (if it is safe to share).',
  'Do your best impression of a famous actor in a voice note.',
  'Let the group choose a new display name for you for one hour.',
  'Send a message using only emojis and let everyone guess it.',
  'Balance a book on your head and send a selfie.',
  'Write a one-line poem about the person above you in the chat.',
  'Speak in an accent for the next 3 voice notes.',
  'Send your battery percentage and let the group dare you based on it.',
  'Do 10 push-ups and send the video.',
  'Text a friend "I have something important to tell you" and screenshot the reply.',
  'Let someone in the group write your status for the day.',
  'Describe your day so far using only movie titles.',
  'Send a voice note laughing for 10 seconds without stopping.',
]

const EIGHTBALL = [
  'It is certain.',
  'Without a doubt.',
  'Yes, definitely.',
  'Most likely.',
  'Signs point to yes.',
  'Reply hazy, try again.',
  'Ask again later.',
  'Better not tell you now.',
  'Do not count on it.',
  'My reply is no.',
  'Outlook not so good.',
  'Very doubtful.',
]

/* ---------------- .quiz helpers ---------------- */
function decodeHtml(s) {
  return String(s)
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)))
}

function shuffle(arr) {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

const QUIZ_REVEAL_MS = 45000

/* ---------------- .ttt (tic-tac-toe) ----------------
 * One game per group chat, in-memory (a restart clears games —
 * acceptable for a chat game). State: { x, o, board, turn } where
 * board is 9 cells of 'X' | 'O' | null and turn is 'X' | 'O'.
 */
const tttGames = new Map()
const TTT_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
]
const sameUser = (a, b) =>
  (a || '').split('@')[0].split(':')[0] === (b || '').split('@')[0].split(':')[0]

function tttWinner(board) {
  for (const [a, b, c] of TTT_LINES) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return board[a]
  }
  return board.every(Boolean) ? 'draw' : null
}

function tttBoardText(game) {
  const cell = (i) => (game.board[i] === 'X' ? '❌' : game.board[i] === 'O' ? '⭕' : `${i + 1}`)
  return [0, 1, 2]
    .map((r) => `${cell(r * 3)} | ${cell(r * 3 + 1)} | ${cell(r * 3 + 2)}`)
    .join('\n---+---+---\n')
}

module.exports = {
  // Exposed for local tests only — the plugin loader ignores this key.
  _internals: { ROASTS, COMPLIMENTS, decodeHtml, tttGames, tttWinner, QUIZ_REVEAL_MS },
  commands: [
    {
      pattern: 'quote',
      fromMe: false,
      desc: 'random quote',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        try {
          const d = await fetchJson('https://dummyjson.com/quotes/random')
          if (!d?.quote || !String(d.quote).trim()) throw new Error('empty quote')
          await ctx.reply(`💬 *"${d.quote}"*\n— ${d.author || 'Unknown'}`)
        } catch {
          await ctx.reply(FAIL)
        }
      },
    },
    {
      pattern: 'joke',
      fromMe: false,
      desc: 'random joke',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        try {
          const d = await fetchJson('https://official-joke-api.appspot.com/random_joke')
          if (!d?.setup?.trim() || !d?.punchline?.trim()) throw new Error('empty joke')
          await ctx.reply(`😂 ${d.setup}\n\n${d.punchline}`)
          return
        } catch {}
        try {
          const d = await fetchJson('https://v2.jokeapi.dev/joke/Any?safe-mode')
          if (d.type === 'twopart' && d.setup?.trim() && d.delivery?.trim()) {
            await ctx.reply(`😂 ${d.setup}\n\n${d.delivery}`)
          } else if (d.joke?.trim()) {
            await ctx.reply(`😂 ${d.joke}`)
          } else {
            await ctx.reply(FAIL)
          }
        } catch {
          await ctx.reply(FAIL)
        }
      },
    },
    {
      pattern: 'fact',
      fromMe: false,
      desc: 'random fact',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        try {
          const d = await fetchJson('https://uselessfacts.jsph.pl/api/v2/facts/random?language=en')
          if (!d?.text || !String(d.text).trim()) throw new Error('empty fact')
          await ctx.reply(`🧠 *Fact:* ${d.text}`)
        } catch {
          await ctx.reply(FAIL)
        }
      },
    },
    {
      pattern: 'meme',
      fromMe: false,
      desc: 'random meme',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        try {
          let d = await fetchJson('https://meme-api.com/gimme')
          if (d.nsfw) d = await fetchJson('https://meme-api.com/gimme') // one retry for a clean one
          if (d.nsfw || !d.url) return ctx.reply('❌ Could not fetch a clean meme right now.')
          await sock.sendMessage(
            ctx.jid,
            { image: { url: d.url }, caption: `😂 ${d.title || 'Meme'} (r/${d.subreddit || 'memes'})\n— AHMED XMD` },
            { quoted: msg }
          )
        } catch {
          await ctx.reply(FAIL)
        }
      },
    },
    {
      pattern: 'truth',
      fromMe: false,
      desc: 'random truth question',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        await ctx.reply(`🤔 *Truth:* ${pick(TRUTHS)}`)
      },
    },
    {
      pattern: 'dare',
      fromMe: false,
      desc: 'random dare',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        await ctx.reply(`🔥 *Dare:* ${pick(DARES)}`)
      },
    },
    {
      pattern: 'dice',
      fromMe: false,
      desc: 'roll a dice (1–6)',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        const n = 1 + Math.floor(Math.random() * 6)
        await ctx.reply(`🎲 You rolled *${n}*`)
      },
    },
    {
      pattern: 'coin',
      fromMe: false,
      desc: 'flip a coin',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        await ctx.reply(Math.random() < 0.5 ? '🪙 *Heads*' : '🪙 *Tails*')
      },
    },
    {
      pattern: '8ball',
      fromMe: false,
      desc: 'magic 8-ball. .8ball <question>',
      usage: '.8ball <question>',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        if (!(args || '').trim()) return ctx.reply('❌ *Use:* .8ball <question>')
        await ctx.reply(`🎱 *${pick(EIGHTBALL)}*`)
      },
    },
    {
      pattern: 'choose',
      fromMe: false,
      desc: 'bot picks one. .choose a | b | c',
      usage: '.choose <option 1> | <option 2> [| more]',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        const options = (args || '')
          .split('|')
          .map((s) => s.trim())
          .filter(Boolean)
        if (options.length < 2) {
          return ctx.reply('❌ *Use:* .choose <option 1> | <option 2>')
        }
        await ctx.reply(`🤔 I choose *${pick(options)}*`)
      },
    },
    {
      pattern: 'rate',
      fromMe: false,
      desc: 'rate anything out of 10. .rate <thing>',
      usage: '.rate <thing>',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        const thing = (args || '').trim()
        if (!thing) return ctx.reply('❌ *Use:* .rate <thing>')
        const n = Math.floor(Math.random() * 11)
        await ctx.reply(`⭐ *${thing}* — ${n}/10`)
      },
    },
    {
      pattern: 'roast',
      fromMe: false,
      desc: 'light roast of a user (tag or reply)',
      usage: '.roast [@user] — tag a user or reply to their message',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        const target = funTarget(ctx)
        await ctx.reply(`🔥 @${digits(target)} ${pick(ROASTS)}`, { mentions: [target] })
      },
    },
    {
      pattern: 'compliment',
      fromMe: false,
      desc: 'compliment a user (tag or reply)',
      usage: '.compliment [@user] — tag a user or reply to their message',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        const target = funTarget(ctx)
        await ctx.reply(`💐 @${digits(target)} ${pick(COMPLIMENTS)}`, { mentions: [target] })
      },
    },
    {
      pattern: 'no',
      fromMe: false,
      desc: 'say no to a user with a reaction GIF (reply or tag)',
      usage: '.no — reply to a message or tag a user',
      type: 'fun',
      handler: _reactionHandler(
        'nope',
        (s, t) => `@${digits(s)} said no to @${digits(t)}`,
        null,
        'no'
      ),
    },
    {
      pattern: 'cringe',
      fromMe: false,
      desc: 'call a user cringe with a facepalm GIF (reply or tag)',
      usage: '.cringe — reply to a message or tag a user',
      type: 'fun',
      handler: _reactionHandler(
        'facepalm',
        (s, t) => `@${digits(s)} thinks @${digits(t)} is cringe`,
        '😬',
        'cringe'
      ),
    },
    // Full reaction family (owner order 2026-11-27): same helper, one
    // entry per nekos.best category. NOTE: no reaction .kick — .kick
    // stays the group moderation command (member removal).
    ...[
      ['yes', 'nod', (s, t) => `@${digits(s)} said yes to @${digits(t)}`],
      ['hug', 'hug', (s, t) => `@${digits(s)} hugged @${digits(t)}`],
      ['kiss', 'kiss', (s, t) => `@${digits(s)} kissed @${digits(t)}`],
      ['pat', 'pat', (s, t) => `@${digits(s)} patted @${digits(t)}`],
      ['poke', 'poke', (s, t) => `@${digits(s)} poked @${digits(t)}`],
      ['highfive', 'highfive', (s, t) => `@${digits(s)} high-fived @${digits(t)}`],
      ['wave', 'wave', (s, t) => `@${digits(s)} waved at @${digits(t)}`],
      ['dance', 'dance', (s, t) => `@${digits(s)} is dancing with @${digits(t)}`],
      ['laugh', 'laugh', (s, t) => `@${digits(s)} is laughing at @${digits(t)}`],
      ['wink', 'wink', (s, t) => `@${digits(s)} winked at @${digits(t)}`],
      ['thumbsup', 'thumbsup', (s, t) => `@${digits(s)} gave @${digits(t)} a thumbs up`],
      ['slap', 'slap', (s, t) => `@${digits(s)} slapped @${digits(t)}`],
      ['bonk', 'bonk', (s, t) => `@${digits(s)} bonked @${digits(t)}`],
      ['punch', 'punch', (s, t) => `@${digits(s)} punched @${digits(t)}`],
      ['bite', 'bite', (s, t) => `@${digits(s)} bit @${digits(t)}`],
      ['baka', 'baka', (s, t) => `@${digits(s)} thinks @${digits(t)} is a baka`],
      ['yeet', 'yeet', (s, t) => `@${digits(s)} yeeted @${digits(t)}`],
      ['tableflip', 'tableflip', (s, t) => `@${digits(s)} flipped a table at @${digits(t)}`],
      ['cry', 'cry', (s, t) => `@${digits(s)} started crying because of @${digits(t)}`],
      ['angry', 'angry', (s, t) => `@${digits(s)} is angry at @${digits(t)}`],
      ['bored', 'bored', (s, t) => `@${digits(s)} is bored of @${digits(t)}`],
      ['sleep', 'sleep', (s, t) => `@${digits(s)} fell asleep because of @${digits(t)}`],
      ['shrug', 'shrug', (s, t) => `@${digits(s)} shrugged at @${digits(t)}`],
      ['smug', 'smug', (s, t) => `@${digits(s)} is feeling smug at @${digits(t)}`],
      ['stare', 'stare', (s, t) => `@${digits(s)} is staring at @${digits(t)}`],
      ['confused', 'confused', (s, t) => `@${digits(s)} is confused by @${digits(t)}`],
      ['shocked', 'shocked', (s, t) => `@${digits(s)} is shocked by @${digits(t)}`],
    ].map(([pattern, kind, caption]) => ({
      pattern,
      fromMe: false,
      desc: `reaction GIF (reply or tag a user)`,
      usage: `.${pattern} — reply to a message or tag a user`,
      type: 'fun',
      handler: _reactionHandler(kind, caption, null, pattern),
    })),
    {
      pattern: 'readmore',
      fromMe: false,
      desc: 'hide text behind a Read more fold',
      usage: '.readmore <visible text> | <hidden text>',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        const USAGE = '❌ *Use:* .readmore <visible text> | <hidden text>'
        const idx = (args || '').indexOf('|')
        if (idx === -1) return ctx.reply(USAGE)
        const visible = args.slice(0, idx).trim()
        const hidden = args.slice(idx + 1).trim()
        if (!visible || !hidden) return ctx.reply(USAGE)
        // The standard trick: a long run of U+200E LEFT-TO-RIGHT
        // MARKs pushes the hidden part below WhatsApp's fold.
        await ctx.reply(`${visible}${'\u200e'.repeat(4000)}${hidden}`)
      },
    },
    {
      pattern: 'fancy',
      fromMe: false,
      desc: 'your text in fancy unicode styles',
      usage: '.fancy <text>',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        const text = (args || '').trim()
        if (!text) return ctx.reply('❌ *Use:* .fancy <text> — or reply to a message with .fancy <number>')
        // Levanter mode: .fancy <number> as a REPLY converts the quoted
        // text in that one style and sends it plain (ready to copy).
        if (/^\d+$/.test(text)) {
          const num = parseInt(text, 10)
          const quoted = (ctx.quotedText || '').trim()
          if (num >= 1 && num <= FANCY_STYLES.length && quoted) {
            return ctx.reply(fancyConvert(quoted, FANCY_STYLES[num - 1]))
          }
          return ctx.reply('❌ *Use:* reply to a message with .fancy <number> (1-48), or .fancy <text> to see all styles')
        }
        const lines = FANCY_STYLES.map((st, i) => `│ ${i + 1}. ${fancyConvert(text, st)}`)
        await ctx.reply(`┌─── ❖ *𝐅𝐀𝐍𝐂𝐘* ❖ ───┐\n${lines.join('\n')}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`)
      },
    },
    {
      pattern: 'quiz',
      fromMe: false,
      desc: 'a quiz question as a poll — answer revealed after 45s',
      usage: '.quiz',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        let q = null
        try {
          const d = await fetchJson('https://opentdb.com/api.php?amount=1&type=multiple')
          const r = d?.results?.[0]
          if (!r?.question || !r?.correct_answer) throw new Error('bad shape')
          q = {
            question: decodeHtml(r.question),
            correct: decodeHtml(r.correct_answer),
            options: shuffle([r.correct_answer, ...(r.incorrect_answers || [])].map(decodeHtml)),
            category: decodeHtml(r.category || ''),
          }
        } catch {
          return ctx.reply(FAIL)
        }
        const sent = await sock
          .sendMessage(
            ctx.jid,
            { poll: { name: `❓ ${q.question}`, values: q.options, selectableCount: 1 } },
            { quoted: msg }
          )
          .then(() => true)
          .catch(() => false)
        if (!sent) {
          // Polls refused (older clients/forks): same quiz as text,
          // the answer hidden behind the read-more fold.
          return ctx.reply(
            `❓ *Quiz${q.category ? ` — ${q.category}` : ''}*\n${q.question}\n\n${q.options.map((o, i) => `◦ ${i + 1}. ${o}`).join('\n')}${'\u200e'.repeat(4000)}\n✅ *Answer:* ${q.correct}`
          )
        }
        const timer = setTimeout(() => {
          sock
            .sendMessage(ctx.jid, { text: `✅ *Correct answer:* ${q.correct}` })
            .catch(() => {})
        }, QUIZ_REVEAL_MS)
        timer.unref?.()
      },
    },
    {
      pattern: 'slot',
      fromMe: false,
      desc: 'slot machine',
      usage: '.slot',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        const EMO = ['🍒', '🍋', '🍇', '🔔', '⭐', '7️⃣']
        const roll = [pick(EMO), pick(EMO), pick(EMO)]
        let verdict = '❌ *No luck* — try again'
        if (roll[0] === roll[1] && roll[1] === roll[2]) verdict = '🎰 *JACKPOT!* 🎉'
        else if (roll[0] === roll[1] || roll[1] === roll[2] || roll[0] === roll[2]) verdict = '✨ *Small win!*'
        await ctx.reply(`┌─── ❖ *𝐒𝐋𝐎𝐓* ❖ ───┐\n│ 🎰 ${roll.join(' ')} 🎰\n│ ${verdict}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`)
      },
    },
    {
      pattern: 'ttt',
      fromMe: false,
      desc: 'tic-tac-toe in this group. .ttt @user to start, .ttt <1-9> to play',
      usage: '.ttt @user — start • .ttt <1-9> — place your mark • .ttt end — cancel',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        if (!ctx.isGroup) return ctx.reply('❌ *Use:* .ttt works in groups only.')
        const arg = (args || '').trim().toLowerCase()
        const game = tttGames.get(ctx.jid)

        if (arg === 'end') {
          if (!game) return ctx.reply('ℹ️ No game is running in this group.')
          if (sameUser(ctx.sender, game.x) || sameUser(ctx.sender, game.o) || ctx.fromMe) {
            tttGames.delete(ctx.jid)
            return ctx.reply('🛑 *Tic-Tac-Toe ended.*')
          }
          return ctx.reply('⛔ Only the players (or the owner) can end the game.')
        }

        // A move: a bare number 1-9 while a game is running.
        if (/^[1-9]$/.test(arg)) {
          if (!game) return ctx.reply('ℹ️ No game is running. Start one with *.ttt @user*')
          const isX = sameUser(ctx.sender, game.x)
          const isO = sameUser(ctx.sender, game.o)
          if (!isX && !isO) return ctx.reply('⛔ You are not a player in this game.')
          const myMark = isX ? 'X' : 'O'
          if (game.turn !== myMark) return ctx.reply('⏳ Not your turn — wait for your opponent.')
          const idx = Number(arg) - 1
          if (game.board[idx]) return ctx.reply('❌ That cell is already taken.')
          game.board[idx] = myMark
          const w = tttWinner(game.board)
          const head = `┌─── ❖ *𝐓𝐈𝐂-𝐓𝐀𝐂-𝐓𝐎𝐄* ❖ ───┐\n│ ❌ @${digits(game.x)} vs ⭕ @${digits(game.o)}\n\n${tttBoardText(game)}\n`
          if (w === 'draw') {
            tttGames.delete(ctx.jid)
            return ctx.reply(`${head}\n🤝 *It's a draw!*`, { mentions: [game.x, game.o] })
          }
          if (w) {
            const winnerJid = w === 'X' ? game.x : game.o
            tttGames.delete(ctx.jid)
            return ctx.reply(`${head}\n🏆 @${digits(winnerJid)} *wins!* 🎉`, {
              mentions: [game.x, game.o],
            })
          }
          game.turn = myMark === 'X' ? 'O' : 'X'
          const nextJid = game.turn === 'X' ? game.x : game.o
          return ctx.reply(`${head}\n◦ @${digits(nextJid)} — your turn (${ctx.prefix}ttt <1-9>)`, {
            mentions: [game.x, game.o],
          })
        }

        // Start: needs a tagged opponent (or the quoted sender).
        if (game) {
          return ctx.reply('⚠️ A game is already running in this group.\n◦ Play with *.ttt <1-9>* or stop it with *.ttt end*')
        }
        const ci = ctx.m.extendedTextMessage?.contextInfo || null
        const mentioned = ci?.mentionedJid || []
        const opponent = mentioned.find((j) => !sameUser(j, ctx.sender)) || null
        if (!opponent) {
          return ctx.reply('❌ *Use:* .ttt @user — tag the person you want to play with.')
        }
        if (sameUser(opponent, sock.user?.id) || sameUser(opponent, sock.user?.lid)) {
          return ctx.reply('❌ Tag a group member, not the bot. 😄')
        }
        const fresh = { x: ctx.sender, o: opponent, board: Array(9).fill(null), turn: 'X' }
        tttGames.set(ctx.jid, fresh)
        await ctx.reply(
          `┌─── ❖ *𝐓𝐈𝐂-𝐓𝐀𝐂-𝐓𝐎𝐄* ❖ ───┐\n│ ❌ @${digits(fresh.x)} vs ⭕ @${digits(fresh.o)}\n\n${tttBoardText(fresh)}\n\n◦ @${digits(fresh.x)} — you start! Send *${ctx.prefix}ttt <1-9>*`,
          { mentions: [fresh.x, fresh.o] }
        )
      },
    },
    {
      pattern: 'ship',
      fromMe: false,
      desc: 'fun love-match percentage for two people',
      usage: '.ship — tag two people, or tag one person to ship with yourself',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        const list = ctx.mentionedJids().filter((j, i, a) => a.indexOf(j) === i)
        let a = null
        let b = null
        if (list.length >= 2) {
          a = list[0]
          b = list[1]
        } else if (list.length === 1) {
          a = ctx.sender
          b = list[0]
          if (digits(a) === digits(b)) return ctx.reply('❌ Tag someone else to ship with. 😄')
        } else {
          return ctx.reply('❌ *Use:* .ship — tag two people.')
        }
        // Same pair gets the same score all day (seeded by pair + date).
        const day = new Date().toISOString().slice(0, 10)
        const seed = [digits(a), digits(b)].sort().join(':') + ':' + day
        let h = 0
        for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0
        const pct = h % 101
        const filled = Math.round(pct / 10)
        const bar = '💖'.repeat(filled) + '🤍'.repeat(10 - filled)
        const verdict =
          pct >= 80 ? 'Made for each other! 💍'
            : pct >= 60 ? 'Strong match! 🔥'
              : pct >= 40 ? 'There is a spark ✨'
                : pct >= 20 ? 'Just friends, probably 😅'
                  : 'Ouch. Run. 🏃'
        await ctx.reply(`💘 *SHIP*\n@${digits(a)} × @${digits(b)}\n${bar} *${pct}%*\n${verdict}`, {
          mentions: [a, b],
        })
      },
    },
  ],
}
