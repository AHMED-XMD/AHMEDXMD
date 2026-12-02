'use strict'

/*
 * AHMED XMD — TEST BUILD ONLY: .carousel demo (Ahmed's order
 * 2026-11-30). Sends ONE interactive carousel message: swipeable
 * image cards, each with a title, body text and quick-reply
 * buttons, built with generateWAMessageContent +
 * InteractiveMessage.carouselMessage and relayed with the
 * native_flow biz nodes (the shape WhatsApp Business uses).
 * Card art is generated locally with sharp — no external fetch.
 * NOT for the fleet until Ahmed approves the look.
 */

const { generateWAMessageContent, generateWAMessageFromContent, proto } = require('@whiskeysockets/baileys')
const sharp = require('sharp')

const CARDS = [
  { title: 'AHMED XMD', body: 'A powerful WhatsApp bot — fast, free, and packed with features.', c1: '#0f2027', c2: '#2c5364', accent: '#f5c542', glyph: 'X' },
  { title: 'View-Once Opener', body: '.vv — open any view-once photo or video again.', c1: '#1a2a6c', c2: '#b21f1f', accent: '#ffffff', glyph: 'VV' },
  { title: 'Sticker Packs', body: '.tgs — a full Telegram sticker pack in a single message.', c1: '#134e5e', c2: '#71b280', accent: '#ffe259', glyph: 'TG' },
  { title: 'Group Power', body: 'Antilink, adminlock, antitag — your group, fully under control.', c1: '#41295a', c2: '#2f0743', accent: '#ff9a9e', glyph: 'GP' },
]

async function cardImage(card) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${card.c1}"/>
      <stop offset="1" stop-color="${card.c2}"/>
    </linearGradient>
  </defs>
  <rect width="1080" height="1080" fill="url(#g)"/>
  <circle cx="540" cy="430" r="215" fill="none" stroke="${card.accent}" stroke-width="10" opacity="0.9"/>
  <text x="540" y="505" font-family="DejaVu Sans, sans-serif" font-size="190" font-weight="bold" fill="${card.accent}" text-anchor="middle">${card.glyph}</text>
  <text x="540" y="830" font-family="DejaVu Sans, sans-serif" font-size="72" font-weight="bold" fill="#ffffff" text-anchor="middle">${card.title}</text>
  <text x="540" y="915" font-family="DejaVu Sans, sans-serif" font-size="40" fill="#ffffff" opacity="0.75" text-anchor="middle">AHMED XMD</text>
</svg>`
  return sharp(Buffer.from(svg)).jpeg({ quality: 88 }).toBuffer()
}

module.exports = {
  commands: [
    {
      pattern: 'carousel',
      fromMe: true,
      desc: 'test: swipeable image carousel (owner)',
      usage: '.carousel',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        if (typeof sock.waUploadToServer !== 'function') {
          return ctx.reply('❌ Carousel is not available on this connection.')
        }
        const cards = []
        for (let i = 0; i < CARDS.length; i++) {
          const card = CARDS[i]
          const buf = await cardImage(card)
          const content = await generateWAMessageContent({ image: buf }, { upload: sock.waUploadToServer })
          if (!content?.imageMessage) return ctx.reply('❌ Carousel image upload failed.')
          cards.push({
            header: {
              title: card.title,
              subtitle: '',
              imageMessage: content.imageMessage,
              hasMediaAttachment: true,
            },
            body: { text: card.body },
            footer: { text: 'AHMED XMD' },
            nativeFlowMessage: {
              buttons: [
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({ display_text: 'Open', id: `car_open_${i}` }),
                },
                {
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({ display_text: 'Menu', id: 'car_menu' }),
                },
              ],
              messageParamsJson: '{}',
            },
          })
        }
        const waMsg = generateWAMessageFromContent(
          ctx.jid,
          {
            viewOnceMessage: {
              message: {
                messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
                interactiveMessage: proto.Message.InteractiveMessage.fromObject({
                  body: { text: '🎠 *AHMED XMD Carousel*\nSwipe to browse the cards 👉' },
                  footer: { text: 'AHMED XMD' },
                  header: { hasMediaAttachment: false },
                  carouselMessage: { cards },
                }),
              },
            },
          },
          { quoted: msg }
        )
        await sock.relayMessage(ctx.jid, waMsg.message, {
          messageId: waMsg.key.id,
          additionalNodes: [
            {
              tag: 'biz',
              attrs: {},
              content: [
                {
                  tag: 'interactive',
                  attrs: { type: 'native_flow', v: '1' },
                  content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }],
                },
              ],
            },
          ],
        })
        await ctx.reply('🎠 Carousel sent — swipe the cards.')
      },
    },
  ],
}
