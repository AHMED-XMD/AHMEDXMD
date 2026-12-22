// ============================================================
// AHMED XMD — lib/no-error.js
// ============================================================
'use strict'

/*
 * NO-ERROR RULE (owner order 2026-11-29): a user must NEVER see
 * a raw or technical error from this bot. The real error goes to
 * the console log only; the user gets one clean line.
 *
 * APP-STATE KEY PERMANENT FIX (owner order 2026-12-10: "key ka
 * koi pakka hal nikalo, ye error bar bar na aye"):
 * chatModify commands (.pinchat/.unpinchat/.archive/.unarchive/
 * .clear, profile name) need the session's app-state sync key,
 * which the phone shares at pairing time. Restored sessions can
 * carry creds.myAppStateKeyId with NO key material anywhere
 * (creds-only backup), so every such command failed forever with
 * "still syncing" — the old background resyncAppState nudge can
 * never fix that: resync only READS collections, it does not ask
 * the phone for the key.
 *
 * Baileys 7.2.0 has no wrapper API to request the key (its own
 * TODO in messages-send.js names this gap), but the wire
 * mechanism exists in the proto: a peer protocolMessage of type
 * APP_STATE_SYNC_KEY_REQUEST (7) carrying the wanted keyIds,
 * relayed to our own JID exactly like sendPeerDataOperationMessage
 * does. The phone answers with APP_STATE_SYNC_KEY_SHARE, which
 * Baileys stores + emits creds.update for (process-message.js).
 *
 * Heal order on a key error, all bounded:
 *   1. key in local files / Postgres but not injected -> import
 *      + inject + retry (pre-existing self-heal).
 *   2. key truly missing -> APP_STATE_SYNC_KEY_REQUEST to the
 *      phone, wait up to 12s for the share, persist to Postgres
 *      immediately, retry so the user just sees success.
 *   3. still missing (phone offline) -> clean "still syncing"
 *      line as true last resort + bounded background nudge keeps
 *      asking so the NEXT try works.
 */

const isKeyError = (e) => /myAppStateKey|app state key not present|app-state collection is not synchronized/i.test(String(e?.message || e))
// ALL five collections (Baileys ALL_WA_PATCH_NAMES). .clear/.clearchat
// patches live in 'regular_high' — it was missing here, so the heal
// resync never touched the one collection clear needs and every
// .clear failed with "app-state collection is not synchronized"
// (owner report 2026-12-19). Levanter/Toxic resync all collections.
const COLLECTIONS = ['critical_block', 'critical_unblock_low', 'regular_high', 'regular_low', 'regular']
const KEY_WAIT_MS = 12000
const nudging = new Set()

const sockNumber = (sock) =>
  String(sock?.user?.id || sock?.authState?.creds?.me?.id || '')
    .split(':')[0].split('@')[0].replace(/[^0-9]/g, '')

// True only when the key MATERIAL is in the store — creds can
// reference a keyId whose material was never persisted (restored
// sessions), which is exactly the repeating-failure case.
async function hasAppStateKey(sock) {
  try {
    const keyId = sock?.authState?.creds?.myAppStateKeyId
    if (!keyId || !sock?.authState?.keys?.get) return false
    const got = await sock.authState.keys.get('app-state-sync-key', [keyId])
    return !!(got && got[keyId])
  } catch { return false }
}

// Ask the phone to re-share the app-state sync key. Mirrors
// Baileys' sendPeerDataOperationMessage peer relay (category
// 'peer', high_force push, appdata meta node) with protocol type
// APP_STATE_SYNC_KEY_REQUEST = 7. Known keyId -> ask for that
// exact key; unknown -> empty list asks for the current key.
async function requestAppStateKey(sock) {
  const meId = sock?.authState?.creds?.me?.id || sock?.user?.id
  if (!meId || typeof sock?.relayMessage !== 'function') return false
  const meJid = String(meId).replace(/:\d+@/, '@')
  const keyId = sock?.authState?.creds?.myAppStateKeyId
  const keyIds = keyId ? [{ keyId: Buffer.from(String(keyId), 'base64') }] : []
  await sock.relayMessage(meJid, {
    protocolMessage: {
      type: 7, // APP_STATE_SYNC_KEY_REQUEST
      appStateSyncKeyRequest: { keyIds },
    },
  }, {
    additionalAttributes: { category: 'peer', push_priority: 'high_force' },
    additionalNodes: [{ tag: 'meta', attrs: { appdata: 'default' } }],
  })
  console.log('[NO-ERROR] app-state key requested from phone for', sockNumber(sock) || meJid)
  return true
}

