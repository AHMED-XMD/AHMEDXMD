// ============================================================
// AHMED XMD — plugins/cat-box.js
// ============================================================
// 📤 .upload / .uploadurl — unified upload (Ahmed's order
// 2026-12-05: ".tourl, .url, .upload — dono ka kam 1 he ho ga").
//
// All four upload commands (.tourl in plugins/imgdb-url.js,
// .url in plugins-xmd/mediax.js, .upload + .uploadurl here)
// are thin faces over ONE shared helper — lib/upload-host.js.
// Route evidence (one-off dynos ON ahmedxmd-test, 2026-12-05):
// direct Catbox from Heroku = HTTP 412 "Invalid uploader"
// (datacenter IP blocked); the davidcyriltech proxy = HTTP
// 200 with a real files.catbox.moe URL in ~0.5s — so the
// helper uploads via the proxy first, direct only as a
// last-resort fallback, and logs every attempt ([upload]).
//
// OUTPUT (Ahmed's spec, 2026-12-05): the old "CATBOX UPLOADER"
// card is GONE — no "Host: catbox.moe", no "By:" line, no
// uploader scene, and no waiting/edit message (the old edit
// truncated the URL to 30 chars + '...'). Now: a simple usage
// line when no media is given, and on success ONE branded
// AHMED XMD card with the complete, tappable URL.
// ============================================

const { xmd } = require('../xmd');
const { sendInteractiveMessage } = require('gifted-btns');
const axios = require('axios');
const path = require('path');
const { downloadContentFromMessage } = require('@whiskeysockets/baileys');
const config = require('../settings');
const { uploadBuffer, formatBytes, fileNameFor, mediaOf, streamToBuffer } = require('../lib/upload-host');

// ============================================
// 🎨 AHMED XMD HOUSE STYLE (banner + section box + footer)
// ============================================

const XMD_BANNER = `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛`;
const XMD_FOOTER = `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;
const _SC = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' };
function _tt(title) {
    return String(title).normalize('NFKC').split('').map((c) => (/[a-z]/i.test(c) ? _SC[c.toUpperCase()] : c)).join('');
}

function girlBox(title, rows) {
    const body = rows.map(([emoji, label, value]) =>
        `│ ◦ ${emoji} *${label}:* ${value || ''}`
    ).join('\n');
    return `${XMD_BANNER}
┌──── *${_tt(title)}* ────┐
${body}
└──────────────┘
${XMD_FOOTER}`;
}

const FAIL_LINE = `❌ Upload failed — the host did not return a link. Please try again.`;

// ── Success: ONE branded card (File / Size / full URL — no
// host talk) with Copy/Open buttons; plain reply fallback. ──
async function sendSuccess(client, from, reply, { fileName, size, url }) {
    const card = girlBox('📤 UPLOAD SUCCESSFUL', [
        ['📁', 'File', fileName],
        ['📦', 'Size', formatBytes(size)],
        ['🔗', 'URL', url]
    ]);
    try {
        await sendInteractiveMessage(client, from, {
            text: card,
            footer: ` ${config.BOT_NAME || 'AHMED XMD'}`,
            interactiveButtons: [
                {
                    name: 'cta_copy',
                    buttonParamsJson: JSON.stringify({
                        display_text: '📋 Copy URL',
                        copy_code: url
                    })
                },
                {
                    name: 'cta_url',
                    buttonParamsJson: JSON.stringify({
                        display_text: '🌐 Open Link',
                        url: url
                    })
                }
            ]
        });
    } catch (e) {
        console.error('[upload] Interactive send failed, replying plain:', e.message);
        return reply(card);
    }
}

// Download the media behind a resolved mediaOf() hit — the
// dispatcher's quoted.download() first, Baileys direct second.
async function downloadResolved(quotedCtx, media) {
    if (quotedCtx && typeof quotedCtx.download === 'function') {
        try {
            const b = await quotedCtx.download();
            if (b && b.length) return b;
        } catch (e) {
            console.error('[upload] quoted download failed:', e.message);
        }
    }
    const stream = await downloadContentFromMessage(media.node, media.kind);
    return streamToBuffer(stream);
}

// ============================================
// 📤 .upload — reply / attach media (or a file link) → URL
// ============================================

xmd({
    pattern: "upload",
    alias: ["catbox", "url", "uploadfile", "uploadmedia", "tohost"],
    desc: "Upload media (image/video/audio/document/sticker) and get its direct URL",
    category: "utility",
    react: "📤",
    filename: __filename
}, async (xmd, mek, m, {
    from,
    reply,
    isReply,
    quoted,
    text
}) => {
    const clearReact = async () => { try { await xmd.sendMessage(from, { react: { text: '', key: mek.key } }); } catch {} };
    try {
        const argText = String(text || '').trim();
        let buffer = null;
        let media = null;

        // ── 1) Replied-to media (any type) ──
        if (isReply && quoted) {
            media = mediaOf(quoted.msg) || mediaOf(quoted.data);
            if (media) {
                try {
                    buffer = await downloadResolved(quoted, media);
                } catch (e) {
                    console.error('[upload] Download error:', e.message);
                    return reply(`❌ Couldn't download that media. Please try again.`);
                }
            }
        }

        // ── 2) Media attached to the command message itself ──
        if (!buffer) {
            const own = mediaOf(mek && mek.message);
            if (own) {
                media = own;
                try {
                    const stream = await downloadContentFromMessage(own.node, own.kind);
                    buffer = await streamToBuffer(stream);
                } catch (e) {
                    console.error('[upload] Own media download error:', e.message);
                    return reply(`❌ Couldn't download that media. Please try again.`);
                }
            }
        }

        // ── 3) A file URL in the text ──
        let urlModeName = '';
        if (!buffer) {
            const urlMatch = argText.match(/https?:\/\/[^\s]+/i);
            if (urlMatch) {
                try {
                    const res = await axios.get(urlMatch[0], { responseType: 'arraybuffer', timeout: 60000 });
                    buffer = Buffer.from(res.data);
                    const mime = res.headers && res.headers['content-type'];
                    media = { node: {}, kind: 'document', mimeType: mime || '' };
                    try { urlModeName = decodeURIComponent(path.basename(new URL(urlMatch[0]).pathname)) || ''; } catch {}
                } catch (e) {
                    console.error('[upload] URL fetch error:', e.message);
                    return reply(`❌ Couldn't download that link. Please try again.`);
                }
            }
        }

        // ── Nothing usable → the simple usage line ──
        if (!buffer || !buffer.length) {
            return reply(`📤 Reply to a photo, video, audio, sticker or document with .upload — or send .upload <file link> — and I will send you its direct link.`);
        }

        const mimeType = (media && media.mimeType) || '';
        // An explicit filename argument (".upload name.jpg") wins;
        // a URL argument does not (it names the source, not a file).
        let fileName = '';
        if (!/https?:\/\//i.test(argText) && argText && !/\s/.test(argText) && /\.[a-z0-9]{2,5}$/i.test(argText)) {
            fileName = argText.slice(0, 120);
        }
        if (!fileName) fileName = urlModeName || fileNameFor(media && media.node, mimeType);

        await xmd.sendMessage(from, { react: { text: '⏳', key: mek.key } }).catch(() => {});

        let uploadUrl = null;
        try {
            uploadUrl = await uploadBuffer(buffer, fileName, mimeType);
        } catch (e) {
            console.error('[upload] Upload error:', e.message);
            await clearReact();
            if (e.tooLarge) return reply(`❌ That file is too large for the host.`);
            return reply(FAIL_LINE);
        }

        await sendSuccess(xmd, from, reply, { fileName, size: buffer.length, url: uploadUrl });
        await clearReact();

    } catch (error) {
        console.error('[upload] Error:', error);
        await clearReact();
        return reply(`❌ Something went wrong while uploading. Please try again.`);
    }
});

