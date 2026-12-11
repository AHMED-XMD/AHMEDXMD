// ============================================================
// AHMED XMD — lib/xmd-adapter.js
// ============================================================
'use strict'
// ============================================
// AHMED XMD PLUGIN ADAPTER
// Registers the AHMED XMD plugin set (plugins-xmd/, written for
// handler(sock, msg, args, ctx)) into this bot's xmd() registry.
// Each connected number gets an isolated session facade with its
// own settings (stored through lib/dbsession's file store), so a
// plugin always runs with its own session's socket + settings.
// ============================================
const fs = require('fs')
const path = require('path')
const { getContentType } = require('@whiskeysockets/baileys')
const { xmd, commands } = require('../xmd')
const config = require('../settings')
const store = require('./dbsession')
const { findLink } = require('./linkfind')
const { fetchLinkPreview, findFirstUrl } = require('./linkpreview')

const PLUGINS_DIR = path.join(__dirname, '..', 'plugins-xmd')
const GROUP_META_TTL_MS = 60 * 1000

// TEST BUILD (2026-11-29): chat-theme proto patch for .setwallpaper
// / .settheme (lib/chat-theme-patch.js). Applied once at load; the
// theme commands check its self-test status before acting and
// refuse honestly if the patch is not ready.
try {
  const themePatch = require('./chat-theme-patch')
  const themeRes = themePatch.applyChatThemePatch()
  console.log(`[xmd] chat-theme patch: ${themeRes.ready ? 'READY' : 'NOT READY'} (${themeRes.reason})`)
} catch (e) {
  console.error('[xmd] chat-theme patch failed to load:', e.message)
}

const digits = (s) => String(s || '').replace(/\D/g, '')

// ---------- message helpers (same semantics as the AHMED XMD engine) ----------
function unwrapMessage(msg) {
  let m = msg.message || {}
  for (let i = 0; i < 5; i++) {
    const t = getContentType(m)
    if (t === 'ephemeralMessage' || t === 'viewOnceMessage' || t === 'viewOnceMessageV2' || t === 'viewOnceMessageV2Extension' || t === 'viewOnceMessageV2Lid' || t === 'editedMessage') {
      m = m[t].message
    } else break
  }
  return m
}
function anyContextInfo(m) {
  return (
    m.extendedTextMessage?.contextInfo ||
    m.imageMessage?.contextInfo ||
    m.videoMessage?.contextInfo ||
    m.audioMessage?.contextInfo ||
    m.stickerMessage?.contextInfo ||
    m.documentMessage?.contextInfo ||
    null
  )
}
function extractText(m) {
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    ''
  )
}
function quotedMessage(m, fallbackJid) {
  const ctx = anyContextInfo(m)
  if (!ctx || !ctx.quotedMessage) return null
  return {
    key: { remoteJid: fallbackJid, id: ctx.stanzaId, participant: ctx.participant },
    message: ctx.quotedMessage,
  }
}

// ---------- per-number session facade ----------
function defaultSettings() {
  return {
    prefix: config.PREFIX || '.',
    mode: 'self', // owner order 2026-11-26: default PRIVATE (owner/sudo only); owner can switch with .mode
    botName: 'AHMED XMD',
    language: 'en', // owner order 2026-12-11 (TEST): per-number reply language, default English; .language changes it
    alwaysOnline: true, // owner order 2026-11-26: always-online is the ONE presence feature ON by default
    autoTyping: false,
    autoRecording: false,
    autoReact: false,
    autoReactEmoji: '❤️',
    autoReactScope: 'all', // 'all' | 'group' (groups only) | 'chat' (private chats only)
    autoStatusView: true, // default ON (owner order 2026-12-02: bot statuses seen karta rahe)
    autoStatusReact: false, // .statusreact (Batch-8 wiring 2026-12-05): per-number, read by the status handler in lib/xmd-features.js — the ONE source of truth (the old global config.AUTO_STATUS_REACT branch in main.js was removed)
    autoStatusSend: true,
    antideleteScope: 'off',
    antideleteDest: 'off', // owner order 2026-11-27: anti-delete OFF by default (was 'self'); .antidelete self/chat turns it on
    antideletePm: null, // per-scope override for private chats (null = follow antideleteDest)
    antideleteGc: null, // per-scope override for groups (null = follow antideleteDest)
    antieditScope: 'off',
    // .autojoin (owner order 2026-11-27, his old Levanter plugin):
    // default OFF; engine joins/requests groups from seen invite links.
    autojoin: false,
    // .addkeyword (owner order 2026-12-05): view-once trigger words,
    // set per number with .addkeyword; replying to a view-once with
    // one opens it into the owner's inbox (engine: vvKeywordTry in
    // lib/xmd-features.js). Empty = feature dormant.
    vvKeywords: [],
    banned: [],
    sudo: [],
    groups: {},
  }
}