// Mirror a freshly arrived key into Postgres right away so a dyno
// restart minutes later cannot lose it again.
function persistKeyToDb(sock) {
  try {
    const num = sockNumber(sock)
    if (!num) return
    const path = require('path')
    const db = require('./dbsession')
    db.importSignalKeysFromDir(num, path.join(process.cwd(), 'session', `session_${num}`))
      .catch(() => {})
  } catch {}
}

async function waitForAppStateKey(sock, waitMs) {
  const deadline = Date.now() + Math.max(0, waitMs)
  for (;;) {
    if (await hasAppStateKey(sock)) { persistKeyToDb(sock); return true }
    if (Date.now() >= deadline) return false
    await new Promise((r) => { const t = setTimeout(r, 500); if (t.unref) t.unref() })
  }
}

// Background: keep asking the phone for the key + nudging the
// app-state sync until the share lands. Never blocks a command.
// One loop per session number at a time, bounded (10 x 20s).
function nudgeAppStateSync(sock, tag) {
  const key = String(tag || sockNumber(sock) || 'anon')
  if (nudging.has(key)) return
  nudging.add(key)
  ;(async () => {
    for (let i = 0; i < 10; i++) {
      if (await hasAppStateKey(sock)) {
        persistKeyToDb(sock)
        console.log('[NO-ERROR] app-state key present for', key)
        break
      }
      if (i % 3 === 0) { try { await requestAppStateKey(sock) } catch {} }
      try { await sock.resyncAppState(COLLECTIONS, false) } catch {}
      if (await waitForAppStateKey(sock, 20000)) {
        console.log('[NO-ERROR] app-state key arrived for', key)
        break
      }
    }
    nudging.delete(key)
  })().catch(() => nudging.delete(key))
}

// Pre-existing self-heal: the key share may sit in the local
// session files without ever reaching Postgres — import it, and
// if the referenced key is now stored, inject it live.
async function importKeyFromDiskOrDb(sock) {
  try {
    const num = sockNumber(sock)
    const keyId = sock?.authState?.creds?.myAppStateKeyId
    if (!num || !keyId) return false
    const path = require('path')
    const db = require('./dbsession')
    await db.importSignalKeysFromDir(num, path.join(process.cwd(), 'session', `session_${num}`)).catch(() => {})
    const got = await db.createDbSignalKeyStore(num).get('app-state-sync-key', [keyId]).catch(() => null)
    if (got && got[keyId]) {
      try { await sock.authState.keys.set({ 'app-state-sync-key': { [keyId]: got[keyId] } }) } catch {}
      console.log('[NO-ERROR] app-state key injected from Postgres for', num)
      return true
    }
  } catch {}
  return false
}

// The saved app-state VERSION state can go stale: it is exported
// from Postgres on a fresh dyno, but the import back is
// ON CONFLICT DO NOTHING, so the DB copy never advances. Syncing
// from that stale version/hash fails forever ("collection is not
// synchronized") even with the key present. Levanter/Toxic keep a
// live file state, so they never hit this. Simple cure, same as a
// fresh session: drop the saved version state (live store + DB),
// resync all collections from a full snapshot, then retry once.
// After it works, persist the fresh version state to Postgres so
// the next restart starts from a good copy.
async function resetStaleAppState(sock) {
  const wipe = {}
  for (const name of COLLECTIONS) wipe[name] = null
  try { await sock.authState.keys.set({ 'app-state-sync-version': wipe }) } catch {}
  try {
    const num = sockNumber(sock)
    if (num) await require('./dbsession').createDbSignalKeyStore(num)
      .set({ 'app-state-sync-version': wipe })
  } catch {}
  console.log('[NO-ERROR] stale app-state version state reset — full resync')
  await sock.resyncAppState(COLLECTIONS, false)
  await logSyncState(sock, 'after reset resync')
  // Persist the fresh version state so restarts keep it.
  try {
    const num = sockNumber(sock)
    const fresh = await sock.authState.keys.get('app-state-sync-version', COLLECTIONS)
    if (num && fresh && Object.values(fresh).some(Boolean)) {
      await require('./dbsession').createDbSignalKeyStore(num)
        .set({ 'app-state-sync-version': fresh })
    }
  } catch {}
}

