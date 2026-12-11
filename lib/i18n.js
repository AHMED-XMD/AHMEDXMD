// ============================================================
// AHMED XMD — lib/i18n.js (TEST BUILD, owner order 2026-12-11)
// Per-number reply language. Commands stay English; bot replies
// and menu headings use the number's chosen language. Default
// English. Lightweight: one small JSON per language in lang/,
// loaded lazily on first use and cached (max 16 files, ~80 KB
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
    const useLabel = t(code, 'use')
    if (useLabel && useLabel !== 'Use') {
      return text.split('*Use:*').join(`*${useLabel}:*`)
    }
  } catch {}
  return text
}

module.exports = { LANGUAGES, normalize, resolveLanguage, languageName, t, translator, desc, translateReply }