const XMD_REGISTRY = new Map()
const XMD_LIST = []
const facades = new Map()
function getFacade(number) {
  const id = digits(number)
  if (facades.has(id)) return facades.get(id)
  const facade = {
    id,
    number: id,
    settings: defaultSettings(),
    groupCache: new Map(),
    sock: null,
    _loaded: false,
    _saveQueue: Promise.resolve(),
    _soonTimer: null,
    async load() {
      if (this._loaded) return
      this._loaded = true
      try {
        // AHMED X pre-deploy settings (ChatGPT recheck 2026-11-27):
        // picks a user made on the website before pairing are consumed
        // exactly once, here, before any feature reads this facade —
        // and they initialize the saved settings ONLY when no saved
        // file exists yet, so preferences later changed through
        // WhatsApp commands are never overwritten by a re-pair.
        const pending = await store.consumePendingSettings(id).catch(() => null)
        const picks = store.sanitizeDeploySettings(pending)
        let saved = await store.loadSettingsRow(id).catch(() => null)
        if (!saved) {
          // Pre-DB settings path — migrate forward on first read.
          saved = await store.getGitHubFile(`xmd-settings/${id}.json`)
          if (saved) store.saveSettingsRow(id, saved).catch(() => {})
        }
        if (!saved && Object.keys(picks).length) {
          saved = { ...defaultSettings(), ...picks }
          await store.saveSettingsRow(id, saved).catch(() => false)
          await store
            .saveGitHubFile(`xmd-settings/${id}.json`, saved, `initial settings ${id}`)
            .catch(() => {})
        }
        if (saved && typeof saved === 'object') {
          this.settings = { ...defaultSettings(), ...saved, groups: saved.groups || {} }
        }
      } catch {}
    },
    saveSettings() {
      const snapshot = JSON.parse(JSON.stringify(this.settings))
      this._saveQueue = this._saveQueue
        .then(async () => {
          // Durable store = Heroku Postgres (owner order 2026-12-02);
          // the old file path was a RAM stub that died on restart.
          const ok = await store.saveSettingsRow(id, snapshot).catch(() => false)
          if (!ok) await store.saveGitHubFile(`xmd-settings/${id}.json`, snapshot, `settings ${id}`).catch(() => {})
        })
        .catch(() => {})
      return this._saveQueue
    },
    saveSettingsSoon() {
      // Debounced save for high-frequency mutations (the .msgs
      // counter) — coalesces a burst into one Postgres write.
      if (this._soonTimer) return
      this._soonTimer = setTimeout(() => {
        this._soonTimer = null
        this.saveSettings()
      }, 5000)
      if (this._soonTimer.unref) this._soonTimer.unref()
    },
  }
  facade.registry = { map: XMD_REGISTRY, list: XMD_LIST }
  facade.startedAt = Date.now()
  facade.manager = { registry: facade.registry, sessions: facades }
  facades.set(id, facade)
  return facade
}

// Drop a number's in-RAM settings back to defaults (found
// 2026-12-05): wipeNumberData deletes the Postgres row and the
// GitHub settings file, but the cached facade kept the OLD
// settings in RAM — load() is a no-op once loaded, so a logout +
// re-pair inside one dyno lifetime quietly resurrected the wiped
// settings (the owner's test session kept its null prefix after
// a fresh login instead of returning to the default '.').
// Every wipe path (finalizeLogout, the xmdPair logged_out
// replacement, /force-reset) now calls this right after
// wipeNumberData, so a fresh pair really starts from defaults.
// The facade OBJECT is mutated in place — references held by the
// pipelines stay valid; _loaded=false makes the next load()
// re-read the (now empty) store, which keeps the defaults.
function resetFacade(number) {
  const id = digits(number)
  const facade = facades.get(id)
  if (!facade) return false
  facade.settings = defaultSettings()
  try { facade.groupCache.clear() } catch {}
  facade._loaded = false
  return true
}

