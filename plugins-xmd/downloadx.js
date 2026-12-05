// ============================================================
// AHMED XMD (TEST BUILD) — plugins-xmd/downloadx.js
// ============================================================
'use strict'

/*
 * Downloader + search commands ported from Toxic-MD (test build,
 * 2026-11-29), restyled to the AHMED XMD house style. The chain
 * logic mirrors Toxic's lib/downloaderChain.js minus the proxy
 * pool, the ellytube step (its API key is hardcoded in Toxic's
 * source — not copied here) and the local yt-dlp step (this bot
 * ships no yt-dlp binary).
 *
 * Live-verified 2026-11-29 (see BUILD-REPORT.md):
 *  - Nexray webtozip works end-to-end; Nexray ytmp4 is DOWN
 *    (its upstream dubs.io no longer resolves) — api-faa.my.id
 *    carries .ytmp4 instead; Nexray googleimage returns empty
 *    results, so .image scrapes Bing first (works).
 *  - Bing web search scrape works (10 results); DDG lite answers
 *    bot-challenged (HTTP 202) from some IPs — fallback only.
 */

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const NEXRAY = 'https://api.nexray.eu.cc'
const MAX_DL = 200 * 1024 * 1024 // 200 MB dyno-safety cap

const BANNER = `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛`
const FOOTER = `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
const SC = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' }
function tt(title) {
  // Panel title style (Ahmed's pick 2026-11-29): small-caps font.
  return String(title).normalize('NFKC').split('').map((c) => (/[a-z]/i.test(c) ? SC[c.toUpperCase()] : c)).join('')
}
function box(title, lines) {
  return `${BANNER}\n\n┌──── *${tt(title)}* ────┐\n${lines.map((l) => `│ ${l}`).join('\n')}\n└──────────────────────┘\n\n${FOOTER}`
}
function firstUrl(text) {
  const m = String(text || '').match(/https?:\/\/[^\s]+/i)
  return m ? m[0].replace(/[)\]]+$/, '') : ''
}

// ---------- chain helpers (ported from Toxic's downloaderChain) ----------
async function fetchJsonDl(url, { timeout = 45000, headers = {} } = {}) {
  const attempt = async () => {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(timeout),
    })
    const text = await res.text()
    let data
    try {
      data = JSON.parse(text)
    } catch {
      throw new Error(`invalid JSON (HTTP ${res.status})`)
    }
    if (!res.ok || data?.status === false) {
      throw new Error(data?.error || data?.message || `HTTP ${res.status}`)
    }
    return data
  }
  try {
    return await attempt()
  } catch (e) {
    if (/HTTP (403|429)/.test(String(e?.message || ''))) {
      await new Promise((r) => setTimeout(r, 2000))
      return attempt()
    }
    throw e
  }
}

function pickLink(obj, keys) {
  if (!obj || typeof obj !== 'object') return null
  for (const key of keys) {
    const v = obj[key]
    if (typeof v === 'string' && /^https?:\/\//i.test(v)) return v
  }
  return null
}

const RES_RE = /(1080|720|480|360|270|240|144)p/i
function mediaScore(item, prefer) {
  const type = String(item?.type || item?.mime_type || item?.mimetype || '').toLowerCase()
  const name = String(item?.name || item?.quality || item?.resolusi || item?.label || '').toLowerCase()
  let score = 0
  if (prefer === 'audio') {
    if (type.includes('audio') || type.includes('mp3') || name.includes('mp3')) score += 1000
  } else if (type.includes('video') || type.includes('mp4')) {
    score += 1000
  }
  if (name.includes('mp4') || name.includes('video')) score += 200
  const match = name.match(RES_RE)
  if (match) score += Number(match[1])
  if (item?.url || item?.download_url) score += 1
  return score
}

function pickDownload(data, prefer = 'video') {
  if (!data) return null
  const list = Array.isArray(data.download_url)
    ? data.download_url
    : Array.isArray(data.downloads)
      ? data.downloads
      : Array.isArray(data.media)
        ? data.media
        : Array.isArray(data.urls)
          ? data.urls
          : []
  if (list.length) {
    const best = [...list].sort((a, b) => mediaScore(b, prefer) - mediaScore(a, prefer))[0]
    const picked = best?.url || best?.download_url || best?.downloadUrl
    if (picked) return picked
  }
  if (prefer === 'audio') {
    const audio = Array.isArray(data.audio) ? data.audio[0] : data.audio
    if (audio?.url) return audio.url
    if (typeof audio === 'string') return audio
  }
  return (
    data.url ||
    data.download_url ||
    data.downloadUrl ||
    data.video_url ||
    data.videoUrl ||
    data.direct_url ||
    data.directUrl ||
    data.play ||
    data.hdplay ||
    data.download ||
    null
  )
}

async function verifyLink(link, { headers = {} } = {}) {
  if (!link || !/^https?:\/\//i.test(link)) throw new Error('no link')
  const res = await fetch(link, {
    headers: { 'User-Agent': UA, Accept: '*/*', Range: 'bytes=0-65535', ...headers },
    signal: AbortSignal.timeout(30000),
  })
  if (!res.ok && res.status !== 206) throw new Error(`link HTTP ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  const head = buf.slice(0, 64).toString('utf8').toLowerCase()
  if (head.includes('<!doctype') || head.includes('<html')) throw new Error('link returned HTML not media')
  if (buf.length < 1000) throw new Error('link media too small')
  return true
}

