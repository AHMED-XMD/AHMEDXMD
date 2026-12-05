// ============================================================
// AHMED XMD — plugins/imgdb-url.js
// ============================================================
// 📁 .tourl — MEDIA TO URL (unified upload, Ahmed's order
// 2026-12-05: ".tourl, .url, .upload — dono ka kam 1 he ho ga").
//
// HISTORY:
//  • Originally ImgBB with a hardcoded key ImgBB has BANNED
//    (HTTP 400 code 103) — every upload failed.
//  • 4be2eb9 moved it to direct Catbox first + proxy fallback.
//    Dyno evidence (2026-12-05, one-off dynos ON ahmedxmd-test):
//    direct Catbox from Heroku = HTTP 412 "Invalid uploader"
//    (datacenter IP blocked, any UA); the davidcyriltech proxy
//    = HTTP 200 with a real files.catbox.moe URL in ~0.5s.
//  • NOW: this handler is one of four thin faces (.tourl here,
//    .url in plugins-xmd/mediax.js, .upload/.uploadurl in
//    plugins/cat-box.js) over ONE shared helper —
//    lib/upload-host.js (proxy primary, direct fallback,
//    [upload]-tagged logging on every attempt). All media
//    types work: image, video, sticker, audio/voice, document.
//    Output per Ahmed's spec: NO host-talk card — a simple
//    usage line when no media is given, and on success the
//    AHMED XMD branded card with the complete tappable URL.
// ============================================

const axios = require("axios");
const { xmd } = require("../xmd");
const { sendButtons } = require('gifted-btns');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const { uploadBuffer, xmdBox, formatBytes, fileNameFor, mediaOf, streamToBuffer } = require('../lib/upload-host');

const USAGE = `📤 Reply to a photo, video, audio, sticker or document with .tourl — or send .tourl <file link> — and I will send you its direct link.`;
const FAIL_LINE = `❌ Upload failed — the host did not return a link. Please try again.`;

// Download the media behind a resolved mediaOf() hit. Prefers the
// dispatcher's quoted.download() (it knows the quoted node), then
// falls back to a direct Baileys download of the node itself.
async function downloadResolved(quotedCtx, media) {
    if (quotedCtx && typeof quotedCtx.download === 'function') {
        try {
            const b = await quotedCtx.download();
            if (b && b.length) return b;
        } catch (e) {
            console.error('[tourl] quoted download failed:', e.message);
        }
    }
    const stream = await downloadContentFromMessage(media.node, media.kind);
    return streamToBuffer(stream);
}

xmd({
    'pattern': "tourl",
    'alias': ["imgtourl", "imgurl", "url", "geturl", "upload"],
    'react': '🖼️',
    'desc': "Upload media (image/video/sticker/audio/document) and get its direct URL",
    'category': "utility",
    'use': ".tourl [reply to media] or .tourl <file url>",
    'filename': __filename
}, async (client, message, match, context) => {
    const { from, reply, quoted, isReply } = context;
    try {
        const query = String(context.text || context.q || '').trim();

        let buffer = null;
        let media = null;
        let caption = '';

        // ── 1) Replied-to media (any type) ──
        if (isReply && quoted) {
            media = mediaOf(quoted.msg) || mediaOf(quoted.data);
            if (media) {
                caption = media.node.caption || '';
                try {
                    buffer = await downloadResolved(quoted, media);
                } catch (e) {
                    console.error('[tourl] Download error:', e.message);
                    return reply(`❌ Couldn't download that media. Please try again.`);
                }
            }
        }

        // ── 2) Media attached to the command message itself ──
        if (!buffer) {
            const own = mediaOf(message && message.message);
            if (own) {
                media = own;
                caption = own.node.caption || '';
                try {
                    const stream = await downloadContentFromMessage(own.node, own.kind);
                    buffer = await streamToBuffer(stream);
                } catch (e) {
                    console.error('[tourl] Own media download error:', e.message);
                    return reply(`❌ Couldn't download that media. Please try again.`);
                }
            }
        }

        // ── 3) A file URL in the text ──
        if (!buffer) {
            const urlMatch = query.match(/https?:\/\/[^\s]+/i);
            if (urlMatch) {
                try {
                    const res = await axios.get(urlMatch[0], { responseType: 'arraybuffer', timeout: 30000 });
                    buffer = Buffer.from(res.data);
                    const mime = res.headers && res.headers['content-type'];
                    media = { node: {}, kind: 'document', mimeType: mime || '' };
                } catch (e) {
                    console.error('[tourl] URL fetch error:', e.message);
                    return reply(`❌ Couldn't download that link. Please try again.`);
                }
            }
        }

        // ── Nothing usable → the simple usage line ──
        if (!buffer || !buffer.length) {
            return reply(USAGE);
        }

        const mimeType = (media && media.mimeType) || '';
        const fileName = fileNameFor(media && media.node, mimeType);

        // ── Upload via the ONE shared helper ──
        let resultUrl = null;
        try {
            resultUrl = await uploadBuffer(buffer, fileName, mimeType);
        } catch (e) {
            console.error('[tourl] Upload error:', e.message);
            if (e.tooLarge) return reply(`❌ That file is too large for the host.`);
            return reply(FAIL_LINE);
        }

        // ── Success: branded card, complete URL, no host talk ──
        const lines = [];
        if (caption) lines.push(`│ ◦ 📝 *Caption:* ${caption}`);
        lines.push(`│ ◦ 📁 *File:* ${fileName}`);
        lines.push(`│ ◦ 📦 *Size:* ${formatBytes(buffer.length)}`);
        lines.push(`│ ◦ 🔗 *URL:* ${resultUrl}`);
        const card = xmdBox('MEDIA TO URL', lines);

        try {
            await sendButtons(client, from, {
                title: '',
                text: card,
                buttons: [
                    {
                        name: 'cta_copy',
                        buttonParamsJson: JSON.stringify({
                            display_text: '📋 Copy URL',
                            copy_code: resultUrl
                        })
                    },
                    {
                        name: 'cta_url',
                        buttonParamsJson: JSON.stringify({
                            display_text: '🌐 Open Link',
                            url: resultUrl
                        })
                    }
                ]
            });
        } catch (e) {
            console.error('[tourl] Button send failed, replying plain:', e.message);
            return reply(card);
        }

    } catch (error) {
        console.error('[tourl] Error:', error);
        return reply(`❌ Something went wrong while uploading that. Please try again.`);
    }
});