// ---------- ctx builder ----------
async function buildCtx(conn, mek, m, h, facade) {
  const jid = h.from
  const isGroup = !!h.isGroup
  const sender = h.sender
  const fromMe = !!mek.key.fromMe
  const settings = facade.settings

  // owner: this engine's isOwner, the raw fromMe flag, or a sudo
  // number the owner trusted (.setsudo, digits compared).
  const sudoHit =
    Array.isArray(settings.sudo) && settings.sudo.some((s) => digits(s) === digits(h.senderPN || sender))
  const isOwner = !!h.isOwner || fromMe || sudoHit

  const replyPlain = (txt, extra = {}) => {
    if (typeof txt !== 'string' || !txt.trim()) return Promise.resolve()
    return conn.sendMessage(jid, { text: txt, ...extra }, { quoted: mek }).catch(() => {})
  }
  // EVERY reply goes out with the WhatsApp link preview attached
  // when its text carries a URL (owner order 2026-11-30: "sab jaga
  // laga do jahan channel ya group ka link bot say send hota hai" —
  // before this, only the 9 replyLink call sites got previews while
  // 700+ plain replies sent bare links). Preview build is cached
  // and never throws; any failure falls back to the plain send, so
  // a reply can never break or go silent over a preview.
  const reply = async (txt, extra = {}) => {
    if (typeof txt !== 'string' || !txt.trim()) return Promise.resolve()
    // i18n (owner order 2026-12-11, TEST): known common replies and
    // the *Use:* label follow the number's chosen language; unknown
    // text passes through untouched, English stays byte-identical.
    try { txt = require('./i18n').translateReply(settings.language, txt) } catch {}
    if (!extra.linkPreview) {
      const url = findFirstUrl(txt)
      if (url) {
        const preview = await fetchLinkPreview(url, conn.waUploadToServer).catch(() => null)
        if (preview) {
          const sent = await conn
            .sendMessage(jid, { text: txt, linkPreview: preview, ...extra }, { quoted: mek })
            .catch(() => null)
          if (sent) return sent
        }
      }
    }
    return replyPlain(txt, extra)
  }
  const replyLink = reply

  const getGroupMeta = async () => {
    if (!isGroup) return null
    const c = facade.groupCache.get(jid)
    if (c && Date.now() - c.at < GROUP_META_TTL_MS) return c.meta
    const meta = await conn.groupMetadata(jid).catch(() => null)
    if (meta) facade.groupCache.set(jid, { meta, at: Date.now() })
    return meta
  }
  const userPart = (x) => (x || '').split('@')[0].split(':')[0]
  const findParticipant = (meta, identities) => {
    if (!meta || !Array.isArray(meta.participants)) return null
    const wanted = new Set(identities.filter(Boolean).map(userPart))
    if (!wanted.size) return null
    return meta.participants.find((p) => wanted.has(userPart(p.id))) || null
  }
  const isAdminEntry = (p) => !!(p && (p.admin === 'admin' || p.admin === 'superadmin'))
  const checkAdmin = async (identities) => {
    if (isAdminEntry(findParticipant(await getGroupMeta(), identities))) return true
    const meta = await conn.groupMetadata(jid).catch(() => null)
    if (meta) facade.groupCache.set(jid, { meta, at: Date.now() })
    return isAdminEntry(findParticipant(meta, identities))
  }
  const senderIsAdmin = async () => {
    if (fromMe) return true
    return checkAdmin([sender, mek.key.participantAlt])
  }
  const botIsAdmin = async () => checkAdmin([conn.user?.id, conn.user?.lid])

  const mentionedJids = () => {
    const ci = anyContextInfo(unwrapMessage(mek))
    const list = [...(ci?.mentionedJid || [])]
    const q = quotedMessage(unwrapMessage(mek), jid)
    if (q?.key?.participant && !list.includes(q.key.participant)) list.push(q.key.participant)
    return list
  }

  const quotedMsg = quotedMessage(unwrapMessage(mek), jid)
  const quotedText = quotedMsg ? extractText(unwrapMessage(quotedMsg)) : ''
  const argsStr = typeof h.q === 'string' ? h.q : ''

  const groupSettings = () => {
    if (!settings.groups) settings.groups = {}
    if (!settings.groups[jid]) {
      settings.groups[jid] = { antilink: false, welcome: false, goodbye: false, pdm: false, antiviewonce: false }
    }
    return settings.groups[jid]
  }

  return {
    sock: conn,
    session: facade,
    manager: facade.manager,
    registry: facade.registry,
    logger: {
      error: (o) => console.error('[xmd]', o?.err || o?.message || o),
      info: () => {},
    },
    msg: mek,
    m: mek,
    jid,
    sender,
    fromMe,
    isOwner,
    isGroup,
    pushName: h.pushname || mek.pushName || 'User',
    args: argsStr,
    text: h.body || '',
    prefix: typeof settings.prefix === 'string' ? settings.prefix : '.',
    lang: require('./i18n').normalize(settings.language),
    t: require('./i18n').translator(settings),
    reply,
    replyLink,
    send: (content, options) => conn.sendMessage(jid, content, options || { quoted: mek }),
    groupSettings,
    saveSettings: () => facade.saveSettings(),
    getGroupMeta,
    senderIsAdmin,
    botIsAdmin,
    mentionedJids,
    quoted: () => quotedMessage(unwrapMessage(mek), jid),
    quotedText,
    findLink: (kind) => findLink(argsStr, kind) || findLink(quotedText, kind),
    unwrap: (target) => unwrapMessage(target),
  }
}