async function dlBuffer(url, { timeout = 120000, headers = {}, minBytes = 1000 } = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: '*/*', ...headers },
    signal: AbortSignal.timeout(timeout),
  })
  if (!res.ok) throw new Error(`download HTTP ${res.status}`)
  const len = Number(res.headers.get('content-length') || 0)
  if (len && len > MAX_DL) throw new Error(`file too large (${Math.round(len / 1048576)} MB, cap 200 MB)`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (!buf.length) throw new Error('download empty')
  if (buf.length > MAX_DL) throw new Error('file too large (cap 200 MB)')
  const head = buf.slice(0, 64).toString('utf8').toLowerCase()
  if (head.includes('<!doctype') || head.includes('<html')) throw new Error('download returned HTML not media')
  if (buf.length < minBytes) throw new Error(`media too small (${buf.length} bytes)`)
  return buf
}

async function nexrayGet(path, params = {}, timeout = 45000) {
  const qs = new URLSearchParams(params).toString()
  const d = await fetchJsonDl(`${NEXRAY}${path}${qs ? `?${qs}` : ''}`, { timeout })
  return d.result
}

async function resolveNexrayDownload(path, url, { prefer = 'video', timeout = 60000 } = {}) {
  const r = await nexrayGet(path, { url }, timeout)
  if (!r) throw new Error('no result')
  const link = pickDownload(r, prefer)
  if (!link) throw new Error('no download link in result')
  await verifyLink(link)
  return { link, raw: r, title: r.title || r.name || '' }
}

async function tryChain(label, attempts) {
  const errors = []
  for (const attempt of attempts) {
    try {
      const out = await attempt()
      if (out) return out
      errors.push('empty result')
    } catch (e) {
      errors.push(e?.message || String(e))
    }
  }
  throw new Error(`${label}: ${errors.join(' | ')}`)
}

const { cleanLine } = require('../lib/no-error')
function fail(ctx, title, err) {
  // NO-ERROR RULE (owner 2026-11-29): real error to the log only,
  // the user gets one clean line — never a technical message.
  console.error(`[CMD-FAIL] ${title}:`, String(err?.message || err))
  return ctx.reply(box(title, [cleanLine(err)]))
}

