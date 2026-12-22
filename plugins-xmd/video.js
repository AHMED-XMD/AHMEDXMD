'use strict'

const axios = require('axios')
const { mediaSessionId, runMediaJob } = require('../lib/media-budget')
const { createYTVClient, decideSearch, parseInput, videoUrl } = require('../lib/ytv-video')

const provider = createYTVClient(axios)

const { menuCard } = require('../lib/song-command')
function box(ctx, title, lines) {
  return menuCard(ctx.session?.settings?.botName, title, lines.map(line => `│ ${line}`))
}

const CREDITS = new Map([
  ['sMcWOaJFuw0', {
    title: 'Carefree', channel: 'Kevin MacLeod / Incompetech',
    source: 'https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1400037',
    license: 'CC BY 4.0 — https://creativecommons.org/licenses/by/4.0/',
  }],
  ['YE7VzlLtp-4', {
    title: 'Big Buck Bunny', channel: 'Blender Foundation',
    source: 'https://peach.blender.org/about/',
    license: 'CC BY 3.0 — https://creativecommons.org/licenses/by/3.0/',
  }],
])

function videoLines(hit) {
  const credit = CREDITS.get(hit.id)
  return [
    `*Title:* ${credit?.title || hit.title || 'YouTube video'}`,
    ...((credit?.channel || hit.channel) ? [`*Creator:* ${credit?.channel || hit.channel}`] : []),
    ...(hit.duration ? [`*Duration:* ${hit.duration}`] : []),
    `*Watch:* ${videoUrl(hit.id)}`,
    ...(credit ? [`*Source:* ${credit.source}`, `*License:* ${credit.license}`] : []),
  ]
}

function fileName(hit) {
  const title = CREDITS.get(hit.id)?.title || hit.title || 'video'
  return (title.replace(/[\\/:*?"<>|]/g, '').slice(0, 70).trim() || 'video') + '.mp4'
}

async function showPreview(sock, msg, ctx, hit, lines) {
  const caption = box(ctx, 'VIDEO', lines)
  try {
    const image = await provider.poster(hit.id)
    await sock.sendMessage(ctx.jid, { image, caption }, { quoted: msg })
    return
  } catch {}
  try { await ctx.reply(caption) } catch {}
}

async function findDirect(id) {
  const credit = CREDITS.get(id)
  if (credit) return { id, title: credit.title, channel: credit.channel }
  try {
    const hit = (await provider.search(id)).find(row => row.id === id)
    if (hit) return hit
  } catch {}
  return { id }
}

async function sendVideo(sock, msg, ctx, hit) {
  const lines = videoLines(hit)
  try {
    return await runMediaJob(mediaSessionId(sock), async () => {
      await showPreview(sock, msg, ctx, hit, [...lines, '*Status:* Preparing 360p MP4…'])
      const video = await provider.mp4(hit.id)
      await sock.sendMessage(ctx.jid, {
        video, mimetype: 'video/mp4', fileName: fileName(hit),
        caption: box(ctx, 'VIDEO', [...lines, '*Format:* MP4 conversion · 360p']),
      }, { quoted: msg })
    })
  } catch (error) {
    if (error?.code === 'MEDIA_BUSY') {
      return ctx.reply(box(ctx, 'BUSY', ['Another media request is running. Please try again shortly.']))
    }
    if (error?.code === 'MEDIA_TOO_LARGE') {
      return ctx.reply(box(ctx, 'VIDEO TOO LARGE', [...lines, 'The 360p file is over the 20 MiB limit.']))
    }
    return ctx.reply(box(ctx, 'VIDEO UNAVAILABLE', [...lines, 'The service could not deliver this file right now.']))
  }
}

module.exports = {
  commands: [
    {
      pattern: 'video',
      aliases: ['ytv', 'ytvideo'],
      fromMe: false,
      desc: 'find and send YouTube videos in 360p',
      usage: '.video <name or YouTube link>',
      type: 'download',
      handler: async (sock, msg, args, ctx) => {
        const input = parseInput(args)
        if (input.kind === 'empty') return ctx.reply(box(ctx, 'VIDEO', ['Usage: *.video <name or YouTube link>*']))
        if (input.kind === 'invalid') return ctx.reply(box(ctx, 'INVALID LINK', ['Use a valid YouTube video link or search by title.']))
        if (input.kind === 'id') return sendVideo(sock, msg, ctx, await findDirect(input.id))

        let hits
        try { hits = await provider.search(input.query) }
        catch {
          return ctx.reply(box(ctx, 'SEARCH UNAVAILABLE', ['Video search is temporarily unavailable.', 'You can still send an exact YouTube link.']))
        }
        if (!hits.length) return ctx.reply(box(ctx, 'NOT FOUND', ['No videos found. Try a different title.']))
        const { match, choices } = decideSearch(input.query, hits)
        if (match) return sendVideo(sock, msg, ctx, match)
        return ctx.reply(box(ctx, 'CHOOSE A VIDEO', [
          'Reply with .video and the exact link you want.',
          ...choices.flatMap((hit, index) => [
            `${index + 1}. ${hit.title}${hit.channel ? ' — ' + hit.channel : ''}`,
            videoUrl(hit.id),
          ]),
        ]))
      },
    },
  ],
}