// ---------- registration ----------
function normalize(mod) {
  if (Array.isArray(mod)) return mod
  if (Array.isArray(mod?.commands)) return mod.commands
  if (mod?.pattern) return [mod]
  return []
}

// ── LIVE ROLLBACK SWITCH (prepared 2026-12-06, owner decision) ─────
// The 2026-12-06 fleet rollout (b5eab5f) accidentally released
// commands that were being held back for one-by-one daily release or
// were still beta/untested. Owner ruling 2026-12-06 00:53 PKT: of the
// held set, ONLY .archive / .unarchive were approved for release.
// Patterns in LIVE_DISABLED_PATTERNS are NOT registered in this live
// build (test build is untouched and keeps everything). To release
// one later, delete its name from the set and redeploy.
// PENDING-CONFIRM (tested by the owner earlier but never released —
// enable by moving into the set if the owner rules them held too):
//   adminlock, gcsettings, pinm
// Owner ruling 2026-12-06 01:24 PKT: the 4 NSFW patterns and
// setcover are also removed from live ("Sirf NSFW + setcover hatao,
// baqi rehne do"); pinm and the other tested commands stay enabled.
// Owner ruling 2026-12-08 20:41 PKT: the NSFW section goes LIVE
// again — ass, boobs, hentai, xvideos removed from this set.
// setcover STAYS disabled (not part of the NSFW section).
// Owner order 2026-12-11 19:08 PKT: the 7 PRIVACY commands
// (callprivacy, groupadd, lastseen, messageprivacy, mypp,
// mystatus, privacysettings) go LIVE — they were announced in
// the privacy-section update but this hold was never lifted, so
// users got no reply. Removed from this set; nothing else moves.
const LIVE_DISABLED_PATTERNS = new Set([
  'blockall', 'blocklist', 'chstatus',
  'clearchat', 'cloneweb', 'emix', 'fullpp', 'gdrive', 'gitclone',
  'google', 'image', 'kill',
  'lookup', 'npmdl',
  'packtest', 'removebg', 'setabout', 'setcover',
  'setmyname', 'snackvideo', 'stickerreact', 'stickersearch',
  'terabox', 'togif', 'wallpaper', 'web2zip', 'ytmp4',
  'yts',
])