// ---------- commands ----------
const commands = [
  {
    pattern: 'gdrive',
    fromMe: false,
    desc: 'download a Google Drive file',
    usage: '.gdrive <drive link>',
    type: 'download',
    handler: async (sock, msg, args, ctx) => {
      const url = firstUrl(args) || firstUrl(ctx.quotedText)
      if (!url) return ctx.reply('❌ *Use:* .gdrive <Google Drive link>')
      try {
        await ctx.reply('⏳ Fetching your Drive file…')
        const { link, raw } = await resolveNexrayDownload('/downloader/googledrive', url)
        const buf = await dlBuffer(link)
        const name = raw.name || raw.filename || raw.title || 'gdrive-file'
        await ctx.send({
          document: buf,
          fileName: String(name).slice(0, 120),
          caption: box('𝐆𝐎𝐎𝐆𝐋𝐄 𝐃𝐑𝐈𝐕𝐄', [`📄 *File:* ${String(name).slice(0, 80)}`, `📦 *Size:* ${(buf.length / 1048576).toFixed(2)} MB`]),
        })
      } catch (e) {
        return fail(ctx, '𝐆𝐎𝐎𝐆𝐋𝐄 𝐃𝐑𝐈𝐕𝐄', e)
      }
    },
  },
  {
    pattern: 'gitclone',
    fromMe: false,
    desc: 'download a GitHub repo as a zip',
    usage: '.gitclone <github repo link or user/repo>',
    type: 'download',
    handler: async (sock, msg, args, ctx) => {
      const raw = (args || '').trim() || (ctx.quotedText || '').trim()
      const m = raw.match(/github\.com\/([^/\s]+)\/([^/\s#?]+)/i) || raw.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/)
      if (!m) return ctx.reply('❌ *Use:* .gitclone <github repo link> — e.g. .gitclone user/repo')
      const user = m[1]
      const repo = m[2].replace(/\.git$/, '')
      try {
        await ctx.reply(`⏳ Cloning ${user}/${repo}…`)
        const zipUrl = `https://api.github.com/repos/${user}/${repo}/zipball`
        let fileName = `${repo}.zip`
        try {
          const head = await fetch(zipUrl, { method: 'HEAD', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) })
          const cd = head.headers.get('content-disposition') || ''
          const fm = cd.match(/filename=([^;]+)/i)
          if (fm) fileName = fm[1].trim().replace(/"/g, '')
        } catch {}
        const buf = await dlBuffer(zipUrl, { headers: { Accept: 'application/vnd.github+json' } })
        await ctx.send({
          document: buf,
          fileName,
          mimetype: 'application/zip',
          caption: box('𝐆𝐈𝐓 𝐂𝐋𝐎𝐍𝐄', [`📁 *Repo:* ${user}/${repo}`, `📦 *Size:* ${(buf.length / 1048576).toFixed(2)} MB`]),
        })
      } catch (e) {
        return fail(ctx, '𝐆𝐈𝐓 𝐂𝐋𝐎𝐍𝐄', e)
      }
    },
  },
  {
    pattern: 'mediafire',
    aliases: ['mfire', 'media'],
    fromMe: false,
    desc: 'download a MediaFire file (API first, page scrape fallback)',
    usage: '.mediafire <mediafire link>',
    type: 'download',
    handler: async (sock, msg, args, ctx) => {
      const url = firstUrl(args) || firstUrl(ctx.quotedText)
      if (!url) return ctx.reply('❌ *Use:* .mediafire <MediaFire link>')
      try {
        await ctx.reply('⏳ Fetching your MediaFire file…')
        let link = null
        let name = ''
        try {
          const d = await fetchJsonDl(`${NEXRAY}/downloader/mediafire?url=${encodeURIComponent(url)}`, { timeout: 60000 })
          const r = d.result || {}
          link = pickLink(r, ['url', 'download_url', 'download', 'link'])
          name = r.name || r.filename || r.title || ''
        } catch {}
        if (!link) {
          // self-scrape fallback (same route as our .mediafire2)
          const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) })
          if (!res.ok) throw new Error(`mediafire page HTTP ${res.status}`)
          const html = await res.text()
          const dm = html.match(/id="downloadButton"[^>]*href="([^"]+)"/i) || html.match(/href="(https?:\/\/download\d*\.mediafire\.com[^"]+)"/i)
          if (!dm) throw new Error('no download button found on the MediaFire page')
          link = dm[1].replace(/&amp;/g, '&')
          const tm = html.match(/<title>([^<]+)<\/title>/i)
          if (tm) name = tm[1].replace(/\s*-\s*MediaFire.*$/i, '').trim()
        }
        const buf = await dlBuffer(link)
        await ctx.send({
          document: buf,
          fileName: String(name || 'mediafire-file').slice(0, 120),
          caption: box('𝐌𝐄𝐃𝐈𝐀𝐅𝐈𝐑𝐄', [`📄 *File:* ${String(name || 'file').slice(0, 80)}`, `📦 *Size:* ${(buf.length / 1048576).toFixed(2)} MB`]),
        })
      } catch (e) {
        return fail(ctx, '𝐌𝐄𝐃𝐈𝐀𝐅𝐈𝐑𝐄', e)
      }
    },
  },
  {
    pattern: 'npmdl',
    fromMe: false,
    desc: 'download an npm package tarball (.tgz)',
    usage: '.npmdl <package name> — e.g. .npmdl axios or .npmdl @whiskeysockets/baileys',
    type: 'download',
    handler: async (sock, msg, args, ctx) => {
      let name = (args || '').trim().split(/\s+/)[0] || ''
      const um = name.match(/npmjs\.com\/package\/([^/\s]+(?:\/[^/\s]+)?)/i)
      if (um) name = decodeURIComponent(um[1])
      if (!name) return ctx.reply('❌ *Use:* .npmdl <package name>')
      try {
        // bare @scope → list the scope's packages (Toxic's behaviour)
        if (name.startsWith('@') && !name.includes('/')) {
          const d = await fetchJsonDl(`https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(name)}&size=10`, { timeout: 30000 })
          const objs = (d.objects || []).map((o) => o.package?.name).filter(Boolean)
          if (!objs.length) return ctx.reply(`❌ No packages found under ${name}.`)
          return ctx.reply(
            box('𝐍𝐏𝐌 𝐒𝐄𝐀𝐑𝐂𝐇', [`🔎 *Scope:* ${name}`, '', ...objs.map((n, i) => `${i + 1}. ${n}`), '', `◦ Run .npmdl <full name> to download one.`])
          )
        }
        await ctx.reply(`⏳ Fetching ${name} from npm…`)
        const enc = name.startsWith('@') ? name.replace('/', '%2f') : name
        const pack = await fetchJsonDl(`https://registry.npmjs.org/${enc}`, { timeout: 30000 })
        const version = pack['dist-tags']?.latest
        const tarball = version && pack.versions?.[version]?.dist?.tarball
        if (!tarball) throw new Error('package or latest version not found on npm')
        const buf = await dlBuffer(tarball, { minBytes: 100 })
        await ctx.send({
          document: buf,
          fileName: `${name.replace('/', '-')}-${version}.tgz`,
          mimetype: 'application/gzip',
          caption: box('𝐍𝐏𝐌 𝐃𝐎𝐖𝐍𝐋𝐎𝐀𝐃', [`📦 *Package:* ${name}`, `🏷️ *Version:* ${version}`, `📏 *Size:* ${(buf.length / 1024).toFixed(1)} KB`]),
        })
      } catch (e) {
        return fail(ctx, '𝐍𝐏𝐌 𝐃𝐎𝐖𝐍𝐋𝐎𝐀𝐃', e)
      }
    },
  },
  {
    pattern: 'snackvideo',
    fromMe: false,
    desc: 'download a SnackVideo video',
    usage: '.snackvideo <snackvideo link>',
    type: 'download',
    handler: async (sock, msg, args, ctx) => {
      const url = firstUrl(args) || firstUrl(ctx.quotedText)
      if (!url) return ctx.reply('❌ *Use:* .snackvideo <SnackVideo link>')
      try {
        await ctx.reply('⏳ Fetching your SnackVideo…')
        const { link, title } = await resolveNexrayDownload('/downloader/snackvideo', url)
        const buf = await dlBuffer(link)
        await ctx.send({
          video: buf,
          caption: box('𝐒𝐍𝐀𝐂𝐊 𝐕𝐈𝐃𝐄𝐎', [`🎬 *Title:* ${String(title || 'SnackVideo').slice(0, 80)}`]),
        })
      } catch (e) {
        return fail(ctx, '𝐒𝐍𝐀𝐂𝐊 𝐕𝐈𝐃𝐄𝐎', e)
      }
    },
  },
  {
    pattern: 'terabox',
    fromMe: false,
    desc: 'download a Terabox file/video',
    usage: '.terabox <terabox link>',
    type: 'download',
    handler: async (sock, msg, args, ctx) => {
      const url = firstUrl(args) || firstUrl(ctx.quotedText)
      if (!url) return ctx.reply('❌ *Use:* .terabox <Terabox link>')
      try {
        await ctx.reply('⏳ Fetching your Terabox file (this can take a while)…')
        const { link, title } = await resolveNexrayDownload('/downloader/terabox', url, { timeout: 90000 })
        const buf = await dlBuffer(link)
        const isVideo = /\.mp4(\?|$)/i.test(link)
        const caption = box('𝐓𝐄𝐑𝐀𝐁𝐎𝐗', [`📄 *File:* ${String(title || 'Terabox file').slice(0, 80)}`, `📦 *Size:* ${(buf.length / 1048576).toFixed(2)} MB`])
        if (isVideo) await ctx.send({ video: buf, caption })
        else await ctx.send({ document: buf, fileName: String(title || 'terabox-file').slice(0, 120), caption })
      } catch (e) {
        return fail(ctx, '𝐓𝐄𝐑𝐀𝐁𝐎𝐗', e)
      }
    },
  },
  {
    pattern: 'ytmp4',
    fromMe: false,
    desc: 'download a YouTube video as MP4',
    usage: '.ytmp4 <youtube link> [360|480|720|1080]',
    type: 'download',
    handler: async (sock, msg, args, ctx) => {
      const url = firstUrl(args) || firstUrl(ctx.quotedText)
      if (!url) return ctx.reply('❌ *Use:* .ytmp4 <YouTube link>')
      const qm = String(args || '').match(/\b(360|480|720|1080)\b/)
      const quality = qm ? qm[1] : '720'
      try {
        await ctx.reply(`⏳ Fetching your video (${quality}p)…`)
        const media = await tryChain('YouTube video', [
          async () => {
            // yt-dlp standalone binary bundled in bin/ — every free API
            // tried (Nexray/dubs.io dead; api-faa, Silva) 403s Heroku's
            // IPs from behind Cloudflare, and ytdl-core is broken
            // upstream (HTTP 410). yt-dlp runs in-process: no middleman.
            // Pipeline verified locally 2026-11-29 (720p MP4 + AAC out).
            const { execFile } = require('child_process')
            const fs = require('fs')
            const os = require('os')
            const path = require('path')
            const bin = path.join(__dirname, '..', 'bin', 'yt-dlp')
            let ffPath = ''
            try { ffPath = require('@ffmpeg-installer/ffmpeg').path } catch {}
            // Cookies route tried 2026-11-29 (Ahmed-supplied) and
            // removed the same day on his order — did not work.
            const cookieArgs = []
            const want = parseInt(quality, 10) || 720
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytmp4-'))
            try {
              let title = 'YouTube Video'
              await new Promise((resolve) => {
                execFile(bin, ['-J', '--no-playlist', ...cookieArgs, '--extractor-args', 'youtube:player_client=tv,ios,web_safari,mweb,default', url], { timeout: 60000, maxBuffer: 32 * 1024 * 1024 }, (err, stdout) => {
                  if (!err && stdout) { try { title = JSON.parse(stdout).title || title } catch {} }
                  resolve()
                })
              })
              const args = ['--no-playlist', ...cookieArgs, '--max-filesize', '64M', '--merge-output-format', 'mp4',
                // YouTube bot-checks Heroku's datacenter IP on the
                // default clients ("Sign in to confirm you're not a
                // bot"); TV/iOS/Safari clients are checked less often.
                '--extractor-args', 'youtube:player_client=tv,ios,web_safari,mweb,default',
                '-f', `bv*[height<=${want}][vcodec*=avc]+ba[ext=m4a]/bv*[height<=${want}]+ba[ext=m4a]/bv*[height<=${want}]+ba/b[height<=${want}]/b`,
                '--ppa', 'Merger:-c:a aac -b:a 128k',
                '-o', path.join(dir, 'v.%(ext)s'), url]
              if (ffPath) args.unshift('--ffmpeg-location', ffPath)
              await new Promise((resolve, reject) => {
                execFile(bin, args, { timeout: 300000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
                  if (err) return reject(new Error(`yt-dlp: ${String(stderr || err.message).split('\n').filter(Boolean).pop() || 'failed'}`.slice(0, 200)))
                  resolve()
                })
              })
              const file = fs.readdirSync(dir).find((f) => f.endsWith('.mp4'))
              if (!file) throw new Error('yt-dlp: no mp4 output')
              const buffer = fs.readFileSync(path.join(dir, file))
              return { buffer, title }
            } finally {
              try { fs.rmSync(dir, { recursive: true, force: true }) } catch {}
            }
          },
          async () => {
            const d = await fetchJsonDl(`https://downloader.silvatechs.com/api/public/download?url=${encodeURIComponent(url)}`, { timeout: 90000 })
            const r = d.result || {}
            const link = pickLink(r, ['download_url', 'url', 'download', 'link'])
            if (!link) throw new Error('silva ytmp4: no link')
            await verifyLink(link)
            return { link, title: r.title || 'YouTube Video' }
          },
          async () => {
            const d = await fetchJsonDl(`https://api-faa.my.id/faa/ytmp4?url=${encodeURIComponent(url)}`, { timeout: 60000 })
            const r = d.result || {}
            const link = pickLink(r, ['download_url', 'mp4', 'url', 'download'])
            if (!link) throw new Error('faa ytmp4: no link')
            await verifyLink(link)
            return { link, title: r.title || 'YouTube Video' }
          },
        ])
        const buf = media.buffer || (await dlBuffer(media.link))
        await ctx.send({
          video: buf,
          caption: box('𝐘𝐎𝐔𝐓𝐔𝐁𝐄 𝐕𝐈𝐃𝐄𝐎', [`🎬 *Title:* ${String(media.title).slice(0, 80)}`, `📦 *Size:* ${(buf.length / 1048576).toFixed(2)} MB`]),
        })
      } catch (e) {
        return fail(ctx, '𝐘𝐎𝐔𝐓𝐔𝐁𝐄 𝐕𝐈𝐃𝐄𝐎', e)
      }
    },
  },
  {
    pattern: 'web2zip',
    fromMe: false,
    desc: 'download a whole website as a zip archive',
    usage: '.web2zip <website link>',
    type: 'download',
    handler: async (sock, msg, args, ctx) => {
      const url = firstUrl(args) || firstUrl(ctx.quotedText)
      if (!url) return ctx.reply('❌ *Use:* .web2zip <website link>')
      try {
        await ctx.reply('⏳ Zipping the website…')
        const r = await nexrayGet('/tools/webtozip', { url }, 60000)
        if (!r || !r.downloadUrl) throw new Error('no archive produced for this site')
        const buf = await dlBuffer(r.downloadUrl, { minBytes: 100 })
        let host = 'website'
        try {
          host = new URL(url).hostname.replace(/^www\./, '')
        } catch {}
        await ctx.send({
          document: buf,
          fileName: `${host}.zip`,
          mimetype: 'application/zip',
          caption: box('𝐖𝐄𝐁 𝟐 𝐙𝐈𝐏', [
            `🌐 *Site:* ${host}`,
            `📁 *Files copied:* ${r.copiedFilesAmount ?? '—'}`,
            `📦 *Size:* ${(buf.length / 1048576).toFixed(2)} MB`,
          ]),
        })
      } catch (e) {
        return fail(ctx, '𝐖𝐄𝐁 𝟐 𝐙𝐈𝐏', e)
      }
    },
  },
  {
    pattern: 'yts',
    fromMe: false,
    desc: 'search YouTube — top 5 results',
    usage: '.yts <search words>',
    type: 'search',
    handler: async (sock, msg, args, ctx) => {
      const q = (args || '').trim()
      if (!q) return ctx.reply('❌ *Use:* .yts <search words>')
      try {
        const yts = require('yt-search')
        const r = await yts(q)
        const vids = (r.videos || []).slice(0, 5)
        if (!vids.length) return ctx.reply(`❌ No YouTube results for "${q}".`)
        const lines = [`🔎 *Query:* ${q}`, '']
        vids.forEach((v, i) => {
          lines.push(`*${i + 1}. ${String(v.title || '').slice(0, 70)}*`)
          lines.push(`│ ⏱️ ${v.timestamp || '—'} • 👁️ ${v.views ?? '—'}`)
          lines.push(`│ 🔗 ${v.url}`)
          if (i < vids.length - 1) lines.push('│')
        })
        const text = box('𝐘𝐎𝐔𝐓𝐔𝐁𝐄 𝐒𝐄𝐀𝐑𝐂𝐇', lines)
        const thumb = vids[0].thumbnail
        if (thumb) {
          try {
            const img = await dlBuffer(thumb, { minBytes: 100, timeout: 30000 })
            return await ctx.send({ image: img, caption: text })
          } catch {}
        }
        return ctx.reply(text)
      } catch (e) {
        return fail(ctx, '𝐘𝐎𝐔𝐓𝐔𝐁𝐄 𝐒𝐄𝐀𝐑𝐂𝐇', e)
      }
    },
  },
  {
    pattern: 'image',
    fromMe: false,
    desc: 'search images — top results sent as photos',
    usage: '.image <search words>',
    type: 'search',
    handler: async (sock, msg, args, ctx) => {
      const q = (args || '').trim()
      if (!q) return ctx.reply('❌ *Use:* .image <search words>')
      try {
        await ctx.reply(`⏳ Searching images for "${q}"…`)
        let urls = []
        // primary: Bing Images scrape (a.iusc JSON carries murl)
        try {
          const res = await fetch(`https://www.bing.com/images/search?q=${encodeURIComponent(q)}`, {
            headers: { 'User-Agent': UA, Accept: 'text/html' },
            signal: AbortSignal.timeout(30000),
          })
          if (res.ok) {
            // Bing now HTML-escapes its embedded JSON (murl&quot;:&quot;)
            // — decode entities first or the murl regex finds nothing
            // (found live 2026-11-29: 200 page, 0 matches).
            const html = (await res.text()).replace(/&quot;/g, '"').replace(/&amp;/g, '&')
            const seen = new Set()
            for (const m of html.matchAll(/"murl":"(https:[^"]+?)"/g)) {
              const u = m[1].replace(/\\u002f/g, '/').replace(/&amp;/g, '&')
              if (!seen.has(u)) {
                seen.add(u)
                urls.push(u)
              }
              if (urls.length >= 12) break
            }
          }
        } catch {}
        // fallback: Nexray googleimage (live test returned empty
        // results on 2026-11-29 — kept as a second chance only)
        if (!urls.length) {
          try {
            const r = await nexrayGet('/search/googleimage', { q }, 30000)
            const list = Array.isArray(r) ? r : r?.result || []
            urls = list
              .map((x) => (typeof x === 'string' ? x : x.url || x.image || x.link || ''))
              .filter((u) => /^https?:\/\//i.test(u))
              .slice(0, 12)
          } catch {}
        }
        if (!urls.length) return ctx.reply(`❌ No images found for "${q}".`)
        let sent = 0
        for (const u of urls) {
          if (sent >= 3) break
          try {
            const buf = await dlBuffer(u, { minBytes: 2000, timeout: 30000 })
            await ctx.send({
              image: buf,
              caption: sent === 0 ? box('𝐈𝐌𝐀𝐆𝐄 𝐒𝐄𝐀𝐑𝐂𝐇', [`🔎 *Query:* ${q}`, `🖼️ *Result:* ${sent + 1} of 3`]) : undefined,
            })
            sent++
          } catch {}
        }
        if (!sent) return ctx.reply('❌ Found image links but none of them could be downloaded.')
      } catch (e) {
        return fail(ctx, '𝐈𝐌𝐀𝐆𝐄 𝐒𝐄𝐀𝐑𝐂𝐇', e)
      }
    },
  },
  {
    pattern: 'google',
    fromMe: false,
    desc: 'web search — top 5 results with snippets',
    usage: '.google <search words>',
    type: 'search',
    handler: async (sock, msg, args, ctx) => {
      const q = (args || '').trim()
      if (!q) return ctx.reply('❌ *Use:* .google <search words>')
      try {
        let results = []
        // primary: Bing web scrape (li.b_algo)
        try {
          const res = await fetch(`https://www.bing.com/search?q=${encodeURIComponent(q)}`, {
            headers: { 'User-Agent': UA, Accept: 'text/html' },
            signal: AbortSignal.timeout(30000),
          })
          if (res.ok) {
            const cheerio = require('cheerio')
            const $ = cheerio.load(await res.text())
            $('li.b_algo').each((i, el) => {
              if (results.length >= 5) return
              const a = $(el).find('h2 a').first()
              const href = a.attr('href') || ''
              const title = a.text().trim()
              const snippet = $(el).find('.b_caption p').first().text().trim()
              if (href && title) results.push({ title, href, snippet })
            })
          }
        } catch {}
        // fallback: DuckDuckGo lite
        if (!results.length) {
          const res = await fetch(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(q)}`, {
            headers: { 'User-Agent': UA, Accept: 'text/html' },
            signal: AbortSignal.timeout(30000),
          })
          if (res.ok) {
            const cheerio = require('cheerio')
            const $ = cheerio.load(await res.text())
            $('a.result-link').each((i, el) => {
              if (results.length >= 5) return
              let href = $(el).attr('href') || ''
              const uddg = href.match(/uddg=([^&]+)/)
              if (uddg) {
                try {
                  href = decodeURIComponent(uddg[1])
                } catch {}
              }
              const title = $(el).text().trim()
              if (href && title) results.push({ title, href, snippet: '' })
            })
          }
        }
        if (!results.length) return ctx.reply(`❌ No web results for "${q}".`)
        const lines = [`🔎 *Query:* ${q}`, '']
        results.forEach((r, i) => {
          lines.push(`*${i + 1}. ${r.title.slice(0, 80)}*`)
          lines.push(`│ 🔗 ${r.href}`)
          if (r.snippet) lines.push(`│ ${r.snippet.slice(0, 140)}`)
          if (i < results.length - 1) lines.push('│')
        })
        return ctx.reply(box('𝐖𝐄𝐁 𝐒𝐄𝐀𝐑𝐂𝐇', lines))
      } catch (e) {
        return fail(ctx, '𝐖𝐄𝐁 𝐒𝐄𝐀𝐑𝐂𝐇', e)
      }
    },
  },
]

module.exports = { commands }
