// ============================================================
// AHMED XMD — lib/i18n.js (TEST BUILD, owner order 2026-12-11)
// Per-number reply language. Commands stay English; bot replies
// and menu headings use the number's chosen language. Default
// English. Lightweight: one small JSON per language in lang/,
// loaded lazily on first use and cached (max 21 files, ~80 KB
// total on disk); a number only ever loads its own language
// plus the English fallback. Missing key -> English -> key
// name, never an empty reply or an error.
// ============================================================
'use strict'
const fs = require('fs')
const path = require('path')

const LANG_DIR = path.join(__dirname, '..', 'lang')

const LANGUAGES = [
  { code: 'en', name: 'English', native: 'English', aliases: ['english', 'eng'] },
  { code: 'ur', name: 'Urdu', native: 'اردو', aliases: ['urdu'] },
  { code: 'hi', name: 'Hindi', native: 'हिन्दी', aliases: ['hindi'] },
  { code: 'hinglish', name: 'Hinglish', native: 'Hinglish', aliases: ['hinglish', 'roman hindi', 'roman urdu', 'romanhindi', 'romanurdu'] },
  { code: 'ar', name: 'Arabic', native: 'العربية', aliases: ['arabic'] },
  { code: 'bn', name: 'Bengali', native: 'বাংলা', aliases: ['bengali', 'bangla'] },
  { code: 'id', name: 'Indonesian', native: 'Bahasa Indonesia', aliases: ['indonesian', 'bahasa'] },
  { code: 'es', name: 'Spanish', native: 'Español', aliases: ['spanish', 'espanol', 'español'] },
  { code: 'tr', name: 'Turkish', native: 'Türkçe', aliases: ['turkish', 'turkce', 'türkçe'] },
  { code: 'fr', name: 'French', native: 'Français', aliases: ['french', 'francais', 'français'] },
  { code: 'ru', name: 'Russian', native: 'Русский', aliases: ['russian'] },
  { code: 'ml', name: 'Malayalam', native: 'മലയാളം', aliases: ['malayalam'] },
  { code: 'zh', name: 'Chinese', native: '中文', aliases: ['chinese'] },
  { code: 'ha', name: 'Hausa', native: 'Hausa', aliases: ['hausa'] },
  { code: 'yo', name: 'Yoruba', native: 'Yorùbá', aliases: ['yoruba'] },
  { code: 'ig', name: 'Igbo', native: 'Igbo', aliases: ['igbo'] },
  // owner order 2026-12-17: user-requested languages (test-proven, now live)
  { code: 'ga', name: 'Irish', native: 'Gaeilge', aliases: ['irish', 'gaeilge'] },
  { code: 'ta', name: 'Tamil', native: 'தமிழ்', aliases: ['tamil'] },
  { code: 'sw', name: 'Swahili', native: 'Kiswahili', aliases: ['swahili', 'kiswahili'] },
  { code: 'pt', name: 'Portuguese', native: 'Português', aliases: ['portuguese', 'portugues', 'português', 'portugal'] },
  { code: 'sn', name: 'Shona', native: 'chiShona', aliases: ['shona', 'chishona'] },
]
const BY_CODE = new Map(LANGUAGES.map((l) => [l.code, l]))
const LOOKUP = new Map()
for (const l of LANGUAGES) {
  LOOKUP.set(l.code, l.code)
  LOOKUP.set(l.name.toLowerCase(), l.code)
  LOOKUP.set(l.native.toLowerCase(), l.code)
  for (const a of l.aliases) LOOKUP.set(a, l.code)
}

// Bounded lazy cache: at most one entry per known language.
const cache = new Map()
function load(code) {
  if (cache.has(code)) return cache.get(code)
  let data = {}
  try {
    data = JSON.parse(fs.readFileSync(path.join(LANG_DIR, `${code}.json`), 'utf8'))
    if (!data || typeof data !== 'object') data = {}
  } catch { data = {} }
  if (cache.size >= LANGUAGES.length) cache.clear()
  cache.set(code, data)
  return data
}