let registered = false
function registerOurPlugins() {
  if (registered) return
  registered = true
  const before = commands.length
  let files = []
  try {
    files = fs.readdirSync(PLUGINS_DIR).filter((f) => f.endsWith('.js'))
  } catch {
    return
  }
  let count = 0
  const collisions = []
  for (const file of files) {
    let mod
    try {
      mod = require(path.join(PLUGINS_DIR, file))
    } catch (e) {
      console.error(`[xmd] plugin file failed to load: ${file}: ${e.message}`)
      continue
    }
    for (const reg of normalize(mod)) {
      if (!reg?.pattern || typeof reg.handler !== 'function') continue
      const pattern = String(reg.pattern).toLowerCase()
      if (LIVE_DISABLED_PATTERNS.has(pattern)) continue
      if (!XMD_REGISTRY.has(pattern)) {
        XMD_REGISTRY.set(pattern, reg)
        XMD_LIST.push(reg)
      }
      if (commands.some((c) => c.pattern === pattern)) collisions.push(pattern)
      const wrapped = async (conn, mek, m, h) => {
        const botNumber = digits(String(conn.user?.id || '').split('@')[0].split(':')[0])
        const facade = getFacade(botNumber)
        facade.sock = conn
        await facade.load()
        const settings = facade.settings
        // always-online keeper: default ON (owner order 2026-11-26);
        // startAlwaysOnline is idempotent per session.
        if (settings.alwaysOnline) {
          try { require('./xmd-shim').startAlwaysOnline(facade) } catch {}
        }
        const senderDigits = digits(h.senderPN || h.sender)
        // mode gate: 'self' = only the owner (or sudo) may use our commands
        const sudoHit =
          Array.isArray(settings.sudo) && settings.sudo.some((s) => digits(s) === senderDigits)
        const ownerHere = !!h.isOwner || !!mek.key.fromMe || sudoHit
        if (settings.mode === 'self' && !ownerHere) return
        // ban list: banned numbers are silently ignored — but owner/sudo
        // always win over the ban list (owner order 2026-11-30: a number
        // he banned, then made sudo, must get replies again)
        if (
          !ownerHere &&
          Array.isArray(settings.banned) &&
          settings.banned.some((b) => digits(b) === senderDigits)
        ) {
          return
        }
        // owner-only gate (Levanter-style wording)
        if (reg.fromMe && !ownerHere) {
          await conn
            .sendMessage(h.from, { text: require('./i18n').t(settings.language, 'owner_only') }, { quoted: mek })
            .catch(() => {})
          return
        }
        const ctx = await buildCtx(conn, mek, m, h, facade)
        // Presence while working (owner toggles, both default OFF):
        // auto-recording takes precedence over auto-typing.
        const presence = settings.autoRecording ? 'recording' : settings.autoTyping ? 'composing' : null
        if (presence) await conn.sendPresenceUpdate(presence, h.from).catch(() => {})
        try {
          await reg.handler(conn, mek, typeof h.q === 'string' ? h.q : '', ctx)
        } catch (err) {
          console.error(`[xmd] command .${pattern} failed:`, err?.message)
          await ctx.reply(ctx.t('error'))
        } finally {
          if (presence) await conn.sendPresenceUpdate('paused', h.from).catch(() => {})
        }
      }
      xmd(
        {
          pattern,
          alias: Array.isArray(reg.aliases) ? reg.aliases : [],
          desc: reg.desc || '',
          category: reg.type || 'misc',
          fromMe: !!reg.fromMe,
          dontAddCommandList: false,
        },
        wrapped
      )
      count++
    }
  }
  // Our registrations go FIRST so our .menu (and other shared names)
  // win over the base set; the base versions stay as fallbacks only
  // where we have no equivalent.
  const mine = commands.splice(before)
  commands.unshift(...mine)
  console.log(`[xmd] registered ${count} AHMED XMD commands from ${files.length} files`)
  if (collisions.length) {
    console.log(`[xmd] names shared with base set (ours win): ${[...new Set(collisions)].join(', ')}`)
  }
}

module.exports = { registerOurPlugins, getFacade, resetFacade }
