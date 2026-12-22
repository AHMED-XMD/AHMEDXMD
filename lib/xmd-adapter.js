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
const lidResolver = require('./lid-resolver')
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
    key: { remoteJid: fallbackJid, id: ctx.stanzaId, participant: ctx.participant, participantAlt: ctx.participantAlt || ctx.participantPn || undefined },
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
    autoReadMessages: false,
    autoStatusReply: false,
    autoRecording: false,
    autoReact: false,
    autoReactEmoji: '❤️',
    autoReactScope: 'all', // 'all' | 'group' (groups only) | 'chat' (private chats only)
    autoStickerReact: false, // .autostickerreact (owner order 2026-12-15, TEST): react to every incoming message with the saved sticker
    autoStickerReactScope: 'all', // 'all' | 'group' | 'chat' — same scope words as .autoreact
    autoStickerReactData: null, // base64 webp of the owner's saved sticker (set by replying to a sticker)
    autoStickerReactAnimated: false,
    // Legacy autoStatusView=true may be a saved default, not an owner's choice.
    autoStatusViewOptIn: false,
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
const PRIVATE_AUTOMATION = new Set(['autoReadMessages', 'autoStatusReply', 'autoStatusViewOptIn'])
const SETTINGS_RETRY_MS = 5000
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
    _loadPromise: null,
    _retryLoadAt: 0,
    _generation: 0,
    _pendingPicks: null,
    _saveQueue: Promise.resolve(),
    _soonTimer: null,
    async load() {
      if (this._loaded) return true
      if (!this.id) return false
      if (this._loadPromise) return this._loadPromise
      if (Date.now() < this._retryLoadAt) return false
      const generation = this._generation
      const pendingLoad = Promise.resolve().then(async () => {
        try {
          let saved = await store.loadSettingsRow(id)
          if (this._generation !== generation) return false
          // Preserve the existing pre-DB migration, but don't mistake a
          // temporary database read failure for an empty row.
          if (!saved) {
            saved = await store.getGitHubFile(`xmd-settings/${id}.json`)
            if (this._generation !== generation) return false
            if (saved) await store.saveSettingsRow(id, saved)
          }
          if (this._generation !== generation) return false
          if (this._pendingPicks === null) {
            const picks = store.sanitizeDeploySettings(await store.consumePendingSettings(id))
            if (this._generation !== generation) return false
            this._pendingPicks = picks
          }
          if (!saved && Object.keys(this._pendingPicks).length) {
            saved = { ...defaultSettings(), ...this._pendingPicks }
            if ((await store.saveSettingsRow(id, saved)) !== true) {
              throw new Error('Could not persist initial settings')
            }
          }
          if (this._generation !== generation) return false
          if (saved && typeof saved === 'object') {
            this.settings = {
              ...defaultSettings(),
              ...saved,
              groups: saved.groups || {},
              autoReadMessages: saved.autoReadMessages === true,
              autoStatusReply: saved.autoStatusReply === true,
              autoStatusViewOptIn: saved.autoStatusViewOptIn === true,
            }
          }
          this._loaded = true
          this._retryLoadAt = 0
          this._pendingPicks = null
          return true
        } catch {
          if (this._generation === generation) this._retryLoadAt = Date.now() + SETTINGS_RETRY_MS
          return false
        }
      })
      this._loadPromise = pendingLoad
      pendingLoad.finally(() => {
        if (this._loadPromise === pendingLoad) this._loadPromise = null
      })
      return pendingLoad
    },
    saveSettings() {
      if (!this._loaded) return Promise.resolve(false)
      let snapshot
      try { snapshot = JSON.parse(JSON.stringify(this.settings)) } catch { return Promise.resolve(false) }
      const generation = this._generation
      this._saveQueue = this._saveQueue.then(async () => {
        if (this._generation !== generation) return false
        // A later snapshot taken while a toggle was saving must not
        // overwrite the last successfully persisted privacy preferences.
        for (const key of PRIVATE_AUTOMATION) snapshot[key] = this.settings[key] === true
        snapshot.mode = this.settings.mode
        return (await store.saveSettingsRow(id, snapshot)) === true && this._generation === generation
      }).catch(() => false)
      return this._saveQueue
    },
    setPrivateAutomation(key, enabled) {
      if (!PRIVATE_AUTOMATION.has(key) || typeof enabled !== 'boolean') return Promise.resolve(false)
      return this._writeConfirmedSetting(key, enabled)
    },
    setCommandMode(mode) {
      if (!['self', 'public', 'groups', 'inbox'].includes(mode)) return Promise.resolve(false)
      return this._writeConfirmedSetting('mode', mode)
    },
    async _writeConfirmedSetting(key, value) {
      if ((await this.load()) !== true) return false
      const generation = this._generation
      this._saveQueue = this._saveQueue.then(async () => {
        if (this._generation !== generation) return false
        const snapshot = JSON.parse(JSON.stringify(this.settings))
        snapshot[key] = value
        if ((await store.saveSettingsRow(id, snapshot)) !== true || this._generation !== generation) return false
        this.settings[key] = value
        return true
      }).catch(() => false)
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
  require('./bounded-capture-store').discardCaptureCarry(facade)
  try { Promise.resolve(require('./xmd-shim').stopScheduleRunner(facade, facade.sock)).catch(() => {}) } catch {}
  if (facade._soonTimer) clearTimeout(facade._soonTimer)
  facade._soonTimer = null
  facade._generation++
  facade._loadPromise = null
  facade._retryLoadAt = 0
  facade._pendingPicks = null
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
    if (meta) {
      facade.groupCache.set(jid, { meta, at: Date.now() })
      // Toxic seedParticipants: learn every LID<->PN pair the
      // metadata reveals so .lookup can show numbers later.
      try { lidResolver.seedParticipants(conn, meta.participants) } catch {}
    }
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
  const registrations = []
  for (const file of files) {
    try {
      const mod = require(path.join(PLUGINS_DIR, file))
      registrations.push(normalize(mod))
    } catch (e) {
      console.error(`[xmd] plugin file failed to load: ${file}: ${e.message}`)
    }
  }
  // Add only unclaimed legacy singular aliases. Never let an alias
  // that was previously ignored take over an already working command.
  const claimed = new Set()
  const commandToken = (value) => typeof value === 'string' ? value.trim().toLowerCase() : ''
  for (const cmd of commands) {
    claimed.add(commandToken(cmd.pattern))
    if (Array.isArray(cmd.alias)) for (const alias of cmd.alias) claimed.add(commandToken(alias))
  }
  for (const reg of registrations.flat()) {
    if (!reg?.pattern || typeof reg.handler !== 'function') continue
    claimed.add(commandToken(reg.pattern))
    if (Array.isArray(reg.aliases)) for (const alias of reg.aliases) claimed.add(commandToken(alias))
  }
  for (const list of registrations) {
    for (const reg of list) {
      if (!reg?.pattern || typeof reg.handler !== 'function') continue
      const pattern = String(reg.pattern).toLowerCase()
      const aliases = Array.isArray(reg.aliases) ? reg.aliases : []
      if (!Array.isArray(reg.aliases) && Array.isArray(reg.alias)) {
        for (const legacyAlias of reg.alias) {
          const alias = commandToken(legacyAlias)
          if (!alias || claimed.has(alias)) continue
          claimed.add(alias)
          aliases.push(alias)
        }
      }
      if (!XMD_REGISTRY.has(pattern)) {
        const visibleReg = { ...reg, aliases }
        XMD_REGISTRY.set(pattern, visibleReg)
        XMD_LIST.push(visibleReg)
      }
      if (commands.some((c) => c.pattern === pattern)) collisions.push(pattern)
      const wrapped = async (conn, mek, m, h) => {
        const botNumber = digits(String(conn.user?.id || '').split('@')[0].split(':')[0])
        const facade = getFacade(botNumber)
        facade.sock = conn
        if ((await facade.load()) !== true) {
          await conn.sendMessage(h.from, { text: 'Settings are temporarily unavailable. Please try again.' }, { quoted: mek }).catch(() => {})
          return
        }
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
        if (!require('./command-dispatch-policy').allowsCommandMode(settings.mode, { isGroup: h.isGroup, isPrivileged: ownerHere })) return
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
          alias: aliases,
          desc: reg.desc || '',
          category: reg.type || 'misc',
          fromMe: !!reg.fromMe,
          // `hidden: true` on a reg (.chreact) keeps it out of the
          // base command list; menuList/getCatalog in core.js skip
          // hidden regs on the registry side too. Absent = false,
          // so every existing command is unchanged.
          dontAddCommandList: !!reg.hidden,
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
