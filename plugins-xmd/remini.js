'use strict'

/*
 * AHMED XMD — .remini (alias .enhance): AI HD photo enhancement.
 *
 * Provider (X Casper, verified 2026-12-06): GET
 * https://apiz.xcasper.space/api/ai/hd?imageUrl=<url-encoded public
 * image URL>. Synchronous, ~13-16s per success. Success envelope:
 * { success:true, code:200, data:{ "0":"https://…", "1":… } } —
 * data is a CHAR-INDEXED string object; the result image URL is
 * reassembled by joining the values in numeric key order.
 *
 * The provider is FLAKY: intermittent HTTP 500
 * { success:false, error:"❌ Failed to create upscale job" } is
 * TRANSIENT (the identical request succeeded on a retry 5s later),
 * so the call is wrapped in bounded retry-with-backoff: up to 3
 * attempts, ~5s apart, a timeout on every HTTP call.
 *
 * Flow: download the quoted/attached image → public URL via the
 * shared upload helper (lib/upload-host.js uploadBuffer, the same
 * one .tourl/.url/.upload use) → hd route → download the result →
 * send it back with a house-style caption card.
 *
 * NO-ERROR RULE: after all retries the user gets ONE clean English
 * line; the real error goes to the log only. A failed enhancement
 * NEVER sends the unprocessed image as if it were enhanced.
 *
 * This command REPLACES the old local sharp .enhance (removed from
 * effects.js in the same change): .enhance is now an alias of this
 * HD handler, so both names do the same real thing.
 */

const axios = require('axios')
const { downloadMediaMessage, getContentType } = require('@whiskeysockets/baileys')
const { uploadBuffer, xmdBox, extForMime } = require('../lib/upload-host')

const HD_API = 'https://apiz.xcasper.space/api/ai/hd'
const MAX_ATTEMPTS = 3
const RETRY_DELAY_MS = 5000
const HD_TIMEOUT_MS = 60000 // one attempt; a success takes ~13-16s
const DL_TIMEOUT_MS = 60000
const MAX_INPUT_BYTES = 20 * 1024 * 1024 // refuse absurd inputs before upload
const MAX_OUTPUT_BYTES = 50 * 1024 * 1024 // bound the result download

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// The provider returns its result URL split into single characters:
// data = { "0":"h", "1":"t", "2":"t", ... }. Join the values in
// numeric key order to rebuild it. A plain string passes through.
function reassembleResultUrl(data) {
  if (typeof data === 'string') return data.trim()
  if (!data || typeof data !== 'object') return ''
  const keys = Object.keys(data).sort((a, b) => Number(a) - Number(b))
  if (!keys.length) return ''
  return keys.map((k) => String(data[k] ?? '')).join('').trim()
}

// One hd attempt. Throws on any failure (HTTP error, success:false,
// empty/garbled result) — the caller decides whether to retry.
async function hdAttempt(imageUrl, httpGet = axios.get) {
  const res = await httpGet(HD_API, {
    params: { imageUrl },
    timeout: HD_TIMEOUT_MS,
    headers: { Accept: 'application/json' },
  })
  const body = res && res.data
  if (!body || body.success !== true) {
    throw new Error(`hd provider refused: ${body && body.error ? body.error : 'no success flag'}`)
  }
  const url = reassembleResultUrl(body.data)
  if (!/^https:\/\//i.test(url)) throw new Error('hd provider returned no result url')
  return url
}

// Bounded retry-with-backoff around the flaky provider. Every
// failure mode seen from it (500 job failure, timeouts, network
// errors) has proven transient, so all of them retry; after the
// last attempt the final error is thrown to the caller.
async function hdWithRetry(imageUrl, opts = {}) {
  const attempts = opts.attempts || MAX_ATTEMPTS
  const delayMs = opts.delayMs != null ? opts.delayMs : RETRY_DELAY_MS
  const httpGet = opts.httpGet || axios.get
  const wait = opts.sleep || sleep
  let lastErr = null
  for (let i = 1; i <= attempts; i++) {
    try {
      return await hdAttempt(imageUrl, httpGet)
    } catch (e) {
      lastErr = e
      console.error(`[remini] hd attempt ${i}/${attempts} failed: ${e.message}`)
      if (i < attempts) await wait(delayMs)
    }
  }
  throw lastErr || new Error('hd provider failed')
}

async function downloadResult(url) {
  const res = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: DL_TIMEOUT_MS,
    maxContentLength: MAX_OUTPUT_BYTES,
    headers: { Accept: 'image/*' },
  })
  const buf = Buffer.from(res.data)
  if (!buf.length) throw new Error('empty result image')
  return buf
}

const CLEAN_FAIL = '❌ Could not enhance that photo right now — please try again in a moment.'

module.exports = {
  // Exposed for local tests only — the plugin loader ignores this key.
  _internals: { reassembleResultUrl, hdAttempt, hdWithRetry, HD_API, MAX_ATTEMPTS, RETRY_DELAY_MS },
  commands: [
    {
      pattern: 'remini',
      aliases: ['enhance'],
      fromMe: false,
      desc: 'AI HD photo enhancement (reply to an image)',
      usage: '.remini — reply to an image',
      type: 'image',
      handler: async (sock, msg, args, ctx) => {
        const q = ctx.quoted()
        const target = q || msg
        const tm = ctx.unwrap(target)
        if (getContentType(tm) !== 'imageMessage') {
          return ctx.reply('🖼️ *Use:* reply to a photo with .remini — or send a photo with .remini as its caption — and I will enhance it to HD.')
        }
        const buf = await downloadMediaMessage(target, 'buffer', {}).catch(() => null)
        if (!buf || !buf.length) return ctx.reply(CLEAN_FAIL)
        if (buf.length > MAX_INPUT_BYTES) {
          return ctx.reply('❌ That photo is too large to enhance — please try a smaller one.')
        }
        try {
          const inner = tm.imageMessage || {}
          const mime = String(inner.mimetype || 'image/jpeg').split(';')[0].trim()
          const publicUrl = await uploadBuffer(buf, `remini.${extForMime(mime)}`, mime)
          const resultUrl = await hdWithRetry(publicUrl)
          const out = await downloadResult(resultUrl)
          const caption = xmdBox('REMINI HD', [
            '│ ◦ ✨ *Status:* Enhanced to HD',
            '│ ◦ 🖼️ *Quality:* High Definition',
          ])
          await sock.sendMessage(ctx.jid, { image: out, caption }, { quoted: msg })
        } catch (e) {
          console.error('[remini] failed:', e.message)
          return ctx.reply(CLEAN_FAIL)
        }
      },
    },
  ],
}
