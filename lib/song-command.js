'use strict'

const { mediaSessionId, runMediaJob } = require('./media-budget')

const MAX_SECONDS = 15 * 60
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/

// House typography (same bold-sans as the menu in core.js).
function boldSans(str) {
  return [...String(str)]
    .map((ch) => {
      const c = ch.codePointAt(0)
      if (c >= 65 && c <= 90) return String.fromCodePoint(0x1d5d4 + c - 65)
      if (c >= 97 && c <= 122) return String.fromCodePoint(0x1d5ee + c - 97)
      if (c >= 48 && c <= 57) return String.fromCodePoint(0x1d7ec + c - 48)
      return ch
    })
    .join('')
}

// Menu-style card: banner box + section box + footer (core.js menu).
function menuCard(botName, section, rows) {
  const title = `✨ ${boldSans(String(botName || 'AHMED XMD').toUpperCase())} ✨`
  const titleLen = [...title].length
  const bannerMid =
    '┃' + ' '.repeat(6) + title + ' '.repeat(Math.max(0, 28 - 6 - titleLen)) + '┃'
  return [
    '┏━━━━━━━━━━━━━━━━━━━━━━━━┓',
    bannerMid,
    '┗━━━━━━━━━━━━━━━━━━━━━━━━┛',
    '',
    `┌──── *${section}* ────┐`,
    ...rows,
    '└━━━━━━━━━━━━━━━━━━━━━━━━┘',
    '',
    '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !',
  ].join('\n')
}

function safeFileName(name) {
  return String(name || 'song').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 80) || 'song'
}

function approvedTracks(input, idPattern = VIDEO_ID) {
  // Empty by default on TEST. The operator supplies only video IDs for
  // recordings they own or have permission to redistribute.
  return new Set(String(input ?? '').slice(0, 3200).split(',')
    .map(s => s.trim()).filter(s => idPattern.test(s)).slice(0, 250))
}

function createSongHandler({ label, command, search, fetchMp3, fetchPoster, allowedIds = process.env.XMD_SONG_ALLOWED_VIDEO_IDS ?? process.env.XMD_AZBRY_ALLOWED_VIDEO_IDS, runJob = runMediaJob, allowTrack, usage = `Usage: .${command} <song name or YouTube link>` }) {
  const allowed = typeof allowTrack === 'function' ? { has: allowTrack } : approvedTracks(allowedIds)
  return async function playSong(sock, msg, args, ctx) {
    const reply = (head, lines) => ctx.reply(menuCard(ctx.session?.settings?.botName, head.replace(/\*/g, ''), lines.map(line => `│ ${line}`)))
    try {
      const query = typeof args === 'string' ? args.trim() : ''
      if (!query) return await reply('🎵 *' + label + '*', [usage])
      const found = await search(query)
      if (found.status === 'invalid-spotify') return await reply('❌ *INVALID LINK*', ['Use an open.spotify.com track link or search by song title.'])
      if (found.status === 'invalid') return await reply('❌ *INVALID LINK*', ['Use a valid YouTube video URL or search by title.'])
      if (found.status === 'link') {
        const { title, artist, link, service } = found.hit
        return await reply('🎵 *TRACK FOUND*', [
          title + (artist ? ` — ${artist}` : ''),
          service === 'Spotify' ? 'Listen on Spotify:' : 'Listen on Apple Music:', link,
          'Audio file delivery is unavailable for this result.',
        ])
      }
      if (found.status === 'empty') return await reply('❌ *NOT FOUND*', ['No results found for that name.'])
      if (found.status !== 'match' && found.status !== 'link-only') {
        return await reply('⚠️ *SEARCH UNAVAILABLE*', ['Song search is temporarily unavailable.', 'Please try again shortly.'])
      }

      const hit = found.hit
      const title = hit.title || 'YouTube video'
      const nameAndLink = [title + (hit.author ? ` — ${hit.author}` : ''), hit.url]
      const attachAudio = allowed.has(hit.id) && !(hit.seconds > MAX_SECONDS)
      const status = menuCard(ctx.session?.settings?.botName, label, [
        `│ 🎧 *Title:* ${title}`,
        ...(hit.author ? [`│ 👤 *Artist / Channel:* ${hit.author}`] : []),
        ...(hit.timestamp ? [`│ ⏱️ *Duration:* ${hit.timestamp}`] : []),
        ...(hit.album ? [`│ 💿 *Album:* ${hit.album}`] : []),
        ...(hit.views ? [`│ 👁️ *Views:* ${hit.views}`] : []),
        ...(hit.description ? [`│ *Description:* ${hit.description}`] : []),
        ...(!attachAudio ? [`│ *Watch:* ${hit.url}`,
          hit.seconds > MAX_SECONDS && allowed.has(hit.id)
            ? '│ Audio file exceeds the 15-minute limit.' : '│ Audio file unavailable for this track.'] : []),
      ])
      try {
        return await runJob(mediaSessionId(sock), async () => {
          let sentPreview = false
          if (typeof fetchPoster === 'function') {
            try {
              const image = await fetchPoster(hit.id, hit)
              await sock.sendMessage(ctx.jid, { image, caption: status }, { quoted: msg })
              sentPreview = true
            } catch {}
          }
          if (!sentPreview) {
            try { await ctx.reply(status) } catch {}
          }
          if (!attachAudio) return
          const audio = await fetchMp3({ expectedVideoId: hit.id })
          if (!Buffer.isBuffer(audio) || !audio.length) throw Error('audio unavailable')
          if (hit.id === 'sMcWOaJFuw0' || hit.id === '12yb2l6pa0AQgMacytK57O') {
            await ctx.reply('Carefree by Kevin MacLeod (Incompetech). MP3 audio. Source: https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1400037 · CC BY 4.0: https://creativecommons.org/licenses/by/4.0/')
          }
          await sock.sendMessage(ctx.jid, {
            audio, mimetype: 'audio/mpeg', fileName: `${safeFileName(hit.title)}.mp3`, ptt: false,
          }, { quoted: msg })
        })
      } catch (error) {
        if (error?.code === 'MEDIA_BUSY') {
          return await reply('⏳ *BUSY*', ['Another media request is running. Please try again in a moment.'])
        }
        if (error?.code === 'MEDIA_TOO_LARGE' || error?.code === 'AUDIO_TOO_LARGE') {
          return await reply('❌ *TOO LARGE*', [...nameAndLink, 'The audio file exceeds the bot’s size limit.'])
        }
        return await reply('⚠️ *AUDIO UNAVAILABLE*', [...nameAndLink, 'The audio service could not deliver this file right now.'])
      }
    } catch {
      try { await reply('⚠️ *UNAVAILABLE*', ['This request could not be completed. Please try again shortly.']) } catch {}
    }
  }
}

module.exports = { createSongHandler, menuCard, approvedTracks }
