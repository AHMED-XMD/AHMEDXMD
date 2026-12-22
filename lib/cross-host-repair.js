'use strict'

/*
 * AHMED XMD — cross-host dead-session repair (round 2 + 3,
 * 2026-12-11, Ahmed's live tests of the logout->re-pair fix).
 *
 * Round 1 (7fa59d2) taught a host to recognise its OWN conflict
 * corpse. Round 2: Ahmed paired his blue-tick number on the TEST
 * pair page while the claim + dead stored session sat on
 * ahmedxmd-live-24 ('conflict' there); this host's RAM knew
 * nothing, so the QR guard logged the fresh scan out. The repair
 * asks the OWNER host how that session is doing before rejecting.
 *
 * Round 3: round 2 asked via the website proxy
 * (ahmedxmd.com/api/pair/status) — and Ahmed's re-test STILL
 * logged out. Proven from a test1 one-off dyno 2026-12-11:
 * Cloudflare answers Heroku egress with 403 "Just a moment..."
 * for plain AND browser User-Agents alike (121ms/29ms), while the
 * same URL answers 200 from outside. So the owner status now
 * comes from the host registry DIRECTLY: site_settings
 * 'xmd_hosts' in the site Supabase (botpad-mr) is readable with
 * the site's public publishable key (the same key shipped in the
 * website JS), giving the owner app's real URL; the status is
 * then read from the owner host's own /pair-status — no
 * Cloudflare in the path. The website proxy stays as a fallback.
 * Every failure logs its HTTP status/reason; bounded retries.
 *
 * Decision rules (never steal a live bot):
 *   - owner is this host / no owner        -> proceed (existing flow)
 *   - owner reports connected / isActive   -> reject (live bot)
 *   - owner reports conflict/auth_error/
 *     logged_out                           -> dead corpse: explicit
 *     re-pair may replace the SESSION ONLY (settings/VO stay keyed
 *     by number) and take the claim over
 *   - owner unreachable / unknown / any
 *     other state                          -> reject, wipe nothing
 */

const DEAD_OWNER_STATES = new Set(['conflict', 'auth_error', 'logged_out'])

// Public site registry (botpad-mr). The publishable key is the
// same one the website ships to every browser; it only grants
// what anon RLS allows (reading the xmd_hosts registry row).
// Env overrides win when set.
const DEFAULT_SUPABASE_URL = 'https://niznwablhcnvvbboucrv.supabase.co'
const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_gXtcAcOkqGQJaOuhWJ2AsQ_fFShB2O0'
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0 Safari/537.36'

