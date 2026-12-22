'use strict'

/*
 * AHMED XMD — voice/video call (owner order 2026-12-15, TEST ONLY).
 *
 * .vcall <number>     — bot places a WhatsApp voice call and plays
 *                       assets/menu-audio/1.mp3 into it (looped).
 * .videocall <number> — bot places a WhatsApp video call and sends
 *                       assets/call-video.mp4 (picture + sound, looped).
 * .endcall            — hang up the current call.
 *
 * Engine: baileys-voip (Baileys 7.2 calls package) + node-datachannel
 * for the media relay. Everything is lazy-required inside the handler
 * so the WASM engine and native relay load ONLY when the owner first
 * runs a call command — idle bots pay nothing (lightweight rule).
 *
 * One call manager per socket (WeakMap), created on first use and
 * dropped when the socket is replaced on reconnect. One active call
 * per session number. Safety caps: 45s ring timeout, 2 minute max
 * call length, then the bot hangs up by itself.
 *
 * Incoming calls are NOT answered here. Baileys still emits its
 * 'call' event for every stanza, so the anti-call handler in main.js
 * keeps working exactly as before.
 */

const path = require('path')
const fs = require('fs')

const AUDIO_FILE = path.join(__dirname, '..', 'assets', 'menu-audio', '1.mp3')
const VIDEO_FILE = path.join(__dirname, '..', 'assets', 'call-video.mp4')
const RING_TIMEOUT_MS = 45_000
const MAX_CALL_MS = 120_000

const managers = new WeakMap() // sock -> CallManager
const activeCalls = new Map() // session number -> { call, players, timers }

function loadVoip() {
  if (!process.env.FFMPEG_PATH) {
    try {
      const ffmpegPath = require('ffmpeg-static')
      if (ffmpegPath) process.env.FFMPEG_PATH = ffmpegPath
    } catch {}
  }
  return require('baileys-voip')
}

function getManager(sock, voip) {
  let manager = managers.get(sock)
  if (!manager) {
    manager = voip.createCallManager(sock)
    manager.on('error', (err) => console.error('[vcall] manager error:', err?.message || err))
    managers.set(sock, manager)
  }
  return manager
}

function parseNumber(args, ctx) {
  let raw = String(args || '').replace(/[^0-9]/g, '')
  if (!raw) {
    const mentioned = ctx.mentionedJids ? ctx.mentionedJids() : []
    if (mentioned.length) raw = String(mentioned[0]).split('@')[0].replace(/[^0-9]/g, '')
  }
  if (raw.startsWith('0')) raw = '92' + raw.slice(1) // 03xx -> 92xx
  if (raw.length < 10 || raw.length > 15) return null
  return raw
}

function cleanup(number) {
  const entry = activeCalls.get(number)
  if (!entry) return
  activeCalls.delete(number)
  for (const t of entry.timers) clearTimeout(t)
  for (const p of entry.players) {
    try { p.stop() } catch {}
  }
}