function normalize(code) {
  return BY_CODE.has(code) ? code : 'en'
}
function resolveLanguage(input) {
  const key = String(input || '').trim().toLowerCase().replace(/\s+/g, ' ')
  return LOOKUP.get(key) || null
}
function languageName(code) {
  const l = BY_CODE.get(normalize(code))
  return l.native === l.name ? l.name : `${l.name} (${l.native})`
}

// t(lang, key, vars) — vars replace {name} placeholders.
function t(lang, key, vars) {
  const code = normalize(lang)
  let s = load(code)[key]
  if (typeof s !== 'string' || !s) s = load('en')[key]
  if (typeof s !== 'string' || !s) s = key
  if (vars) {
    for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v))
  }
  return s
}
// Bound translator for a settings object / ctx.
function translator(settings) {
  const lang = normalize(settings && settings.language)
  return (key, vars) => t(lang, key, vars)
}

// ---- command descriptions (owner order 2026-12-11, TEST) ----
// lang-desc/<code>.json: pattern -> short description in that
// language. Only the chosen language's file loads (plus English
// fallback); a missing entry falls back to the English text the
// caller passes, never an empty line.
const DESC_DIR = path.join(__dirname, '..', 'lang-desc')
const descCache = new Map()
function loadDesc(code) {
  if (descCache.has(code)) return descCache.get(code)
  let data = {}
  try {
    data = JSON.parse(fs.readFileSync(path.join(DESC_DIR, `${code}.json`), 'utf8'))
    if (!data || typeof data !== 'object') data = {}
  } catch { data = {} }
  if (descCache.size >= LANGUAGES.length) descCache.clear()
  descCache.set(code, data)
  return data
}
function desc(lang, pattern, fallback) {
  const code = normalize(lang)
  const hit = loadDesc(code)[pattern]
  if (typeof hit === 'string' && hit.trim()) return hit
  const en = loadDesc('en')[pattern]
  if (typeof en === 'string' && en.trim()) return en
  return fallback || ''
}