// ============================================
// 🔗 .uploadurl — a file link → fetch → upload → URL
// (same job, same helper, same card as .upload)
// ============================================

xmd({
    pattern: "uploadurl",
    alias: ["uploadfromurl", "urlupload", "uploadlink"],
    desc: "Upload a file from a link and get its direct URL",
    category: "utility",
    react: "🔗",
    filename: __filename
}, async (xmd, mek, m, { from, text, reply }) => {
    const clearReact = async () => { try { await xmd.sendMessage(from, { react: { text: '', key: mek.key } }); } catch {} };
    try {
        const url = String(text || '').trim();
        if (!url) {
            return reply(`🔗 Send .uploadurl <file link> and I will fetch it and send you its direct link.`);
        }
        if (!/^https?:\/\/.+/i.test(url)) {
            return reply(`❌ That doesn't look like a valid link.`);
        }

        await xmd.sendMessage(from, { react: { text: '⏳', key: mek.key } }).catch(() => {});

        // ── Fetch the file ──
        let buffer = null;
        let mimeType = '';
        let fileName = '';
        try {
            const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 60000 });
            buffer = Buffer.from(res.data);
            mimeType = res.headers && res.headers['content-type'] || '';
            try { fileName = decodeURIComponent(path.basename(new URL(url).pathname)) || ''; } catch {}
            if (!fileName) fileName = fileNameFor({}, mimeType);
        } catch (e) {
            console.error('[uploadurl] Fetch error:', e.message);
            await clearReact();
            if (e.code === 'ECONNABORTED') return reply(`❌ Download timed out. Please try again.`);
            if (e.response && e.response.status === 404) return reply(`❌ File not found at that link.`);
            return reply(`❌ Couldn't download that link. Please try again.`);
        }

        // ── Upload via the ONE shared helper ──
        let uploadUrl = null;
        try {
            uploadUrl = await uploadBuffer(buffer, fileName, mimeType);
        } catch (e) {
            console.error('[uploadurl] Upload error:', e.message);
            await clearReact();
            if (e.tooLarge) return reply(`❌ That file is too large for the host.`);
            return reply(FAIL_LINE);
        }

        await sendSuccess(xmd, from, reply, { fileName, size: buffer.length, url: uploadUrl });
        await clearReact();

    } catch (error) {
        console.error('[uploadurl] Error:', error);
        await clearReact();
        return reply(`❌ Something went wrong while uploading. Please try again.`);
    }
});

console.log('CATBOX UPLOADER plugin loaded!');