async function placeCall(sock, args, ctx, video) {
  const number = ctx.session && ctx.session.number
  if (!number) return ctx.reply('❌ Session number not found.')

  const target = parseNumber(args, ctx)
  if (!target) {
    return ctx.reply(
      `📞 *Use:* ${ctx.prefix}${video ? 'videocall' : 'vcall'} 923001234567\n\nNumber country code ke saath do, jis par call receive karni hai.`
    )
  }
  if (target === String(number).replace(/[^0-9]/g, '')) {
    return ctx.reply('❌ Apne hi number par call nahi ho sakti. Dusra number do jis par call receive karni hai.')
  }
  if (activeCalls.has(number)) {
    return ctx.reply('📞 Ek call pehle se chal rahi hai. Pehle .endcall karo.')
  }
  const mediaFile = video ? VIDEO_FILE : AUDIO_FILE
  if (!fs.existsSync(mediaFile)) {
    return ctx.reply('❌ Call media file missing hai, call nahi ho sakti.')
  }

  let voip
  try {
    voip = loadVoip()
  } catch (err) {
    console.error('[vcall] engine load failed:', err?.message || err)
    return ctx.reply('❌ Call engine load nahi hua. Dobara try karo.')
  }

  await ctx.reply(`📞 *Calling ${target}…* ${video ? 'Video' : 'Voice'} call ja rahi hai, dusri taraf audio${video ? ' + video' : ''} chalega.`)

  let call
  try {
    const manager = getManager(sock, voip)
    call = await manager.place(`${target}@s.whatsapp.net`, video ? { video: true, fps: 15 } : {})
  } catch (err) {
    console.error('[vcall] place failed:', err?.message || err)
    return ctx.reply('❌ Call nahi lag saki. Number check karke dobara try karo.')
  }

  const players = []
  const timers = []
  const entry = { call, players, timers }
  activeCalls.set(number, entry)

  // Audio player subscribed BEFORE connect: playback starts the
  // moment the call goes Active. Idle -> replay (loop) while the
  // call is alive.
  const audioPlayer = voip.createAudioPlayer()
  players.push(audioPlayer)
  call.subscribe(audioPlayer)
  const playAudio = () => {
    if (!activeCalls.has(number)) return
    try { audioPlayer.play(voip.createAudioResource(mediaFile)) } catch {}
  }
  audioPlayer.on('idle', playAudio)
  audioPlayer.on('error', (err) => console.error('[vcall] audio player:', err?.message || err))
  playAudio()

  if (video) {
    const videoPlayer = voip.createVideoPlayer()
    players.push(videoPlayer)
    call.subscribe(videoPlayer)
    const playVideo = () => {
      if (!activeCalls.has(number)) return
      try {
        videoPlayer.play(
          voip.createVideoResource(VIDEO_FILE, {
            width: 640,
            height: 360,
            fps: 15,
            inputArgs: ['-stream_loop', '-1'],
          })
        )
      } catch {}
    }
    videoPlayer.on('idle', playVideo)
    videoPlayer.on('error', (err) => console.error('[vcall] video player:', err?.message || err))
    playVideo()
  }

  call.on('error', (err) => console.error('[vcall] call error:', err?.message || err))
  call.once(voip.CallStatus.Ended, () => {
    const wasActive = activeCalls.has(number)
    cleanup(number)
    if (wasActive) ctx.reply('📴 Call khatam ho gayi.').catch(() => {})
  })

  // Ring timeout: nobody picked up in 45s -> hang up ourselves.
  voip
    .entersState(call, voip.CallStatus.Active, RING_TIMEOUT_MS)
    .then(() => {
      ctx.reply('✅ Call connect ho gayi, audio chal raha hai. Band karne ke liye .endcall').catch(() => {})
      timers.push(
        setTimeout(() => {
          call.hangup().catch(() => {})
        }, MAX_CALL_MS)
      )
    })
    .catch(() => {
      if (activeCalls.has(number)) {
        ctx.reply('📴 Call connect nahi hui (koi jawab nahi).').catch(() => {})
        call.hangup().catch(() => {})
        cleanup(number)
      }
    })
}

module.exports = {
  commands: [
    {
      pattern: 'vcall',
      fromMe: true,
      desc: 'voice call a number, bot plays audio in the call (owner, test)',
      usage: '.vcall 923001234567',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => placeCall(sock, args, ctx, false),
    },
    {
      pattern: 'videocall',
      fromMe: true,
      desc: 'video call a number, bot sends video + audio (owner, test)',
      usage: '.videocall 923001234567',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => placeCall(sock, args, ctx, true),
    },
    {
      pattern: 'endcall',
      fromMe: true,
      desc: 'hang up the current voice/video call (owner, test)',
      usage: '.endcall',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        const number = ctx.session && ctx.session.number
        const entry = number && activeCalls.get(number)
        if (!entry) return ctx.reply('📴 Koi call nahi chal rahi.')
        cleanup(number)
        await entry.call.hangup().catch(() => {})
        return ctx.reply('📴 Call band kar di.')
      },
    },
  ],
}