// ---- common replies (owner order 2026-12-11, TEST) ----
// lang-replies/<code>.json: array aligned index-for-index with
// lang-replies/en.json (the exact English reply strings plugins
// send). translateReply maps an exact known reply to the chosen
// language and translates the *Use:* label in usage lines;
// anything unknown passes through untouched.
const REPLY_DIR = path.join(__dirname, '..', 'lang-replies')
const replyCache = new Map()
function loadReplies(code) {
  if (replyCache.has(code)) return replyCache.get(code)
  let data = []
  try {
    data = JSON.parse(fs.readFileSync(path.join(REPLY_DIR, `${code}.json`), 'utf8'))
    if (!Array.isArray(data)) data = []
  } catch { data = [] }
  if (replyCache.size >= LANGUAGES.length) replyCache.clear()
  replyCache.set(code, data)
  return data
}
// ---- panel phrases (owner order 2026-12-12, TEST) ----
// lang-panels/<code>.json: English panel phrase (xmdBox title,
// *Label:* label, common panel/reply sentence) -> translation.
// Applied at the reply boundary so EVERY command panel follows
// the number's language, both plugin systems. Only the chosen
// language's file loads. Values (numbers, names, links, command
// names) are never touched: URLs are split out first, single
// words only translate as labels/values, multi-word phrases
// translate anywhere with letter boundaries.
const PANEL_DIR = path.join(__dirname, '..', 'lang-panels')
const panelCache = new Map()
function loadPanels(code) {
  if (panelCache.has(code)) return panelCache.get(code)
  let data = {}
  try {
    data = JSON.parse(fs.readFileSync(path.join(PANEL_DIR, `${code}.json`), 'utf8'))
    if (!data || typeof data !== 'object' || Array.isArray(data)) data = {}
  } catch { data = {} }
  const keys = Object.keys(data)
    .filter((k) => typeof data[k] === 'string' && data[k].trim() && data[k] !== k)
    .sort((a, b) => b.length - a.length)
  const entry = { data, keys }
  if (panelCache.size >= LANGUAGES.length) panelCache.clear()
  panelCache.set(code, entry)
  return entry
}
const SC_REVERSE = { 'ᴀ': 'A', 'ʙ': 'B', 'ᴄ': 'C', 'ᴅ': 'D', 'ᴇ': 'E', 'ꜰ': 'F', 'ɢ': 'G', 'ʜ': 'H', 'ɪ': 'I', 'ᴊ': 'J', 'ᴋ': 'K', 'ʟ': 'L', 'ᴍ': 'M', 'ɴ': 'N', 'ᴏ': 'O', 'ᴘ': 'P', 'ǫ': 'Q', 'ʀ': 'R', 's': 'S', 'ᴛ': 'T', 'ᴜ': 'U', 'ᴠ': 'V', 'ᴡ': 'W', 'x': 'X', 'ʏ': 'Y', 'ᴢ': 'Z' }
function unsmallcaps(s) {
  return String(s).split('').map((c) => SC_REVERSE[c] || c).join('')
}
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
function translatePanels(code, text) {
  const { data, keys } = loadPanels(code)
  if (!keys.length) return text
  // whole-text exact phrase
  if (data[text]) return data[text]
  const multi = keys.filter((k) => k.includes(' '))
  const single = new Set(keys.filter((k) => !k.includes(' ')))
  const lines = text.split('\n').map((line) => {
    // xmdBox title line: ┌──── *sᴛᴀᴛᴜs ʀᴇᴘʟʏ* ────┐
    const tm = line.match(/^(┌─+ \*)(.+?)(\* ─+┐)$/)
    if (tm) {
      const plain = unsmallcaps(tm[2]).replace(/\*/g, '').trim()
      const bare = plain.replace(/^[^\p{L}]+/u, '').trim()
      // small-caps titles unsmallcap to ALL CAPS; panel keys may be
      // Title Case ("Welcome") — try case variants (2026-12-14).
      const titleCase = bare.toLowerCase().replace(/(^|[\s/-])\p{L}/gu, (c) => c.toUpperCase())
      const hit = data[plain] || data[bare] || data[titleCase] || data[bare.toLowerCase()]
      if (hit) return tm[1] + hit + tm[3]
      return line
    }
    // protect URLs
    const parts = line.split(/(https?:\/\/\S+)/g)
    return parts.map((part, i) => {
      if (i % 2 === 1) return part
      let out = part
      // *Label:* labels
      out = out.replace(/\*([A-Za-z][A-Za-z0-9 /&()'’.-]{0,40}):\*/g, (m, lab) => {
        const hit = data[lab.trim()]
        return hit ? `*${hit}:*` : m
      })
      // plain line-start labels: "Usage: .mode ..." / "Example: ..."
      out = out.replace(/^(\s*(?:│\s*◦?\s*)?)(Usage|Example|Note|Status|Name|Type|Size|Title|Group|Channel|Number|Reason|Result|Total|Members|Admins|Owner|Sender|Message|Description|Duration|Quality|Caption|Source|Query|Time|Date|Version|Prefix|Mode|Language|Access|Category|Commands|Uptime|Created|Score|Artist|Genre|File|Emoji|Text|Content|Reply|Answer|Creator|Story|Year|Episode|Episodes|Scope|Package|Failed|Removed|Sent|Blocked|Contacts|Bots|Repo|Fact|Truth|Dare|Advice|Subscribers|Presets|More|Only|Ignore|Demoted|Removing|Lookup for|Results for|Forward to|Status of|Set one|Applies to|Allowed codes|Members to remove|Admins skipped|Invite link|New link|Correct answer|Watch \/ download|Episodes so far|Episode links|Solid colours|Colour theme set|Theme set|Not found|Not available on this build|Group DP|Group name|Anti-Promote|Anti-Demote|Demote|Sudo numbers):/g,
        (m, pre, lab) => (data[lab] ? `${pre}${data[lab]}:` : m))
      // multi-word phrases anywhere (letter boundaries)
      for (const k of multi) {
        if (!out.includes(k)) continue
        out = out.replace(new RegExp(`(?<![A-Za-z])${escRe(k)}(?![A-Za-z])`, 'g'), data[k])
      }
      // whole line is one known phrase: "│ Goodbye!" (2026-12-14)
      const whole = out.match(/^(\s*(?:│\s*◦?\s*)?)(.+?)(\s*)$/)
      if (whole && data[whole[2]] && data[whole[2]] !== whole[2]) {
        return whole[1] + data[whole[2]] + whole[3]
      }
      // single words only as values: ":* ON", "*ON*", "— ON", end of line
      out = out.replace(/(:\*?\s*|\*\s*|—\s*)([A-Za-z][A-Za-z-]{1,20})(\*?\s*)$/, (m, pre, w, post) => {
        return single.has(w) ? pre + data[w] + post : m
      })
      out = out.replace(/\*([A-Za-z][A-Za-z-]{1,20})\*/g, (m, w) => (single.has(w) ? `*${data[w]}*` : m))
      return out
    }).join('')
  })
  return lines.join('\n')
}

function translateReply(lang, text) {
  const code = normalize(lang)
  if (code === 'en' || typeof text !== 'string' || !text) return text
  try {
    const en = loadReplies('en')
    const idx = en.indexOf(text)
    if (idx >= 0) {
      const hit = loadReplies(code)[idx]
      if (typeof hit === 'string' && hit.trim()) return hit
    }
    let out = translatePanels(code, text)
    const useLabel = t(code, 'use')
    if (useLabel && useLabel !== 'Use') {
      out = out.split('*Use:*').join(`*${useLabel}:*`)
    }
    return out
  } catch {}
  return text
}

// ---- direct-send boundary (owner order 2026-12-14, TEST) ----
// ctx.reply / main.js reply already translate, but ~113 direct
// conn.sendMessage sites (base plugins, plugins-xmd, groupevents
// welcome/goodbye, media captions) bypassed them and stayed
// English. Wrapping the socket's sendMessage once covers every
// direct text/caption send in both plugin systems. User-content
// relays use relayMessage (untouched); status/channel posts are
// the owner's own words, also untouched. Content object is
// cloned, never mutated (broadcast loops reuse one object).
// English numbers: translateReply returns text unchanged.
function wrapSocket(conn, getLang) {
  if (!conn || conn.__xmdI18nWrapped || typeof conn.sendMessage !== 'function') return conn
  const orig = conn.sendMessage.bind(conn)
  conn.sendMessage = (jid, content, options) => {
    try {
      const dest = String(jid || '')
      if (content && typeof content === 'object' && dest !== 'status@broadcast' && !dest.endsWith('@newsletter')) {
        const lang = typeof getLang === 'function' ? getLang() : getLang
        if (lang && normalize(lang) !== 'en') {
          let cloned = null
          for (const field of ['text', 'caption']) {
            if (typeof content[field] === 'string' && content[field]) {
              const out = translateReply(lang, content[field])
              if (out !== content[field]) {
                if (!cloned) cloned = { ...content }
                cloned[field] = out
              }
            }
          }
          if (cloned) return orig(jid, cloned, options)
        }
      }
    } catch {}
    return orig(jid, content, options)
  }
  conn.__xmdI18nWrapped = true
  return conn
}

module.exports = { LANGUAGES, normalize, resolveLanguage, languageName, t, translator, desc, translateReply, wrapSocket }
