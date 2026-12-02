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
 * .fancy — TEST BUILD SWAP (2026-11-29): Toxic-MD's 44 fancy styles,
 * ported as data (full char maps, Toxic's lookup order: lowercase key
 * first, then the exact char, else the char passes through). This
 * REPLACES the previous 48-style Levanter set — including style 48
 * 'linksZone' (the math-italic font of the LINKS ZONE channel name);
 * see BUILD-REPORT.md. Numbering matches Toxic's UI: 1-44.
 */
const FANCY_STYLES = [
  { map: {"0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "a": "ค", "b": "๖", "c": "¢", "d": "໓", "e": "ē", "f": "f", "g": "ງ", "h": "h", "i": "i", "j": "ว", "k": "k", "l": "l", "m": "๓", "n": "ຖ", "o": "໐", "p": "p", "q": "๑", "r": "r", "s": "Ş", "t": "t", "u": "น", "v": "ง", "w": "ຟ", "x": "x", "y": "ฯ", "z": "ຊ", "A": "ค", "B": "๖", "C": "¢", "D": "໓", "E": "ē", "F": "f", "G": "ງ", "H": "h", "I": "i", "J": "ว", "K": "k", "L": "l", "M": "๓", "N": "ຖ", "O": "໐", "P": "p", "Q": "๑", "R": "r", "S": "Ş", "T": "t", "U": "น", "V": "ง", "W": "ຟ", "X": "x", "Y": "ฯ", "Z": "ຊ"} }, // 1
  { map: {"0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "a": "ą", "b": "ც", "c": "ƈ", "d": "ɖ", "e": "ɛ", "f": "ʄ", "g": "ɠ", "h": "ɧ", "i": "ı", "j": "ʝ", "k": "ƙ", "l": "Ɩ", "m": "ɱ", "n": "ŋ", "o": "ơ", "p": "℘", "q": "զ", "r": "ཞ", "s": "ʂ", "t": "ɬ", "u": "ų", "v": "۷", "w": "ῳ", "x": "ҳ", "y": "ყ", "z": "ʑ", "A": "ą", "B": "ც", "C": "ƈ", "D": "ɖ", "E": "ɛ", "F": "ʄ", "G": "ɠ", "H": "ɧ", "I": "ı", "J": "ʝ", "K": "ƙ", "L": "Ɩ", "M": "ɱ", "N": "ŋ", "O": "ơ", "P": "℘", "Q": "զ", "R": "ཞ", "S": "ʂ", "T": "ɬ", "U": "ų", "V": "۷", "W": "ῳ", "X": "ҳ", "Y": "ყ", "Z": "ʑ"} }, // 2
  { map: {"0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "a": "ﾑ", "b": "乃", "c": "ᄃ", "d": "り", "e": "乇", "f": "ｷ", "g": "ム", "h": "ん", "i": "ﾉ", "j": "ﾌ", "k": "ズ", "l": "ﾚ", "m": "ﾶ", "n": "刀", "o": "の", "p": "ｱ", "q": "ゐ", "r": "尺", "s": "丂", "t": "ｲ", "u": "ひ", "v": "√", "w": "W", "x": "ﾒ", "y": "ﾘ", "z": "乙", "A": "ﾑ", "B": "乃", "C": "ᄃ", "D": "り", "E": "乇", "F": "ｷ", "G": "ム", "H": "ん", "I": "ﾉ", "J": "ﾌ", "K": "ズ", "L": "ﾚ", "M": "ﾶ", "N": "刀", "O": "の", "P": "ｱ", "Q": "ゐ", "R": "尺", "S": "丂", "T": "ｲ", "U": "ひ", "V": "√", "W": "W", "X": "ﾒ", "Y": "ﾘ", "Z": "乙"} }, // 3
  { map: {"0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "a": "卂", "b": "乃", "c": "匚", "d": "ᗪ", "e": "乇", "f": "千", "g": "Ꮆ", "h": "卄", "i": "丨", "j": "ﾌ", "k": "Ҝ", "l": "ㄥ", "m": "爪", "n": "几", "o": "ㄖ", "p": "卩", "q": "Ɋ", "r": "尺", "s": "丂", "t": "ㄒ", "u": "ㄩ", "v": "ᐯ", "w": "山", "x": "乂", "y": "ㄚ", "z": "乙", "A": "卂", "B": "乃", "C": "匚", "D": "ᗪ", "E": "乇", "F": "千", "G": "Ꮆ", "H": "卄", "I": "丨", "J": "ﾌ", "K": "Ҝ", "L": "ㄥ", "M": "爪", "N": "几", "O": "ㄖ", "P": "卩", "Q": "Ɋ", "R": "尺", "S": "丂", "T": "ㄒ", "U": "ㄩ", "V": "ᐯ", "W": "山", "X": "乂", "Y": "ㄚ", "Z": "乙"} }, // 4
  { map: {"0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "a": "🄰", "b": "🄱", "c": "🄲", "d": "🄳", "e": "🄴", "f": "🄵", "g": "🄶", "h": "🄷", "i": "🄸", "j": "🄹", "k": "🄺", "l": "🄻", "m": "🄼", "n": "🄽", "o": "🄾", "p": "🄿", "q": "🅀", "r": "🅁", "s": "🅂", "t": "🅃", "u": "🅄", "v": "🅅", "w": "🅆", "x": "🅇", "y": "🅈", "z": "🅉", "A": "🄰", "B": "🄱", "C": "🄲", "D": "🄳", "E": "🄴", "F": "🄵", "G": "🄶", "H": "🄷", "I": "🄸", "J": "🄹", "K": "🄺", "L": "🄻", "M": "🄼", "N": "🄽", "O": "🄾", "P": "🄿", "Q": "🅀", "R": "🅁", "S": "🅂", "T": "🅃", "U": "🅄", "V": "🅅", "W": "🅆", "X": "🅇", "Y": "🅈", "Z": "🅉"} }, // 5
  { map: {"0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "a": "Ꮧ", "b": "Ᏸ", "c": "ፈ", "d": "Ꮄ", "e": "Ꮛ", "f": "Ꭶ", "g": "Ꮆ", "h": "Ꮒ", "i": "Ꭵ", "j": "Ꮰ", "k": "Ꮶ", "l": "Ꮭ", "m": "Ꮇ", "n": "Ꮑ", "o": "Ꭷ", "p": "Ꭾ", "q": "Ꭴ", "r": "Ꮢ", "s": "Ꮥ", "t": "Ꮦ", "u": "Ꮼ", "v": "Ꮙ", "w": "Ꮗ", "x": "ጀ", "y": "Ꭹ", "z": "ፚ", "A": "Ꮧ", "B": "Ᏸ", "C": "ፈ", "D": "Ꮄ", "E": "Ꮛ", "F": "Ꭶ", "G": "Ꮆ", "H": "Ꮒ", "I": "Ꭵ", "J": "Ꮰ", "K": "Ꮶ", "L": "Ꮭ", "M": "Ꮇ", "N": "Ꮑ", "O": "Ꭷ", "P": "Ꭾ", "Q": "Ꭴ", "R": "Ꮢ", "S": "Ꮥ", "T": "Ꮦ", "U": "Ꮼ", "V": "Ꮙ", "W": "Ꮗ", "X": "ጀ", "Y": "Ꭹ", "Z": "ፚ"} }, // 6
  { map: {"0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "a": "ᗩ", "b": "ᗷ", "c": "ᑕ", "d": "ᗪ", "e": "E", "f": "ᖴ", "g": "G", "h": "ᕼ", "i": "I", "j": "ᒍ", "k": "K", "l": "ᒪ", "m": "ᗰ", "n": "ᑎ", "o": "O", "p": "ᑭ", "q": "ᑫ", "r": "ᖇ", "s": "ᔕ", "t": "T", "u": "ᑌ", "v": "ᐯ", "w": "ᗯ", "x": "᙭", "y": "Y", "z": "ᘔ", "A": "ᗩ", "B": "ᗷ", "C": "ᑕ", "D": "ᗪ", "E": "E", "F": "ᖴ", "G": "G", "H": "ᕼ", "I": "I", "J": "ᒍ", "K": "K", "L": "ᒪ", "M": "ᗰ", "N": "ᑎ", "O": "O", "P": "ᑭ", "Q": "ᑫ", "R": "ᖇ", "S": "ᔕ", "T": "T", "U": "ᑌ", "V": "ᐯ", "W": "ᗯ", "X": "᙭", "Y": "Y", "Z": "ᘔ"} }, // 7
  { map: {"0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "a": "ǟ", "b": "ɮ", "c": "ƈ", "d": "ɖ", "e": "ɛ", "f": "ʄ", "g": "ɢ", "h": "ɦ", "i": "ɨ", "j": "ʝ", "k": "ӄ", "l": "ʟ", "m": "ʍ", "n": "ռ", "o": "օ", "p": "ք", "q": "զ", "r": "ʀ", "s": "ֆ", "t": "ȶ", "u": "ʊ", "v": "ʋ", "w": "ա", "x": "Ӽ", "y": "ʏ", "z": "ʐ", "A": "ǟ", "B": "ɮ", "C": "ƈ", "D": "ɖ", "E": "ɛ", "F": "ʄ", "G": "ɢ", "H": "ɦ", "I": "ɨ", "J": "ʝ", "K": "ӄ", "L": "ʟ", "M": "ʍ", "N": "ռ", "O": "օ", "P": "ք", "Q": "զ", "R": "ʀ", "S": "ֆ", "T": "ȶ", "U": "ʊ", "V": "ʋ", "W": "ա", "X": "Ӽ", "Y": "ʏ", "Z": "ʐ"} }, // 8
  { map: {"0": "𝟶", "1": "𝟷", "2": "𝟸", "3": "𝟹", "4": "𝟺", "5": "𝟻", "6": "𝟼", "7": "𝟽", "8": "𝟾", "9": "𝟿", "a": "𝚊", "b": "𝚋", "c": "𝚌", "d": "𝚍", "e": "𝚎", "f": "𝚏", "g": "𝚐", "h": "𝚑", "i": "𝚒", "j": "𝚓", "k": "𝚔", "l": "𝚕", "m": "𝚖", "n": "𝚗", "o": "𝚘", "p": "𝚙", "q": "𝚚", "r": "𝚛", "s": "𝚜", "t": "𝚝", "u": "𝚞", "v": "𝚟", "w": "𝚠", "x": "𝚡", "y": "𝚢", "z": "𝚣", "A": "𝙰", "B": "𝙱", "C": "𝙲", "D": "𝙳", "E": "𝙴", "F": "𝙵", "G": "𝙶", "H": "𝙷", "I": "𝙸", "J": "𝙹", "K": "𝙺", "L": "𝙻", "M": "𝙼", "N": "𝙽", "O": "𝙾", "P": "𝙿", "Q": "𝚀", "R": "𝚁", "S": "𝚂", "T": "𝚃", "U": "𝚄", "V": "𝚅", "W": "𝚆", "X": "𝚇", "Y": "𝚈", "Z": "𝚉"} }, // 9
  { map: {"0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "a": "𝙖", "b": "𝙗", "c": "𝙘", "d": "𝙙", "e": "𝙚", "f": "𝙛", "g": "𝙜", "h": "𝙝", "i": "𝙞", "j": "𝙟", "k": "𝙠", "l": "𝙡", "m": "𝙢", "n": "𝙣", "o": "𝙤", "p": "𝙥", "q": "𝙦", "r": "𝙧", "s": "𝙨", "t": "𝙩", "u": "𝙪", "v": "𝙫", "w": "𝙬", "x": "𝙭", "y": "𝙮", "z": "𝙯", "A": "𝘼", "B": "𝘽", "C": "𝘾", "D": "𝘿", "E": "𝙀", "F": "𝙁", "G": "𝙂", "H": "𝙃", "I": "𝙄", "J": "𝙅", "K": "𝙆", "L": "𝙇", "M": "𝙈", "N": "𝙉", "O": "𝙊", "P": "𝙋", "Q": "𝙌", "R": "𝙍", "S": "𝙎", "T": "𝙏", "U": "𝙐", "V": "𝙑", "W": "𝙒", "X": "𝙓", "Y": "𝙔", "Z": "𝙕"} }, // 10
  { map: {"0": "𝟎", "1": "𝟏", "2": "𝟐", "3": "𝟑", "4": "𝟒", "5": "𝟓", "6": "𝟔", "7": "𝟕", "8": "𝟖", "9": "𝟗", "a": "𝐚", "b": "𝐛", "c": "𝐜", "d": "𝐝", "e": "𝐞", "f": "𝐟", "g": "𝐠", "h": "𝐡", "i": "𝐢", "j": "𝐣", "k": "𝐤", "l": "𝐥", "m": "𝐦", "n": "𝐧", "o": "𝐨", "p": "𝐩", "q": "𝐪", "r": "𝐫", "s": "𝐬", "t": "𝐭", "u": "𝐮", "v": "𝐯", "w": "𝐰", "x": "𝐱", "y": "𝐲", "z": "𝐳", "A": "𝐀", "B": "𝐁", "C": "𝐂", "D": "𝐃", "E": "𝐄", "F": "𝐅", "G": "𝐆", "H": "𝐇", "I": "𝐈", "J": "𝐉", "K": "𝐊", "L": "𝐋", "M": "𝐌", "N": "𝐍", "O": "𝐎", "P": "𝐏", "Q": "𝐐", "R": "𝐑", "S": "𝐒", "T": "𝐓", "U": "𝐔", "V": "𝐕", "W": "𝐖", "X": "𝐗", "Y": "𝐘", "Z": "𝐙"} }, // 11
  { map: {"0": "𝟬", "1": "𝟭", "2": "𝟮", "3": "𝟯", "4": "𝟰", "5": "𝟱", "6": "𝟲", "7": "𝟳", "8": "𝟴", "9": "𝟵", "a": "𝗮", "b": "𝗯", "c": "𝗰", "d": "𝗱", "e": "𝗲", "f": "𝗳", "g": "𝗴", "h": "𝗵", "i": "𝗶", "j": "𝗷", "k": "𝗸", "l": "𝗹", "m": "𝗺", "n": "𝗻", "o": "𝗼", "p": "𝗽", "q": "𝗾", "r": "𝗿", "s": "𝘀", "t": "𝘁", "u": "𝘂", "v": "𝘃", "w": "𝘄", "x": "𝘅", "y": "𝘆", "z": "𝘇", "A": "𝗔", "B": "𝗕", "C": "𝗖", "D": "𝗗", "E": "𝗘", "F": "𝗙", "G": "𝗚", "H": "𝗛", "I": "𝗜", "J": "𝗝", "K": "𝗞", "L": "𝗟", "M": "𝗠", "N": "𝗡", "O": "𝗢", "P": "𝗣", "Q": "𝗤", "R": "𝗥", "S": "𝗦", "T": "𝗧", "U": "𝗨", "V": "𝗩", "W": "𝗪", "X": "𝗫", "Y": "𝗬", "Z": "𝗭"} }, // 12
  { map: {"0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "a": "𝘢", "b": "𝘣", "c": "𝘤", "d": "𝘥", "e": "𝘦", "f": "𝘧", "g": "𝘨", "h": "𝘩", "i": "𝘪", "j": "𝘫", "k": "𝘬", "l": "𝘭", "m": "𝘮", "n": "𝘯", "o": "𝘰", "p": "𝘱", "q": "𝘲", "r": "𝘳", "s": "𝘴", "t": "𝘵", "u": "𝘶", "v": "𝘷", "w": "𝘸", "x": "𝘹", "y": "𝘺", "z": "𝘻", "A": "𝘈", "B": "𝘉", "C": "𝘊", "D": "𝘋", "E": "𝘌", "F": "𝘍", "G": "𝘎", "H": "𝘏", "I": "𝘐", "J": "𝘑", "K": "𝘒", "L": "𝘓", "M": "𝘔", "N": "𝘕", "O": "𝘖", "P": "𝘗", "Q": "𝘘", "R": "𝘙", "S": "𝘚", "T": "𝘛", "U": "𝘜", "V": "𝘝", "W": "𝘞", "X": "𝘟", "Y": "𝘠", "Z": "𝘡"} }, // 13
  { map: {"0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "a": "α", "b": "Ⴆ", "c": "ƈ", "d": "ԃ", "e": "ҽ", "f": "ϝ", "g": "ɠ", "h": "ԋ", "i": "ι", "j": "ʝ", "k": "ƙ", "l": "ʅ", "m": "ɱ", "n": "ɳ", "o": "σ", "p": "ρ", "q": "ϙ", "r": "ɾ", "s": "ʂ", "t": "ƚ", "u": "υ", "v": "ʋ", "w": "ɯ", "x": "x", "y": "ყ", "z": "ȥ", "A": "A", "B": "B", "C": "C", "D": "D", "E": "E", "F": "F", "G": "G", "H": "H", "I": "I", "J": "J", "K": "K", "L": "L", "M": "M", "N": "N", "O": "O", "P": "P", "Q": "Q", "R": "R", "S": "S", "T": "T", "U": "U", "V": "V", "W": "W", "X": "X", "Y": "Y", "Z": "Z"} }, // 14
  { map: {"0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "a": "₳", "b": "฿", "c": "₵", "d": "Đ", "e": "Ɇ", "f": "₣", "g": "₲", "h": "Ⱨ", "i": "ł", "j": "J", "k": "₭", "l": "Ⱡ", "m": "₥", "n": "₦", "o": "Ø", "p": "₱", "q": "Q", "r": "Ɽ", "s": "₴", "t": "₮", "u": "Ʉ", "v": "V", "w": "₩", "x": "Ӿ", "y": "Ɏ", "z": "Ⱬ", "A": "₳", "B": "฿", "C": "₵", "D": "Đ", "E": "Ɇ", "F": "₣", "G": "₲", "H": "Ⱨ", "I": "ł", "J": "J", "K": "₭", "L": "Ⱡ", "M": "₥", "N": "₦", "O": "Ø", "P": "₱", "Q": "Q", "R": "Ɽ", "S": "₴", "T": "₮", "U": "Ʉ", "V": "V", "W": "₩", "X": "Ӿ", "Y": "Ɏ", "Z": "Ⱬ"} }, // 15
  { map: {"0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "a": "å", "b": "ß", "c": "¢", "d": "Ð", "e": "ê", "f": "£", "g": "g", "h": "h", "i": "ï", "j": "j", "k": "k", "l": "l", "m": "m", "n": "ñ", "o": "ð", "p": "þ", "q": "q", "r": "r", "s": "§", "t": "†", "u": "µ", "v": "v", "w": "w", "x": "x", "y": "¥", "z": "z", "A": "Ä", "B": "ß", "C": "Ç", "D": "Ð", "E": "È", "F": "£", "G": "G", "H": "H", "I": "Ì", "J": "J", "K": "K", "L": "L", "M": "M", "N": "ñ", "O": "Ö", "P": "þ", "Q": "Q", "R": "R", "S": "§", "T": "†", "U": "Ú", "V": "V", "W": "W", "X": "×", "Y": "¥", "Z": "Z"} }, // 16
  { map: {"0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "a": "α", "b": "в", "c": "¢", "d": "∂", "e": "є", "f": "ƒ", "g": "g", "h": "н", "i": "ι", "j": "נ", "k": "к", "l": "ℓ", "m": "м", "n": "η", "o": "σ", "p": "ρ", "q": "q", "r": "я", "s": "ѕ", "t": "т", "u": "υ", "v": "ν", "w": "ω", "x": "χ", "y": "у", "z": "z", "A": "α", "B": "в", "C": "¢", "D": "∂", "E": "є", "F": "ƒ", "G": "g", "H": "н", "I": "ι", "J": "נ", "K": "к", "L": "ℓ", "M": "м", "N": "η", "O": "σ", "P": "ρ", "Q": "q", "R": "я", "S": "ѕ", "T": "т", "U": "υ", "V": "ν", "W": "ω", "X": "χ", "Y": "у", "Z": "z"} }, // 17
  { map: {"0": "⊘", "1": "𝟙", "2": "ϩ", "3": "Ӡ", "4": "५", "5": "Ƽ", "6": "Ϭ", "7": "7", "8": "𝟠", "9": "९", "a": "ą", "b": "ҍ", "c": "ç", "d": "ժ", "e": "ҽ", "f": "ƒ", "g": "ց", "h": "հ", "i": "ì", "j": "ʝ", "k": "ҟ", "l": "Ӏ", "m": "ʍ", "n": "ղ", "o": "օ", "p": "ք", "q": "զ", "r": "ɾ", "s": "ʂ", "t": "է", "u": "մ", "v": "ѵ", "w": "ա", "x": "×", "y": "վ", "z": "Հ", "A": "Ⱥ", "B": "β", "C": "↻", "D": "Ꭰ", "E": "Ɛ", "F": "Ƒ", "G": "Ɠ", "H": "Ƕ", "I": "į", "J": "ل", "K": "Ҡ", "L": "Ꝉ", "M": "Ɱ", "N": "ហ", "O": "ට", "P": "φ", "Q": "Ҩ", "R": "འ", "S": "Ϛ", "T": "Ͳ", "U": "Ա", "V": "Ỽ", "W": "చ", "X": "ჯ", "Y": "Ӌ", "Z": "ɀ"} }, // 18
  { map: {"0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "a": "Λ", "b": "B", "c": "ᄃ", "d": "D", "e": "Σ", "f": "F", "g": "G", "h": "Ή", "i": "I", "j": "J", "k": "K", "l": "ᄂ", "m": "M", "n": "П", "o": "Ө", "p": "P", "q": "Q", "r": "Я", "s": "Ƨ", "t": "Ƭ", "u": "Ц", "v": "V", "w": "Щ", "x": "X", "y": "Y", "z": "Z", "A": "Λ", "B": "B", "C": "ᄃ", "D": "D", "E": "Σ", "F": "F", "G": "G", "H": "Ή", "I": "I", "J": "J", "K": "K", "L": "ᄂ", "M": "M", "N": "П", "O": "Ө", "P": "P", "Q": "Q", "R": "Я", "S": "Ƨ", "T": "Ƭ", "U": "Ц", "V": "V", "W": "Щ", "X": "X", "Y": "Y", "Z": "Z"} }, // 19
  { map: {"0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉", "a": "ₐ", "b": "b", "c": "c", "d": "d", "e": "ₑ", "f": "f", "g": "g", "h": "ₕ", "i": "ᵢ", "j": "ⱼ", "k": "ₖ", "l": "ˡ", "m": "ᵐ", "n": "ⁿ", "o": "ₒ", "p": "ᵖ", "q": "q", "r": "ᵣ", "s": "ₛ", "t": "ₜ", "u": "ᵤ", "v": "ᵥ", "w": "w", "x": "ₓ", "y": "y", "z": "z", "A": "ₐ", "B": "B", "C": "C", "D": "D", "E": "ₑ", "F": "F", "G": "G", "H": "ₕ", "I": "ᵢ", "J": "ⱼ", "K": "ₖ", "L": "ˡ", "M": "ᵐ", "N": "ⁿ", "O": "ₒ", "P": "ᵖ", "Q": "Q", "R": "ᵣ", "S": "ₛ", "T": "ₜ", "U": "ᵤ", "V": "ᵥ", "W": "W", "X": "ₓ", "Y": "Y", "Z": "Z"} }, // 20
  { map: {"0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "a": "ᵃ", "b": "ᵇ", "c": "ᶜ", "d": "ᵈ", "e": "ᵉ", "f": "ᶠ", "g": "ᵍ", "h": "ʰ", "i": "ⁱ", "j": "ʲ", "k": "ᵏ", "l": "ˡ", "m": "ᵐ", "n": "ⁿ", "o": "ᵒ", "p": "ᵖ", "q": "q", "r": "ʳ", "s": "ˢ", "t": "ᵗ", "u": "ᵘ", "v": "ᵛ", "w": "ʷ", "x": "ˣ", "y": "ʸ", "z": "ᶻ", "A": "ᴬ", "B": "ᴮ", "C": "ᶜ", "D": "ᴰ", "E": "ᴱ", "F": "ᶠ", "G": "ᴳ", "H": "ᴴ", "I": "ᴵ", "J": "ᴶ", "K": "ᴷ", "L": "ᴸ", "M": "ᴹ", "N": "ᴺ", "O": "ᴼ", "P": "ᴾ", "Q": "Q", "R": "ᴿ", "S": "ˢ", "T": "ᵀ", "U": "ᵁ", "V": "ⱽ", "W": "ᵂ", "X": "ˣ", "Y": "ʸ", "Z": "ᶻ"} }, // 21
  { map: {"0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "a": "ค", "b": "๒", "c": "ς", "d": "๔", "e": "є", "f": "Ŧ", "g": "ﻮ", "h": "ђ", "i": "เ", "j": "ן", "k": "к", "l": "ɭ", "m": "๓", "n": "ภ", "o": "๏", "p": "ק", "q": "ợ", "r": "г", "s": "ร", "t": "Շ", "u": "ย", "v": "ש", "w": "ฬ", "x": "א", "y": "ץ", "z": "չ", "A": "ค", "B": "๒", "C": "ς", "D": "๔", "E": "є", "F": "Ŧ", "G": "ﻮ", "H": "ђ", "I": "เ", "J": "ן", "K": "к", "L": "ɭ", "M": "๓", "N": "ภ", "O": "๏", "P": "ק", "Q": "ợ", "R": "г", "S": "ร", "T": "Շ", "U": "ย", "V": "ש", "W": "ฬ", "X": "א", "Y": "ץ", "Z": "չ"} }, // 22
  { map: {"0": "𝟘", "1": "𝟙", "2": "𝟚", "3": "𝟛", "4": "𝟜", "5": "𝟝", "6": "𝟞", "7": "𝟟", "8": "𝟠", "9": "𝟡", "a": "𝕒", "b": "𝕓", "c": "𝕔", "d": "𝕕", "e": "𝕖", "f": "𝕗", "g": "𝕘", "h": "𝕙", "i": "𝕚", "j": "𝕛", "k": "𝕜", "l": "𝕝", "m": "𝕞", "n": "𝕟", "o": "𝕠", "p": "𝕡", "q": "𝕢", "r": "𝕣", "s": "𝕤", "t": "𝕥", "u": "𝕦", "v": "𝕧", "w": "𝕨", "x": "𝕩", "y": "𝕪", "z": "𝕫", "A": "𝔸", "B": "𝔹", "C": "ℂ", "D": "𝔻", "E": "𝔼", "F": "𝔽", "G": "𝔾", "H": "ℍ", "I": "𝕀", "J": "𝕁", "K": "𝕂", "L": "𝕃", "M": "𝕄", "N": "ℕ", "O": "𝕆", "P": "ℙ", "Q": "ℚ", "R": "ℝ", "S": "𝕊", "T": "𝕋", "U": "𝕌", "V": "𝕍", "W": "𝕎", "X": "𝕏", "Y": "𝕐", "Z": "ℤ"} }, // 23
  { map: {"0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "a": "𝖆", "b": "𝖇", "c": "𝖈", "d": "𝖉", "e": "𝖊", "f": "𝖋", "g": "𝖌", "h": "𝖍", "i": "𝖎", "j": "𝖏", "k": "𝖐", "l": "𝖑", "m": "𝖒", "n": "𝖓", "o": "𝖔", "p": "𝖕", "q": "𝖖", "r": "𝖗", "s": "𝖘", "t": "𝖙", "u": "𝖚", "v": "𝖛", "w": "𝖜", "x": "𝖝", "y": "𝖞", "z": "𝖟", "A": "𝕬", "B": "𝕭", "C": "𝕮", "D": "𝕯", "E": "𝕰", "F": "𝕱", "G": "𝕲", "H": "𝕳", "I": "𝕴", "J": "𝕵", "K": "𝕶", "L": "𝕷", "M": "𝕸", "N": "𝕹", "O": "𝕺", "P": "𝕻", "Q": "𝕼", "R": "𝕽", "S": "𝕾", "T": "𝕿", "U": "𝖀", "V": "𝖁", "W": "𝖂", "X": "𝖃", "Y": "𝖄", "Z": "𝖅"} }, // 24
  { map: {"q": "🆀", "w": "🆆", "e": "🅴", "r": "🆁", "t": "🆃", "y": "🆈", "u": "🆄", "i": "🅸", "o": "🅾", "p": "🅿", "a": "🅰", "s": "🆂", "d": "🅳", "f": "🅵", "g": "🅶", "h": "🅷", "j": "🅹", "k": "🅺", "l": "🅻", "z": "🆉", "x": "🆇", "c": "🅲", "v": "🆅", "b": "🅱", "n": "🅽", "m": "🅼"} }, // 25
  { map: {"0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9", "a": "𝓪", "b": "𝓫", "c": "𝓬", "d": "𝓭", "e": "𝓮", "f": "𝓯", "g": "𝓰", "h": "𝓱", "i": "𝓲", "j": "𝓳", "k": "𝓴", "l": "𝓵", "m": "𝓶", "n": "𝓷", "o": "𝓸", "p": "𝓹", "q": "𝓺", "r": "𝓻", "s": "𝓼", "t": "𝓽", "u": "𝓾", "v": "𝓿", "w": "𝔀", "x": "𝔁", "y": "𝔂", "z": "𝔃", "A": "𝓐", "B": "𝓑", "C": "𝓒", "D": "𝓓", "E": "𝓔", "F": "𝓕", "G": "𝓖", "H": "𝓗", "I": "𝓘", "J": "𝓙", "K": "𝓚", "L": "𝓛", "M": "𝓜", "N": "𝓝", "O": "𝓞", "P": "𝓟", "Q": "𝓠", "R": "𝓡", "S": "𝓢", "T": "𝓣", "U": "𝓤", "V": "𝓥", "W": "𝓦", "X": "𝓧", "Y": "𝓨", "Z": "𝓩"} }, // 26
  { map: {"a": "𝔞", "b": "𝔟", "c": "𝔠", "d": "𝔡", "e": "𝔢", "f": "𝔣", "g": "𝔤", "h": "𝔥", "i": "𝔦", "j": "𝔧", "k": "𝔨", "l": "𝔩", "m": "𝔪", "n": "𝔫", "o": "𝔬", "p": "𝔭", "q": "𝔮", "r": "𝔯", "s": "𝔰", "t": "𝔱", "u": "𝔲", "v": "𝔳", "w": "𝔴", "x": "𝔵", "y": "𝔶", "z": "𝔷", "A": "𝔄", "B": "𝔅", "C": "ℭ", "D": "𝔇", "E": "𝔈", "F": "𝔉", "G": "𝔊", "H": "ℌ", "I": "ℑ", "J": "𝔍", "K": "𝔎", "L": "𝔏", "M": "𝔐", "N": "𝔑", "O": "𝔒", "P": "𝔓", "Q": "𝔔", "R": "ℜ", "S": "𝔖", "T": "𝔗", "U": "𝔘", "V": "𝔙", "W": "𝔚", "X": "𝔛", "Y": "𝔜", "Z": "ℨ"} }, // 27
  { map: {"`": "`", "1": "１", "2": "２", "3": "３", "4": "４", "5": "５", "6": "６", "7": "７", "8": "８", "9": "９", "0": "０", "-": "－", ":": "：", "~": "~", "!": "！", "@": "＠", "#": "＃", "$": "＄", "%": "％", "^": "^", "&": "＆", "*": "＊", "(": "（", ")": "）", "_": "_", "+": "＋", "q": "ｑ", "w": "ｗ", "e": "ｅ", "r": "ｒ", "t": "ｔ", "y": "ｙ", "u": "ｕ", "i": "ｉ", "o": "ｏ", "p": "ｐ", "[": "[", "]": "]", "\\": "\\", "Q": "Ｑ", "W": "Ｗ", "E": "Ｅ", "R": "Ｒ", "T": "Ｔ", "Y": "Ｙ", "U": "Ｕ", "I": "Ｉ", "O": "Ｏ", "P": "Ｐ", "{": "{", "}": "}", "|": "|", "a": "ａ", "s": "ｓ", "d": "ｄ", "f": "ｆ", "g": "ｇ", "h": "ｈ", "j": "ｊ", "k": "ｋ", "l": "ｌ", ";": "；", "'": "＇", "A": "Ａ", "S": "Ｓ", "D": "Ｄ", "F": "Ｆ", "G": "Ｇ", "H": "Ｈ", "J": "Ｊ", "K": "Ｋ", "L": "Ｌ", "\"": "\"", "z": "ｚ", "x": "ｘ", "c": "ｃ", "v": "ｖ", "b": "ｂ", "n": "ｎ", "m": "ｍ", ",": "，", ".": "．", "/": "／", "Z": "Ｚ", "X": "Ｘ", "C": "Ｃ", "V": "Ｖ", "B": "Ｂ", "N": "Ｎ", "M": "Ｍ", "<": "<", ">": ">", "?": "？"} }, // 28
  { map: {"a": "ᴀ", "b": "ʙ", "c": "ᴄ", "d": "ᴅ", "e": "ᴇ", "f": "ғ", "g": "ɢ", "h": "ʜ", "i": "ɪ", "j": "ᴊ", "k": "ᴋ", "l": "ʟ", "m": "ᴍ", "n": "ɴ", "o": "ᴏ", "p": "ᴘ", "q": "ǫ", "r": "ʀ", "s": "s", "t": "ᴛ", "u": "ᴜ", "v": "ᴠ", "w": "ᴡ", "x": "x", "y": "ʏ", "z": "ᴢ", "A": "ᴀ", "B": "ʙ", "C": "ᴄ", "D": "ᴅ", "E": "ᴇ", "F": "ғ", "G": "ɢ", "H": "ʜ", "I": "ɪ", "J": "ᴊ", "K": "ᴋ", "L": "ʟ", "M": "ᴍ", "N": "ɴ", "O": "ᴏ", "P": "ᴘ", "Q": "ǫ", "R": "ʀ", "S": "s", "T": "ᴛ", "U": "ᴜ", "V": "ᴠ", "W": "ᴡ", "X": "x", "Y": "ʏ", "Z": "ᴢ"} }, // 29
  { map: {"a": "𝒂", "b": "𝒃", "c": "𝒄", "d": "𝒅", "e": "𝒆", "f": "𝒇", "g": "𝒈", "h": "𝒉", "i": "𝒊", "j": "𝒋", "k": "𝒌", "l": "𝒍", "m": "𝒎", "n": "𝒏", "o": "𝒐", "p": "𝒑", "q": "𝒒", "r": "𝒓", "s": "𝒔", "t": "𝒕", "u": "𝒖", "v": "𝒗", "w": "𝒘", "x": "𝒙", "y": "𝒚", "z": "𝒛", "A": "𝐴", "B": "𝐵", "C": "𝐶", "D": "𝐷", "E": "𝐸", "F": "𝐹", "G": "𝐺", "H": "𝐻", "I": "𝐼", "J": "𝐽", "K": "𝐾", "L": "𝐿", "M": "𝑀", "N": "𝑁", "O": "𝑂", "P": "𝑃", "Q": "𝑄", "R": "𝑅", "S": "𝑆", "T": "𝑇", "U": "𝑈", "V": "𝑉", "W": "𝑊", "X": "𝑋", "Y": "𝑌", "Z": "𝑍"} }, // 30
  { map: {"a": "𝛥", "b": "𝐵", "c": "𝐶", "d": "𝐷", "e": "𝛯", "f": "𝐹", "g": "𝐺", "h": "𝛨", "i": "𝛪", "j": "𝐽", "k": "𝛫", "l": "𝐿", "m": "𝛭", "n": "𝛮", "o": "𝛩", "p": "𝛲", "q": "𝑄", "r": "𝑅", "s": "𝑆", "t": "𝑇", "u": "𝑈", "v": "𝛻", "w": "𝑊", "x": "𝛸", "y": "𝑌", "z": "𝛧", "A": "𝛥", "B": "𝐵", "C": "𝐶", "D": "𝐷", "E": "𝛯", "F": "𝐹", "G": "𝐺", "H": "𝛨", "I": "𝛪", "J": "𝐽", "K": "𝛫", "L": "𝐿", "M": "𝛭", "N": "𝛮", "O": "𝛩", "P": "𝛲", "Q": "𝑄", "R": "𝑅", "S": "𝑆", "T": "𝑇", "U": "𝑈", "V": "𝛻", "W": "𝑊", "X": "𝛸", "Y": "𝑌", "Z": "𝛧"} }, // 31
  { map: {"A": "𝚫", "B": "𝚩", "C": "𝐂", "D": "𝐃", "E": "𝚵", "F": "𝐅", "G": "𝐆", "H": "𝚮", "I": "𝚰", "J": "𝐉", "K": "𝐊", "L": "𝐋", "M": "𝚳", "N": "𝚴", "O": "𝚯", "P": "𝚸", "Q": "𝐐", "R": "𝚪", "S": "𝐒", "T": "𝚻", "U": "𝐔", "V": "𝛁", "W": "𝐖", "X": "𝚾", "Y": "𝐘", "Z": "𝚭", "a": "𝚫", "b": "𝚩", "c": "𝐂", "d": "𝐃", "e": "𝚵", "f": "𝐅", "g": "𝐆", "h": "𝚮", "i": "𝚰", "j": "𝐉", "k": "𝐊", "l": "𝐋", "m": "𝚳", "n": "𝚴", "o": "𝚯", "p": "𝚸", "q": "𝐐", "r": "𝚪", "s": "𝐒", "t": "𝚻", "u": "𝐔", "v": "𝛁", "w": "𝐖", "x": "𝚾", "y": "𝐘", "z": "𝚭"} }, // 32
  { map: {"A": "ꪖ", "B": "᥇", "C": "ᥴ", "D": "ᦔ", "E": "ꫀ", "F": "ᠻ", "G": "ᧁ", "H": "ꫝ", "I": "ﺃ", "J": "꠹", "K": "ᛕ", "L": "ꪶ", "M": "ꪑ", "N": "ꪀ", "O": "ꪮ", "P": "ᜣ", "Q": "ꪇ", "R": "᥅", "S": "ᦓ", "T": "ꪻ", "U": "ꪊ", "V": "ꪜ", "W": "᭙", "X": "᥊", "Y": "ꪗ", "Z": "ɀ", "a": "ꪖ", "b": "᥇", "c": "ᥴ", "d": "ᦔ", "e": "ꫀ", "f": "ᠻ", "g": "ᧁ", "h": "ꫝ", "i": "ﺃ", "j": "꠹", "k": "ᛕ", "l": "ꪶ", "m": "ꪑ", "n": "ꪀ", "o": "ꪮ", "p": "ᜣ", "q": "ꪇ", "r": "᥅", "s": "ᦓ", "t": "ꪻ", "u": "ꪊ", "v": "ꪜ", "w": "᭙", "x": "᥊", "y": "ꪗ", "z": "ɀ"} }, // 33
  { map: {"a": "ꪖ", "b": "᥇", "c": "ᥴ", "d": "ᦔ", "e": "ꫀ", "f": "ᠻ", "g": "ᧁ", "h": "ꫝ", "i": "ﺃ", "j": "꠹", "k": "ᛕ", "l": "ꪶ", "m": "ꪑ", "n": "ꪀ", "o": "ꪮ", "p": "ᜣ", "q": "ꪇ", "r": "᥅", "s": "ᦓ", "t": "ꪻ", "u": "ꪊ", "v": "ꪜ", "w": "᭙", "x": "᥊", "y": "ꪗ", "z": "ɀ", "A": "ꪖ", "B": "᥇", "C": "ᥴ", "D": "ᦔ", "E": "ꫀ", "F": "ᠻ", "G": "ᧁ", "H": "ꫝ", "I": "ﺃ", "J": "꠹", "K": "ᛕ", "L": "ꪶ", "M": "ꪑ", "N": "ꪀ", "O": "ꪮ", "P": "ᜣ", "Q": "ꪇ", "R": "᥅", "S": "ᦓ", "T": "ꪻ", "U": "ꪊ", "V": "ꪜ", "W": "᭙", "X": "᥊", "Y": "ꪗ", "Z": "ɀ"} }, // 34
  { map: {"a": "𝒶", "b": "𝒷", "c": "𝒸", "d": "𝒹", "e": "𝑒", "f": "𝒻", "g": "𝑔", "h": "𝒽", "i": "𝒾", "j": "𝒿", "k": "𝓀", "l": "𝓁", "m": "𝓂", "n": "𝓃", "o": "𝑜", "p": "𝓅", "q": "𝓆", "r": "𝓇", "s": "𝓈", "t": "𝓉", "u": "𝓊", "v": "𝓋", "w": "𝓌", "x": "𝓍", "y": "𝓎", "z": "𝓏", "A": "𝒜", "B": "𝐵", "C": "𝒞", "D": "𝒟", "E": "𝐸", "F": "𝐹", "G": "𝒢", "H": "𝐻", "I": "𝐼", "J": "𝒥", "K": "𝒦", "L": "𝐿", "M": "𝑀", "N": "𝒩", "O": "𝒪", "P": "𝒫", "Q": "𝒬", "R": "𝑅", "S": "𝒮", "T": "𝒯", "U": "𝒰", "V": "𝒱", "W": "𝒲", "X": "𝒳", "Y": "𝒴", "Z": "𝒵", "0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9"} }, // 35
  { map: {"a": "ａ", "b": "ｂ", "c": "ｃ", "d": "ｄ", "e": "ｅ", "f": "ｆ", "g": "ｇ", "h": "ｈ", "i": "ｉ", "j": "ｊ", "k": "ｋ", "l": "ｌ", "m": "ｍ", "n": "ｎ", "o": "ｏ", "p": "ｐ", "q": "ｑ", "r": "ｒ", "s": "ｓ", "t": "ｔ", "u": "ｕ", "v": "ｖ", "w": "ｗ", "x": "ｘ", "y": "ｙ", "z": "ｚ", "A": "Ａ", "B": "Ｂ", "C": "Ｃ", "D": "Ｄ", "E": "Ｅ", "F": "Ｆ", "G": "Ｇ", "H": "Ｈ", "I": "Ｉ", "J": "Ｊ", "K": "Ｋ", "L": "Ｌ", "M": "Ｍ", "N": "Ｎ", "O": "Ｏ", "P": "Ｐ", "Q": "Ｑ", "R": "Ｒ", "S": "Ｓ", "T": "Ｔ", "U": "Ｕ", "V": "Ｖ", "W": "Ｗ", "X": "Ｘ", "Y": "Ｙ", "Z": "Ｚ", "0": "０", "1": "１", "2": "２", "3": "３", "4": "４", "5": "５", "6": "６", "7": "７", "8": "８", "9": "９"} }, // 36
  { map: {"a": "ꋬ", "b": "ꃳ", "c": "ꉔ", "d": "꒯", "e": "ꏂ", "f": "ꊰ", "g": "ꍌ", "h": "ꃅ", "i": "꒐", "j": "꒻", "k": "ꀘ", "l": "꒒", "m": "ꁒ", "n": "ꋊ", "o": "ꄲ", "p": "ꉣ", "q": "ꋠ", "r": "ꋪ", "s": "ꌚ", "t": "꓄", "u": "꒤", "v": "꒦", "w": "ꅐ", "x": "ꉧ", "y": "ꌦ", "z": "ꁴ", "A": "ꋬ", "B": "ꃳ", "C": "ꉔ", "D": "꒯", "E": "ꏂ", "F": "ꊰ", "G": "ꍌ", "H": "ꃅ", "I": "꒐", "J": "꒻", "K": "ꀘ", "L": "꒒", "M": "ꁒ", "N": "ꋊ", "O": "ꄲ", "P": "ꉣ", "Q": "ꋠ", "R": "ꋪ", "S": "ꌚ", "T": "꓄", "U": "꒤", "V": "꒦", "W": "ꅐ", "X": "ꉧ", "Y": "ꌦ", "Z": "ꁴ", "0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9"} }, // 37
  { map: {"a": "🇦", "b": "🇧", "c": "🇨", "d": "🇩", "e": "🇪", "f": "🇫", "g": "🇬", "h": "🇭", "i": "🇮", "j": "🇯", "k": "🇰", "l": "🇱", "m": "🇲", "n": "🇳", "o": "🇴", "p": "🇵", "q": "🇶", "r": "🇷", "s": "🇸", "t": "🇹", "u": "🇺", "v": "🇻", "w": "🇼", "x": "🇽", "y": "🇾", "z": "🇿", "A": "🇦", "B": "🇧", "C": "🇨", "D": "🇩", "E": "🇪", "F": "🇫", "G": "🇬", "H": "🇭", "I": "🇮", "J": "🇯", "K": "🇰", "L": "🇱", "M": "🇲", "N": "🇳", "O": "🇴", "P": "🇵", "Q": "🇶", "R": "🇷", "S": "🇸", "T": "🇹", "U": "🇺", "V": "🇻", "W": "🇼", "X": "🇽", "Y": "🇾", "Z": "🇿", "0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9"} }, // 38
  { map: {"a": "ᗩ", "b": "ᗷ", "c": "ᑢ", "d": "ᕲ", "e": "ᗴ", "f": "ᖴ", "g": "ᘜ", "h": "ᕼ", "i": "ᓰ", "j": "ᒚ", "k": "ᖽ", "l": "ᓬ", "m": "ᘻ", "n": "ᘉ", "o": "ᓍ", "p": "ᕵ", "q": "ᕴ", "r": "ᖇ", "s": "ᔕ", "t": "ᖶ", "u": "ᑘ", "v": "ᐯ", "w": "ᘺ", "x": "᙮", "y": "ᖻ", "z": "ᗱ", "A": "ᗩ", "B": "ᗷ", "C": "ᑢ", "D": "ᕲ", "E": "ᗴ", "F": "ᖴ", "G": "ᘜ", "H": "ᕼ", "I": "ᓰ", "J": "ᒚ", "K": "ᖽ", "L": "ᓬ", "M": "ᘻ", "N": "ᘉ", "O": "ᓍ", "P": "ᕵ", "Q": "ᕴ", "R": "ᖇ", "S": "ᔕ", "T": "ᖶ", "U": "ᑘ", "V": "ᐯ", "W": "ᘺ", "X": "᙮", "Y": "ᖻ", "Z": "ᗱ", "0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9"} }, // 39
  { map: {"a": "𝔞", "b": "𝔟", "c": "𝔠", "d": "𝔡", "e": "𝔢", "f": "𝔣", "g": "𝔤", "h": "𝔥", "i": "𝔦", "j": "𝔧", "k": "𝔨", "l": "𝔩", "m": "𝔪", "n": "𝔫", "o": "𝔬", "p": "𝔭", "q": "𝔮", "r": "𝔯", "s": "𝔰", "t": "𝔱", "u": "𝔲", "v": "𝔳", "w": "𝔴", "x": "𝔵", "y": "𝔶", "z": "𝔷", "A": "𝔄", "B": "𝔅", "C": "ℭ", "D": "𝔇", "E": "𝔈", "F": "𝔉", "G": "𝔊", "H": "ℌ", "I": "ℑ", "J": "𝔍", "K": "𝔎", "L": "𝔏", "M": "𝔐", "N": "𝔑", "O": "𝔒", "P": "𝔓", "Q": "𝔔", "R": "ℜ", "S": "𝔖", "T": "𝔗", "U": "𝔘", "V": "𝔙", "W": "𝔚", "X": "𝔛", "Y": "𝔜", "Z": "ℨ", "0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9"} }, // 40
  { map: {"a": "ą", "b": "ც", "c": "ƈ", "d": "ɖ", "e": "ɛ", "f": "ʄ", "g": "ɠ", "h": "ɧ", "i": "ı", "j": "ʝ", "k": "ƙ", "l": "Ɩ", "m": "ɱ", "n": "ŋ", "o": "ơ", "p": "℘", "q": "զ", "r": "ཞ", "s": "ʂ", "t": "ɬ", "u": "ų", "v": "۷", "w": "ῳ", "x": "ҳ", "y": "ყ", "z": "ʑ", "A": "Ą", "B": "Ცვ", "C": "Ƈ", "D": "Ɖ", "E": "Ɛ", "F": "ʄ", "G": "Ɠ", "H": "ɧ", "I": "İ", "J": "Ʝ", "K": "Ƙ", "L": "Ĺ", "M": "Ɱ", "N": "Ŋ", "O": "Ơ", "P": "Ƥ", "Q": "Զ", "R": "Ʀ", "S": "Ʂ", "T": "Ƭ", "U": "Ų", "V": "Ʋ", "W": "Ŵ", "X": "Ҳ", "Y": "Ყ", "Z": "ʑ", "0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9"} }, // 41
  { map: {"a": "Ⓐ", "b": "Ⓑ", "c": "Ⓒ", "d": "Ⓓ", "e": "Ⓔ", "f": "Ⓕ", "g": "Ⓖ", "h": "Ⓗ", "i": "Ⓘ", "j": "Ⓙ", "k": "Ⓚ", "l": "Ⓛ", "m": "Ⓜ", "n": "Ⓝ", "o": "Ⓞ", "p": "Ⓟ", "q": "Ⓠ", "r": "Ⓡ", "s": "Ⓢ", "t": "Ⓣ", "u": "Ⓤ", "v": "Ⓥ", "w": "Ⓦ", "x": "Ⓧ", "y": "Ⓨ", "z": "Ⓩ", "A": "Ⓐ", "B": "Ⓑ", "C": "Ⓒ", "D": "Ⓓ", "E": "Ⓔ", "F": "Ⓕ", "G": "Ⓖ", "H": "Ⓗ", "I": "Ⓘ", "J": "Ⓙ", "K": "Ⓚ", "L": "Ⓛ", "M": "Ⓜ", "N": "Ⓝ", "O": "Ⓞ", "P": "Ⓟ", "Q": "Ⓠ", "R": "Ⓡ", "S": "Ⓢ", "T": "Ⓣ", "U": "Ⓤ", "V": "Ⓥ", "W": "Ⓦ", "X": "Ⓧ", "Y": "Ⓨ", "Z": "Ⓩ", "0": "⓪", "1": "①", "2": "②", "3": "③", "4": "④", "5": "⑤", "6": "⑥", "7": "⑦", "8": "⑧", "9": "⑨"} }, // 42
  { map: {"a": "𝘢", "b": "𝘣", "c": "𝘤", "d": "𝘥", "e": "𝘦", "f": "𝘧", "g": "𝘨", "h": "𝘩", "i": "𝘪", "j": "𝘫", "k": "𝘬", "l": "𝘭", "m": "𝘮", "n": "𝘯", "o": "𝘰", "p": "𝘱", "q": "𝘲", "r": "𝘳", "s": "𝘴", "t": "𝘵", "u": "𝘶", "v": "𝘷", "w": "𝘸", "x": "𝘹", "y": "𝘺", "z": "𝘻", "A": "𝘼", "B": "𝘽", "C": "𝘾", "D": "𝘿", "E": "𝙀", "F": "𝙁", "G": "𝙂", "H": "𝙃", "I": "𝙄", "J": "𝙅", "K": "𝙆", "L": "𝙇", "M": "𝙈", "N": "𝙉", "O": "𝙊", "P": "𝙋", "Q": "𝙌", "R": "𝙍", "S": "𝙎", "T": "𝙏", "U": "𝙐", "V": "𝙑", "W": "𝙒", "X": "𝙓", "Y": "𝙔", "Z": "𝙕", "0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9"} }, // 43
  { map: {"a": "₳", "b": "฿", "c": "₵", "d": "Đ", "e": "Ɇ", "f": "₣", "g": "₲", "h": "Ⱨ", "i": "ł", "j": "J", "k": "₭", "l": "Ⱡ", "m": "₥", "n": "₦", "o": "Ø", "p": "₱", "q": "Q", "r": "Ɽ", "s": "₴", "t": "₮", "u": "Ʉ", "v": "V", "w": "₩", "x": "Ӿ", "y": "Ɏ", "z": "Ⱬ", "A": "₳", "B": "฿", "C": "₵", "D": "Đ", "E": "Ɇ", "F": "₣", "G": "₲", "H": "Ⱨ", "I": "ł", "J": "J", "K": "₭", "L": "Ⱡ", "M": "₥", "N": "₦", "O": "Ø", "P": "₱", "Q": "Q", "R": "Ɽ", "S": "₴", "T": "₮", "U": "Ʉ", "V": "V", "W": "₩", "X": "Ӿ", "Y": "Ɏ", "Z": "Ⱬ", "0": "0", "1": "1", "2": "2", "3": "3", "4": "4", "5": "5", "6": "6", "7": "7", "8": "8", "9": "9"} }, // 44
]

function fancyConvert(text, st) {
  if (st.map) {
    return [...String(text)].map((ch) => st.map[ch.toLowerCase()] || st.map[ch] || ch).join('')
  }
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
      pattern: 'advice',
      fromMe: false,
      desc: 'a random piece of advice',
      usage: '.advice',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        const ADVICES = [
          'Start before you feel ready.',
          'Done is better than perfect.',
          'Drink water and take a short walk.',
          'Say less, listen more.',
          'Save a little from everything you earn.',
          'If it takes two minutes, do it now.',
          'Be kind — everyone is fighting something.',
          'Focus on one thing at a time.',
          'Sleep is a superpower. Protect it.',
          'Ask questions; nobody knows everything.',
          'Small steps every day beat big plans someday.',
          'Your future self is watching — make them proud.',
        ]
        await ctx.reply(`💡 *Advice:* ${pick(ADVICES)}`)
      },
    },
    {
      pattern: 'angry',
      fromMe: false,
      desc: 'show someone you are angry. .angry @user',
      usage: 'Reply or tag: .angry',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        const targets = ctx.mentionedJids()
        if (targets.length) {
          const t = targets[0]
          return ctx.reply(`😡 I am *ANGRY* at @${t.split('@')[0]}! 💢`, { mentions: [t] })
        }
        return ctx.reply('😡 *I am ANGRY!* 💢')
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
        // .fancy <number> as a REPLY converts the quoted
        // text in that one style and sends it plain (ready to copy).
        if (/^\d+$/.test(text)) {
          const num = parseInt(text, 10)
          const quoted = (ctx.quotedText || '').trim()
          if (num >= 1 && num <= FANCY_STYLES.length && quoted) {
            return ctx.reply(fancyConvert(quoted, FANCY_STYLES[num - 1]))
          }
          return ctx.reply('❌ *Use:* reply to a message with .fancy <number> (1-44), or .fancy <text> to see all styles')
        }
        const lines = FANCY_STYLES.map((st, i) => `│ ${i + 1}. ${fancyConvert(text, st)}`)
        await ctx.reply(`┌──── *ꜰᴀɴᴄʏ* ────┐\n${lines.join('\n')}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`)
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
        await ctx.reply(`┌──── *sʟᴏᴛ* ────┐\n│ 🎰 ${roll.join(' ')} 🎰\n│ ${verdict}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`)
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
          const head = `┌──── *ᴛɪᴄ-ᴛᴀᴄ-ᴛᴏᴇ* ────┐\n│ ❌ @${digits(game.x)} vs ⭕ @${digits(game.o)}\n\n${tttBoardText(game)}\n`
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
          `┌──── *ᴛɪᴄ-ᴛᴀᴄ-ᴛᴏᴇ* ────┐\n│ ❌ @${digits(fresh.x)} vs ⭕ @${digits(fresh.o)}\n\n${tttBoardText(fresh)}\n\n◦ @${digits(fresh.x)} — you start! Send *${ctx.prefix}ttt <1-9>*`,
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
