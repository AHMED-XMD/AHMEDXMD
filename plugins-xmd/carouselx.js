'use strict'

/*
 * AHMED XMD — TEST BUILD ONLY: .menus (owner order 2026-12-05;
 * renamed from .carousel the same day on Ahmed's order, then
 * .cmenu → .menus later the same day on Ahmed's order).
 * Sends ONE interactive carousel message whose cards are the bot's
 * MENU SECTIONS — one card per section, same names and order as
 * .menu, built live from the same catalog core.js serves .menu and
 * /commands from, so the cards can never drift from the menu.
 * Every card's header image is the SAME banner .menu sends
 * (assets/start-banner.jpg, reached through core.js menuKit), and
 * every card has ONE quick-reply button whose id is the text
 * "<prefix>menu <section>": a tap comes back as exactly that message
 * body (main.js extractMessageBody reads the native-flow params id),
 * so it dispatches straight into .menu <section> and replies with
 * that section's full command list in the standard style.
 * Ahmed picks the final buttons after seeing this version.
 * NOT for the fleet until Ahmed approves the look.
 */

const { generateWAMessageContent, generateWAMessageFromContent, proto } = require('@whiskeysockets/baileys')
const core = require('./core')
const { withMessageSecret } = require('../lib/relay-secret')

// Card bodies stay compact: the first names, ONE PER LINE in menu
// typography (flowing them on one line read jumbled — Ahmed's fix),
// the rest behind the card's button (which returns the full list).
const MAX_NAMES_PER_CARD = 10

// Pure card-data builder (exported for offline checks): catalog
// sections in, card descriptors out. Mirrors buildMenu's display —
// 'menu'/'allmenu' themselves are never listed — and drops any
// section the filter leaves empty.
function buildSectionCards(sections, prefix) {
  const kit = core.menuKit
  const cards = []
  for (const sec of sections || []) {
    const names = (sec.commands || [])
      .map((c) => String(c.name || '').toLowerCase())
      .filter((n) => n && n !== 'menu' && n !== 'allmenu')
    if (!names.length) continue
    const shown = names.slice(0, MAX_NAMES_PER_CARD)
    const lines = [
      `┌───〔 *${kit.boldSerif(sec.title || String(sec.id).toUpperCase())}* 〕───`,
      ...shown.map((n) => `${prefix}${kit.smallCaps(n)}`),
    ]
    if (names.length > shown.length) {
      lines.push(`… +${names.length - shown.length} more — tap the button for the full list`)
    }
    cards.push({
      id: sec.id,
      title: sec.title || String(sec.id).toUpperCase(),
      count: names.length,
      body: lines.join('\n'),
      buttonId: `${prefix}menu ${sec.id}`,
    })
  }
  return cards
}

module.exports = {
  commands: [
    {
      pattern: 'menus',
      fromMe: true,
      desc: 'menu sections as a swipeable carousel (owner)',
      usage: '.menus',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        if (typeof sock.waUploadToServer !== 'function') {
          return ctx.reply('❌ Carousel is not available on this connection.')
        }
        const kit = core.menuKit
        const banner = kit.getBanner()
        if (!banner) return ctx.reply('❌ Menu banner image is missing, so the carousel cannot be built.')
        const s = ctx.session.settings
        const prefix = typeof s.prefix === 'string' ? s.prefix : '.'
        let catalog = null
        try { catalog = core.getCatalog() } catch (e) {}
        const data = buildSectionCards(catalog?.sections, prefix)
        if (!data.length) return ctx.reply('❌ No menu sections found.')
        // Upload the banner ONCE — every card references the same
        // uploaded imageMessage, exactly the picture .menu sends.
        const content = await generateWAMessageContent({ image: banner }, { upload: sock.waUploadToServer })
        if (!content?.imageMessage) return ctx.reply('❌ Carousel image upload failed.')
        const cards = data.map((c) => ({
          header: {
            title: c.title,
            subtitle: c.count === 1 ? '1 command' : `${c.count} commands`,
            imageMessage: content.imageMessage,
            hasMediaAttachment: true,
          },
          body: { text: c.body },
          footer: { text: '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !' },
          nativeFlowMessage: {
            buttons: [
              {
                name: 'quick_reply',
                buttonParamsJson: JSON.stringify({ display_text: 'View Commands', id: c.buttonId }),
              },
            ],
            messageParamsJson: '{}',
          },
        }))
        const botTitle = `✨ ${kit.boldSans((s.botName || 'AHMED XMD').toUpperCase())} ✨`
        const waMsg = generateWAMessageFromContent(
          ctx.jid,
          {
            viewOnceMessage: {
              message: {
                messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
                interactiveMessage: proto.Message.InteractiveMessage.fromObject({
                  body: {
                    text:
                      `${botTitle}\n\n` +
                      '📂 *Menu Sections*\n' +
                      'Swipe the cards — one card per menu section, under the same banner as .menu. ' +
                      'Tap *View Commands* on a card to get that section\'s full command list.',
                  },
                  footer: { text: '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !' },
                  header: { hasMediaAttachment: false },
                  carouselMessage: { cards },
                }),
              },
            },
          },
          { quoted: msg }
        )
        withMessageSecret(waMsg.message) // relay visibility fix 2026-12-05 (lib/relay-secret.js)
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
        // NO companion text message — the carousel goes out alone
        // (Ahmed's order: the extra "sent" line above it must not be sent).
      },
    },
  ],
}

module.exports.buildSectionCards = buildSectionCards
