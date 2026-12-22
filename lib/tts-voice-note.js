'use strict'

const { execFile } = require('node:child_process')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { Readable } = require('node:stream')
const { promisify } = require('node:util')
const { downloadMediaBounded } = require('./media-budget')

const runFile = promisify(execFile)
const CHUNK_LENGTH = 180
const MAX_CHUNKS = 6
const MAX_MP3_BYTES = 384 * 1024
const MAX_OGG_BYTES = 768 * 1024
const MAX_SECONDS = 120
const MIME = 'audio/ogg; codecs=opus'

function splitTtsText(text) {
  if (typeof text !== 'string' || text.length > 2 * CHUNK_LENGTH * MAX_CHUNKS) return null
  const chunks = []
  let line = ''
  for (const word of text.split(/\s+/)) {
    const chars = Array.from(word)
    if (chars.length > CHUNK_LENGTH) {
      if (line) { chunks.push(line); line = '' }
      for (let i = 0; i < chars.length; i += CHUNK_LENGTH) {
        chunks.push(chars.slice(i, i + CHUNK_LENGTH).join(''))
      }
    } else {
      const next = line ? line + ' ' + word : word
      if (Array.from(next).length <= CHUNK_LENGTH) line = next
      else { chunks.push(line); line = word }
    }
    if (chunks.length > MAX_CHUNKS) return null
  }
  if (line) chunks.push(line)
  return chunks.length && chunks.length <= MAX_CHUNKS ? chunks : null
}

function looksLikeMp3(buf) {
  if (!buf || buf.length < 4) return false
  if (buf.toString('ascii', 0, 3) === 'ID3') return true
  // Frame sync, a valid MPEG version and a nonreserved layer.
  return buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0 &&
    (buf[1] & 0x18) !== 0x08 && (buf[1] & 0x06) !== 0
}

async function fetchTtsChunk({ lang, chunk, fetchImpl, timeoutMs }) {
  const url = new URL('https://translate.google.com/translate_tts')
  url.search = new URLSearchParams({ ie: 'UTF-8', client: 'tw-ob', tl: lang, q: chunk })
  const buf = await downloadMediaBounded(async (signal) => {
    const response = await fetchImpl(url, {
      signal, redirect: 'error',
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    })
    const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    if (!response.ok || (!['audio/mpeg', 'audio/mp3', 'application/octet-stream', ''].includes(mime)) ||
        Number(response.headers.get('content-length')) > MAX_MP3_BYTES || !response.body) {
      await response.body?.cancel().catch(() => {})
      throw new Error('TTS provider did not return bounded MP3 audio')
    }
    return Readable.fromWeb(response.body)
  }, { byteLimit: MAX_MP3_BYTES, timeoutMs })
  if (!looksLikeMp3(buf)) throw new Error('TTS provider response was not an MP3 stream')
  return buf
}

async function buildTtsVoiceNote({ lang, chunks, ffmpegPath, fetchImpl = globalThis.fetch }) {
  if (!/^[a-z]{2}$/i.test(lang) || !Array.isArray(chunks) || !chunks.length || chunks.length > MAX_CHUNKS ||
      chunks.some((chunk) => typeof chunk !== 'string' || !chunk.trim() || Array.from(chunk).length > CHUNK_LENGTH)) {
    throw new Error('Invalid TTS input')
  }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xmd-tts-'))
  try {
    const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-xerror', '-y']
    const providerDeadline = Date.now() + 16000
    for (let i = 0; i < chunks.length; i++) {
      const timeoutMs = Math.min(6000, providerDeadline - Date.now())
      if (timeoutMs <= 0) throw new Error('TTS provider timed out')
      const input = path.join(dir, `${i}.mp3`)
      await fs.writeFile(input, await fetchTtsChunk({ lang, chunk: chunks[i], fetchImpl, timeoutMs }))
      // The provider contract is MP3; don't feed untrusted bytes to
      // FFmpeg's arbitrary container autodetection.
      args.push('-f', 'mp3', '-threads', '1', '-i', input)
    }
    const tracks = chunks.map((_c, i) =>
      `[${i}:a]aformat=sample_rates=48000:channel_layouts=mono,asetpts=PTS-STARTPTS[a${i}]`)
    const map = chunks.length === 1 ? '[a0]' : '[voice]'
    if (chunks.length > 1) {
      tracks.push(chunks.map((_c, i) => `[a${i}]`).join('') + `concat=n=${chunks.length}:v=0:a=1[voice]`)
    }
    const out = path.join(dir, 'voice.ogg')
    const { stdout } = await runFile(ffmpegPath, [
      ...args, '-filter_complex_threads', '1', '-filter_complex', tracks.join(';'),
      '-map', map, '-vn', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '32k',
      '-application', 'voip', '-threads', '1', '-t', String(MAX_SECONDS),
      '-fs', String(MAX_OGG_BYTES), '-progress', 'pipe:1', '-f', 'ogg', out,
    ], { timeout: 10000, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 })
    const duration = Number([...stdout.matchAll(/^out_time_us=(\d+)$/gm)].at(-1)?.[1])
    const { size } = await fs.stat(out)
    if (!size || size >= MAX_OGG_BYTES || !Number.isFinite(duration) || duration <= 0 ||
        duration >= MAX_SECONDS * 1e6 - 50000) {
      throw new Error('Voice note exceeds duration or size allowance')
    }
    const audio = await fs.readFile(out)
    if (audio.toString('ascii', 0, 4) !== 'OggS' || audio.toString('ascii', 28, 36) !== 'OpusHead') {
      throw new Error('Voice note encoder did not return Ogg Opus')
    }
    return { audio, mimetype: MIME, ptt: true }
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

module.exports = { splitTtsText, buildTtsVoiceNote }