// Log which collections actually hold synced version state after a
// resync — resyncAppState swallows its own page failures (returns
// undefined), so this is the only visible proof sync landed.
async function logSyncState(sock, tag) {
  try {
    const got = await sock.authState.keys.get('app-state-sync-version', COLLECTIONS)
    const parts = COLLECTIONS.map((n) => `${n}=${got && got[n] ? got[n].version : 'none'}`)
    console.log(`[NO-ERROR] app-state versions (${tag}):`, parts.join(' '))
  } catch {}
}

// A key row can EXIST but hold wrong/corrupt material (DB export /
// import cycles, ON CONFLICT DO NOTHING keeping an old row). Then
// every snapshot MAC check fails, resync silently returns
// undefined, and chatModify throws "collection is not
// synchronized" forever — resetting version state cannot cure a
// bad key (owner report 2026-12-19, .clear still failing after
// the version reset). Cure: drop the stored material (live + DB)
// and ask the phone to share it fresh, then full resync.
async function forceFreshAppStateKey(sock, waitMs) {
  const keyId = sock?.authState?.creds?.myAppStateKeyId
  if (keyId) {
    try { await sock.authState.keys.set({ 'app-state-sync-key': { [keyId]: null } }) } catch {}
    try {
      const num = sockNumber(sock)
      if (num) await require('./dbsession').createDbSignalKeyStore(num)
        .set({ 'app-state-sync-key': { [keyId]: null } })
    } catch {}
    console.log('[NO-ERROR] stored app-state key dropped — requesting fresh share from phone')
  }
  let requested = false
  try { requested = await requestAppStateKey(sock) } catch (e) {
    console.error('[NO-ERROR] app-state key request failed:', e.message)
  }
  if (!requested) return false
  return waitForAppStateKey(sock, waitMs)
}

async function healAttempt(sock, fn, opts) {
  try {
    return await fn()
  } catch (e) {
    if (!isKeyError(e)) throw e
    console.error('[NO-ERROR] app-state key missing — healing:', e.message)
    // 1. Key on disk / in Postgres but not injected.
    if (await importKeyFromDiskOrDb(sock)) {
      try { return await fn() } catch (e2) { if (!isKeyError(e2)) throw e2 }
    }
    // 2. Key present but collection not synchronized: resync ALL
    //    collections (regular_high included — .clear needs it).
    if (await hasAppStateKey(sock)) {
      try { await sock.resyncAppState(COLLECTIONS, false) } catch {}
      try { return await fn() } catch (e2) { if (!isKeyError(e2)) throw e2 }
      // 3. Still stuck = stale saved version state. Reset it and
      //    full-resync like a fresh session, then retry once.
      try {
        await resetStaleAppState(sock)
        return await fn()
      } catch (e2) { if (!isKeyError(e2)) throw e2 }
    }
    // 4. Still failing after resync + version reset: the stored
    //    key material itself is wrong/corrupt, or the key is truly
    //    missing. Drop any stored copy, get a fresh share from the
    //    phone, reset version state, full resync, retry once.
    await logSyncState(sock, 'before fresh key')
    if (await forceFreshAppStateKey(sock, opts?.waitMs ?? 20000)) {
      console.log('[NO-ERROR] fresh app-state key arrived — full resync')
      await resetStaleAppState(sock)
      await logSyncState(sock, 'after fresh key resync')
      return await fn()
    }
    // 5. Phone unreachable — clean line now, background keeps
    //    asking so the next try works.
    try { nudgeAppStateSync(sock) } catch {}
    const err = new Error('WhatsApp is still syncing this session')
    err.code = 'APP_STATE_SYNCING'
    throw err
  }
}

async function healCall(sock, fn, opts) {
  return healAttempt(sock, fn, opts)
}

const healChatModify = async (sock, mod, jid, opts) =>
  healAttempt(sock, () => sock.chatModify(mod, jid), opts)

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

module.exports = {
  healCall, healChatModify, cleanFail, cleanLine, isKeyError, COLLECTIONS,
  nudgeAppStateSync, hasAppStateKey, requestAppStateKey,
}
