// ============================================================
// AHMED XMD — lib/no-error.js
// ============================================================
'use strict'

/*
 * NO-ERROR RULE (owner order 2026-11-29): a user must NEVER see
 * a raw or technical error from this bot — no "App state key not
 * present", no HTTP codes, no stack fragments. The real error
 * goes to the console log only; the user gets one clean line.
 *
 * NO-WAIT RULE (owner order 2026-11-29): a user will NOT wait
 * half a minute for a command — he logs the bot out instead.
 * So nothing here blocks: when the app-state key is missing,
 * the command answers instantly with a clean line and the bot
 * nudges the app-state sync in the BACKGROUND so the key lands
 * and the next try just works.
 *
 * healChatModify wraps chatModify (pin / archive / clear / mute /
 * profile name …): those need the session's app-state key, which
 * the phone shares at pairing time. On a session where that
 * share never landed, every chatModify throws until it does.
 */

const isKeyError = (e) => /myAppStateKey|app state key not present/i.test(String(e?.message || e))
const COLLECTIONS = ['critical_block', 'regular', 'regular_low']
const nudging = new Set()

// Background: keep asking WhatsApp for the app-state sync until
// the phone's key share lands (Baileys stores it and sets
// creds.myAppStateKeyId itself when it arrives). Never blocks a
// command. One loop per session number at a time.
function nudgeAppStateSync(sock, tag) {
  const key = String(tag || (sock?.user && sock.user.id) || 'anon')
  if (nudging.has(key)) return
  nudging.add(key)
  ;(async () => {
    for (let i = 0; i < 10; i++) {
      try { await sock.resyncAppState(COLLECTIONS, false) } catch {}
      const has = !!(sock?.authState?.creds?.myAppStateKeyId)
      if (has) { console.log('[NO-ERROR] app-state key arrived for', key); break }
      await new Promise((r) => setTimeout(r, 20000))
    }
    nudging.delete(key)
  })().catch(() => nudging.delete(key))
}

async function healCall(sock, fn) {
  try {
    return await fn()
  } catch (e) {
    if (!isKeyError(e)) throw e
    console.error('[NO-ERROR] app-state key missing — background sync nudged:', e.message)
    try { nudgeAppStateSync(sock) } catch {}
    const err = new Error('WhatsApp is still syncing this session')
    err.code = 'APP_STATE_SYNCING'
    throw err
  }
}

const healChatModify = async (sock, mod, jid) => {
  try {
    return await healCall(sock, () => sock.chatModify(mod, jid))
  } catch (e) {
    if (!(e?.code === 'APP_STATE_SYNCING' || isKeyError(e))) throw e
    // Self-heal (owner order 2026-12-02): the key share may sit in
    // the local session files without ever reaching Postgres —
    // import it, and if the referenced key is now stored, retry once.
    try {
      const num = String(sock?.user?.id || '').split(':')[0].split('@')[0].replace(/[^0-9]/g, '')
      const keyId = sock?.authState?.creds?.myAppStateKeyId
      if (num && keyId) {
        const path = require('path')
        const db = require('./dbsession')
        await db.importSignalKeysFromDir(num, path.join(process.cwd(), 'session', `session_${num}`)).catch(() => {})
        const got = await db.createDbSignalKeyStore(num).get('app-state-sync-key', [keyId]).catch(() => null)
        if (got && got[keyId]) {
          try { await sock.authState.keys.set({ 'app-state-sync-key': { [keyId]: got[keyId] } }) } catch {}
          console.log('[NO-ERROR] app-state key injected from Postgres for', num, '— retrying chatModify')
          return await sock.chatModify(mod, jid)
        }
      }
    } catch {}
    throw e
  }
}

// Clean user-facing line for any failure (real error → log only).
function cleanLine(err) {
  if (err?.code === 'APP_STATE_SYNCING' || isKeyError(err)) {
    return '❌ WhatsApp is still syncing this session — please try again in a minute.'
  }
  return '❌ This could not be done right now — please try again in a moment.'
}
function cleanFail(ctx, err, line) {
  console.error('[CMD-FAIL]', String(err?.message || err))
  return ctx.reply(line || cleanLine(err))
}

module.exports = { healCall, healChatModify, cleanFail, cleanLine, isKeyError, nudgeAppStateSync }
