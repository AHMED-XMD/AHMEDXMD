'use strict'

/*
 * AHMED XMD — song downloader plugin (batch: song).
 * .song / .play downloads YouTube audio (MP3) and sends it here.
 * Fully self-contained: no external lib files needed. Download
 * chain: Izumi (by URL) -> Izumi (by search query) -> Okatsu.
 * Search and video info come from yt-search.
 */

const axios = require('axios')
const yts = require('yt-search')

const AXIOS_DEFAULTS = {
  timeout: 60000,
  headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept': 'application/json, text/plain, */*',
  },
}

// AHMED XMD styled box (same house style as the other plugins-xmd).
function xmdBox(title, lines) {
  return `╭━━〔 *AHMED XMD* 〕━━╮\n│ ${title}\n│\n${lines.map((l) => `│ ${l}`).join('\n')}\n╰━━━━━━━━━━━━━━╯`
}

async function tryRequest(getter, attempts = 3) {
  let lastError
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await getter()
    } catch (err) {
      lastError = err
      if (attempt < attempts) {
        await new Promise((r) => setTimeout(r, 1000 * attempt))
      }
    }
  }
  throw lastError
}

async function getIzumiDownloadByUrl(youtubeUrl) {
  const apiUrl = `https://izumiiiiiiii.dpdns.org/downloader/youtube?url=${encodeURIComponent(youtubeUrl)}&format=mp3`
  const res = await tryRequest(() => axios.get(apiUrl, AXIOS_DEFAULTS))
  if (res?.data?.result?.download) return res.data.result
  throw new Error('Izumi youtube?url returned no download')
}

async function getIzumiDownloadByQuery(query) {
  const apiUrl = `https://izumiiiiiiii.dpdns.org/downloader/youtube-play?query=${encodeURIComponent(query)}`
  const res = await tryRequest(() => axios.get(apiUrl, AXIOS_DEFAULTS))
  if (res?.data?.result?.download) return res.data.result
  throw new Error('Izumi youtube-play returned no download')
}

async function getOkatsuDownloadByUrl(youtubeUrl) {
  const apiUrl = `https://okatsu-rolezapiiz.vercel.app/downloader/ytmp3?url=${encodeURIComponent(youtubeUrl)}`
  const res = await tryRequest(() => axios.get(apiUrl, AXIOS_DEFAULTS))
  // Okatsu response shape: { status, creator, title, format, thumb, duration, cached, dl }
  if (res?.data?.dl) {
    return { download: res.data.dl, title: res.data.title, thumbnail: res.data.thumb }
  }
  throw new Error('Okatsu ytmp3 returned no download')
}

function extractVideoId(url) {
  return url.match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i)?.[1] || null
}

function safeFileName(name) {
  return String(name || 'song').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 80) || 'song'
}

module.exports = {
  commands: [
    {
      pattern: 'song',
      aliases: ['play', 'audio', 'mp3', 'ytaudio', 'ytmp3', 'gana', 'playaudio', 'music', 'melody'],
      fromMe: false,
      desc: 'download YouTube audio (MP3) — .song <name or YouTube link>',
      usage: '.song <song name or YouTube link>',
      type: 'download',
      handler: async (sock, msg, args, ctx) => {
        const text = (args || '').trim()
        if (!text) {
          return ctx.reply(xmdBox('🎵 *SONG*', ['Usage: .song <song name or YouTube link>']))
        }

        const isUrl = text.includes('youtube.com') || text.includes('youtu.be')
        let video
        if (isUrl) {
          video = { url: text }
          // On a URL, fetch title/thumbnail too (otherwise the card is empty).
          try {
            const videoId = extractVideoId(text)
            if (videoId) {
              const info = await yts({ videoId })
              if (info?.title) {
                video = { url: text, title: info.title, thumbnail: info.thumbnail, timestamp: info.timestamp }
              }
            }
          } catch {}
        } else {
          const search = await yts(text)
          if (!search || !search.videos.length) {
            return ctx.reply(xmdBox('❌ *ERROR*', ['No results found.']))
          }
          video = search.videos[0]
        }

        // Downloading card in the AHMED XMD box style.
        const caption =
          xmdBox('🎵 *SONG*', [
            `🎵 Title: ${video.title || video.url}`,
            `⏱️ Duration: ${video.timestamp || 'Unknown'}`,
            '⏳ Downloading...',
          ]) + '\nᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !'
        if (video.thumbnail) {
          await sock.sendMessage(ctx.jid, { image: { url: video.thumbnail }, caption }, { quoted: msg })
        } else {
          await ctx.reply(caption)
        }

        // Download chain: Izumi by URL -> Izumi by query -> Okatsu by URL.
        let audioData
        try {
          audioData = await getIzumiDownloadByUrl(video.url)
        } catch (e1) {
          console.error('[SONG] Izumi URL failed:', e1?.message || e1)
          try {
            audioData = await getIzumiDownloadByQuery(video.title || text)
          } catch (e2) {
            console.error('[SONG] Izumi query failed:', e2?.message || e2)
            try {
              audioData = await getOkatsuDownloadByUrl(video.url)
            } catch (e3) {
              console.error('[SONG] Okatsu failed:', e3?.message || e3)
              return ctx.reply(
                xmdBox('❌ *DOWNLOAD FAILED*', [
                  'Could not download this song right now.',
                  'Try .play2 instead — it uses a different source.',
                ])
              )
            }
          }
        }

        await sock.sendMessage(
          ctx.jid,
          {
            audio: { url: audioData.download || audioData.dl || audioData.url },
            mimetype: 'audio/mpeg',
            fileName: `${safeFileName(audioData.title || video.title)}.mp3`,
            ptt: false,
          },
          { quoted: msg }
        )
      },
    },
  ],
}