function decideCrossHostRepair({ ownerHost, selfHost, claimStatus, ownerStatus }) {
  if (!ownerHost || ownerHost === selfHost) return { action: 'proceed', reason: 'own_or_unclaimed' }
  if (claimStatus === 'paused') return { action: 'reject', reason: 'owner_paused' }
  if (!ownerStatus || typeof ownerStatus !== 'object') {
    return { action: 'reject', reason: 'owner_unreachable' }
  }
  if (ownerStatus.isActive === true || ownerStatus.sessionStatus === 'connected') {
    return { action: 'reject', reason: 'owner_connected' }
  }
  if (DEAD_OWNER_STATES.has(ownerStatus.sessionStatus)) {
    return { action: 'replace', reason: `owner_${ownerStatus.sessionStatus}` }
  }
  // Stale pairing corpse (Ahmed order 2026-12-18, permanent):
  // 'paired'/'qr_pairing' means a code/QR was issued but the bot
  // never connected (or the user logged out meanwhile). It is NOT
  // a live bot and must never bounce an explicit re-pair with an
  // already-session refusal — the newest explicit pair wins and
  // gets a fresh code silently. A pairing younger than 60s is
  // still in flight on the owner; reject as in-progress so two
  // rival sockets do not invalidate each other's code.
  if (ownerStatus.sessionStatus === 'paired' || ownerStatus.sessionStatus === 'qr_pairing') {
    const ageMs = typeof ownerStatus.lastActive === 'number' ? Date.now() - ownerStatus.lastActive : null
    if (ageMs !== null && ageMs < 60_000) {
      return { action: 'reject', reason: 'owner_pairing_in_progress' }
    }
    return { action: 'replace', reason: `owner_stale_${ownerStatus.sessionStatus}` }
  }
  if (ownerStatus.sessionStatus === 'number_mismatch') {
    return { action: 'replace', reason: 'owner_number_mismatch' }
  }
  // Owner RAM knows nothing about the number (new_user/unknown)
  // and it is not active there: any stored session is a corpse
  // left by a logout whose wipe/claim-release did not finish
  // (Ahmed 2026-12-18: logged_out on one host, stored creds still
  // present, claim elsewhere). Explicit re-pair replaces it.
  if (ownerStatus.sessionStatus === 'new_user' || ownerStatus.sessionStatus === 'unknown' || !ownerStatus.sessionStatus) {
    return { action: 'replace', reason: 'owner_no_live_session' }
  }
  // Stale session-less claim (owner order 2026-12-17, logout->relogin
  // already-connect fix): the owner host has never seen this number
  // (new_user), is not active, and holds no stored session anywhere.
  // A pairing in progress reports qr_pairing/paired, never new_user,
  // so this cannot steal a live pairing. Explicit re-pair only —
  // callers reach here only from /code and /qr-start.
  if (
    ownerStatus.sessionStatus === 'new_user' &&
    ownerStatus.hasGitHubSession === false &&
    ownerStatus.hasLocalSession === false
  ) {
    return { action: 'replace', reason: 'owner_stale_sessionless_claim' }
  }
  return { action: 'reject', reason: `owner_state_${ownerStatus.sessionStatus || 'unknown'}` }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Registry cache: one small map, refreshed at most every 10 min.
let registryCache = { at: 0, hosts: null }

async function fetchHostRegistry(opts, log) {
  const now = Date.now()
  if (registryCache.hosts && now - registryCache.at < 10 * 60 * 1000) {
    return registryCache.hosts
  }
  const base = String(
    opts.supabaseUrl || process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL
  ).replace(/\/+$/, '')
  const key = opts.supabaseAnonKey || process.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY
  const fetchFn = opts.fetchFn || fetch
  const url = `${base}/rest/v1/site_settings?key=eq.xmd_hosts&select=value`
  const res = await fetchFn(url, {
    signal: AbortSignal.timeout(opts.timeoutMs || 6000),
    headers: { accept: 'application/json', apikey: key, authorization: `Bearer ${key}` },
  })
  if (!res || !res.ok) {
    log(`registry fetch failed http=${res ? res.status : 'no-response'}`)
    return null
  }
  const rows = await res.json().catch(() => null)
  const raw = Array.isArray(rows) && rows[0] ? rows[0].value : null
  if (!raw) {
    log('registry fetch: no xmd_hosts row')
    return null
  }
  let parsed
  try {
    parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
  } catch (e) {
    log(`registry parse failed: ${e.message}`)
    return null
  }
  const hosts = {}
  if (Array.isArray(parsed)) {
    for (const e of parsed) {
      if (e && e.app && e.url) hosts[String(e.app)] = String(e.url)
    }
  } else if (parsed && typeof parsed === 'object') {
    for (const [app, u] of Object.entries(parsed)) hosts[String(app)] = String(u)
  }
  if (!Object.keys(hosts).length) {
    log('registry fetch: empty host map')
    return null
  }
  registryCache = { at: now, hosts }
  return hosts
}

function normalizeStatus(data) {
  if (!data || typeof data !== 'object') return null
  // Direct host /pair-status: { data: { sessionStatus, isActive } }
  // Site proxy:              { sessionStatus, isActive }
  const d = data.data && typeof data.data === 'object' ? data.data : data
  if (d.error) return null
  return {
    sessionStatus: typeof d.sessionStatus === 'string' ? d.sessionStatus : null,
    isActive: d.isActive === true,
    hasGitHubSession: typeof d.hasGitHubSession === 'boolean' ? d.hasGitHubSession : null,
    hasLocalSession: typeof d.hasLocalSession === 'boolean' ? d.hasLocalSession : null,
    lastActive: typeof d.lastActive === 'number' ? d.lastActive : null,
    everOpened: d.everOpened === true,
  }
}

async function tryStatusUrl(url, opts, log, label) {
  const fetchFn = opts.fetchFn || fetch
  const res = await fetchFn(url, {
    signal: AbortSignal.timeout(opts.timeoutMs || 6000),
    headers: { accept: 'application/json', 'user-agent': BROWSER_UA },
  })
  if (!res || !res.ok) {
    log(`${label} failed http=${res ? res.status : 'no-response'}`)
    return null
  }
  const data = await res.json().catch(() => null)
  const status = normalizeStatus(data)
  if (!status) log(`${label} returned unusable body`)
  return status
}

async function fetchOwnerStatus(ownerHost, number, opts = {}) {
  const log = opts.log || ((m) => console.log(`[CROSS-HOST] ${m}`))
  const digits = String(number).replace(/[^0-9]/g, '')
  const attempts = Math.max(1, Math.min(3, opts.attempts || 3))
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      // Route 1 (primary): registry -> owner host direct.
      const hosts = await fetchHostRegistry(opts, log).catch((e) => {
        log(`registry fetch error: ${(e && e.message) || e}`)
        return null
      })
      const ownerUrl = hosts && hosts[ownerHost] ? String(hosts[ownerHost]).replace(/\/+$/, '') : null
      if (ownerUrl && /^https:\/\/[a-z0-9-]+\.herokuapp\.com$/i.test(ownerUrl)) {
        const status = await tryStatusUrl(
          `${ownerUrl}/pair-status?number=${encodeURIComponent(digits)}`,
          opts,
          log,
          `owner direct ${ownerHost} attempt ${attempt}`
        ).catch((e) => {
          log(`owner direct ${ownerHost} attempt ${attempt} error: ${(e && e.message) || e}`)
          return null
        })
        if (status) {
          log(`owner ${ownerHost} status=${status.sessionStatus} active=${status.isActive} via direct (attempt ${attempt})`)
          return status
        }
      } else if (hosts) {
        log(`registry has no usable URL for owner ${ownerHost}`)
      }
      // Route 2 (fallback): website proxy (Cloudflare may 403 dyno
      // egress — logged with its status when it does).
      const base = String(
        opts.siteBase || process.env.SITE_BASE_URL || 'https://ahmedxmd.com'
      ).replace(/\/+$/, '')
      const status = await tryStatusUrl(
        `${base}/api/pair/status?host=${encodeURIComponent(ownerHost)}&number=${encodeURIComponent(digits)}`,
        opts,
        log,
        `owner proxy ${ownerHost} attempt ${attempt}`
      ).catch((e) => {
        log(`owner proxy ${ownerHost} attempt ${attempt} error: ${(e && e.message) || e}`)
        return null
      })
      if (status) {
        log(`owner ${ownerHost} status=${status.sessionStatus} active=${status.isActive} via proxy (attempt ${attempt})`)
        return status
      }
    } catch (e) {
      log(`owner status ${ownerHost} attempt ${attempt} error: ${(e && e.message) || e}`)
    }
    if (attempt < attempts) await sleep(opts.retryDelayMs != null ? opts.retryDelayMs : 800 * attempt)
  }
  log(`owner ${ownerHost} unreachable after ${attempts} attempts`)
  return null
}

module.exports = {
  decideCrossHostRepair,
  fetchOwnerStatus,
  DEAD_OWNER_STATES,
  _internals: { fetchHostRegistry, normalizeStatus, resetRegistryCache: () => { registryCache = { at: 0, hosts: null } } },
}
