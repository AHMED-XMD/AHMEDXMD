// ============================================================
// AHMED XMD — plugins/group-status.js
// ============================================================
// ============================================
// GROUP STATUS - AHMED XMD
// 👑 Developer: AHMED X
// 🔥 Post status updates to group story
// ============================================
// Extended 2026-12-05 (owner order): everything that can be
// shared on a WhatsApp status can go to the group status —
// text, image, video, audio/voice note, sticker, and forwarded
// CHANNEL (newsletter) posts (their media/text is re-shared).
// Sources: typed text · a replied message · media attached to
// the command message itself (caption command).
// Reworked 2026-12-05 (owner order): NO admin requirement —
// neither the sender nor the bot needs to be a group admin.
// Delivery uses the SAME mechanism as .gst/.gcs (groupx
// postGroupStatus via _internals): content wrapped in
// groupStatusMessageV2 with contextInfo.isGroupStatus, relayed
// to the group jid with the group-status meta node; the server
// is the judge. Sender gate mirrors .gst: owner only.
// ============================================

const { PassThrough } = require("stream");
const ffmpeg = require("fluent-ffmpeg");
const ffmpegStatic = require("ffmpeg-static");
const { downloadContentFromMessage } = require("@whiskeysockets/baileys");
const fs = require('fs');
const path = require('path');
const { xmd } = require('../xmd');
const config = require('../settings');
// The .gst/.gcs group-status sender (groupStatusMessageV2 wrap +
// relay with the meta node, no admin preflight) — .groupstatus
// posts through this exact function (owner order 2026-12-05).
const { postGroupStatus: postGroupStatusShared } = require('../plugins-xmd/groupx')._internals;

ffmpeg.setFfmpegPath(ffmpegStatic);

// ============================================
// 📁 TEMP DIRECTORY
// ============================================
const TEMP_DIR = path.join(__dirname, '../temp');
if (!fs.existsSync(TEMP_DIR)) fs.mkdirSync(TEMP_DIR, { recursive: true });

// ============================================
// 🎨 AHMED XMD HOUSE STYLE (banner + section box + footer)
// ============================================
const XMD_BANNER = `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛`;
const XMD_FOOTER = `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;
const _SC = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' };
function xmdBox(title, lines) {
    const t = String(title).normalize('NFKC').split('').map((c) => (/[a-z]/i.test(c) ? _SC[c.toUpperCase()] : c)).join('');
    return `${XMD_BANNER}\n┌──── *${t}* ────┐\n${lines.join('\n')}\n└──────────────┘\n${XMD_FOOTER}`;
}

// ============================================
// 🔧 HELPERS
// ============================================

function detectMediaType(message) {
    if (!message || typeof message !== "object") return null;
    if (message.imageMessage) return "image";
    if (message.videoMessage) return "video";
    if (message.audioMessage) return "audio";
    if (message.stickerMessage) return "sticker";
    return null;
}

function unwrapMessage(message) {
    let current = message;
    for (let i = 0; i < 4; i++) {
        const wrapper = current?.viewOnceMessageV2 ||
            current?.viewOnceMessage ||
            current?.viewOnceMessageV2Extension ||
            current?.ephemeralMessage ||
            current?.documentWithCaptionMessage;
        if (!wrapper?.message) break;
        current = wrapper.message;
    }
    return current;
}

// Plain text carried by a message node (plain or rich text).
function extractTextContent(message) {
    if (!message || typeof message !== "object") return null;
    if (typeof message.conversation === "string" && message.conversation.trim()) {
        return message.conversation;
    }
    const ext = message.extendedTextMessage;
    if (ext && typeof ext.text === "string" && ext.text.trim()) {
        return ext.text;
    }
    return null;
}

// A forwarded CHANNEL (newsletter) post carries
// contextInfo.forwardedNewsletterMessageInfo on the message (or
// on its media node). Returns { jid, name } or null.
function findNewsletterInfo(message) {
    if (!message || typeof message !== "object") return null;
    const infos = [];
    if (message.contextInfo) infos.push(message.contextInfo);
    for (const key of Object.keys(message)) {
        const node = message[key];
        if (node && typeof node === "object" && node.contextInfo) {
            infos.push(node.contextInfo);
        }
    }
    for (const ci of infos) {
        const n = ci.forwardedNewsletterMessageInfo;
        if (n && (n.newsletterJid || n.newsletterName)) {
            return { jid: n.newsletterJid || '', name: n.newsletterName || '' };
        }
    }
    return null;
}

async function downloadMedia(message, type) {
    const mediaMessage = message[`${type}Message`];
    if (!mediaMessage) throw new Error(`Missing ${type} message payload.`);

    const stream = await downloadContentFromMessage(mediaMessage, type);
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return Buffer.concat(chunks);
}

// NOTE: the old local postGroupStatus (plain sendMessage with
// isGroupStatus contextInfo — needed the bot to be a group admin)
// is GONE. Posting goes through groupx's postGroupStatusShared
// (groupStatusMessageV2 wrap + relay + meta node, no admin
// preflight), the exact mechanism .gst/.gcs use.

async function convertToVoiceNote(buffer) {
    return new Promise((resolve, reject) => {
        const input = new PassThrough();
        const output = new PassThrough();
        const chunks = [];
        input.end(buffer);

        output.on("data", (chunk) => chunks.push(chunk));
        ffmpeg(input)
            .noVideo()
            .audioCodec("libopus")
            .format("ogg")
            .audioChannels(1)
            .audioFrequency(48000)
            .on("error", reject)
            .on("end", () => resolve(Buffer.concat(chunks)))
            .pipe(output);
    });
}

async function generateWaveform(buffer, bars = 64) {
    return new Promise((resolve, reject) => {
        const input = new PassThrough();
        const chunks = [];
        input.end(buffer);

        ffmpeg(input)
            .audioChannels(1)
            .audioFrequency(16000)
            .format("s16le")
            .on("error", reject)
            .on("end", () => {
                const raw = Buffer.concat(chunks);
                const samples = Math.floor(raw.length / 2);
                if (!samples) return resolve(undefined);

                const amplitudes = [];
                for (let i = 0; i < samples; i++) {
                    amplitudes.push(Math.abs(raw.readInt16LE(i * 2)) / 32768);
                }

                const size = Math.floor(amplitudes.length / bars);
                if (!size) return resolve(undefined);
                const averages = Array.from({ length: bars }, (_, index) => {
                    const slice = amplitudes.slice(index * size, (index + 1) * size);
                    return slice.reduce((sum, value) => sum + value, 0) / slice.length;
                });
                const max = Math.max(...averages);
                if (!max) return resolve(undefined);

                resolve(Buffer.from(averages.map((value) => Math.floor((value / max) * 100))).toString("base64"));
            })
            .pipe()
            .on("data", (chunk) => chunks.push(chunk));
    });
}

// ============================================
// 📌 GROUP STATUS COMMAND
// ============================================

xmd({
    pattern: "groupstatus",
    alias: ["gcstatus", "gs", "gstatus", "gstory"],
    desc: "Post a status update to the group story",
    category: "group",
    react: "📝",
    filename: __filename
}, async (xmd, mek, m, {
    from,
    reply,
    text,
    isGroup,
    isOwner,
    isCreator,
    isReply,
    quoted,
    quotedMessage
}) => {
    try {
        // ── Group only ──
        if (!isGroup) {
            return reply(`❌ This command only works in groups.`);
        }

        // ── Owner only (mirrors .gst's fromMe model) ──
        // NO admin requirement: neither the sender nor the bot
        // needs to be a group admin — the groupx send path lets
        // the server judge (owner order 2026-12-05).
        if (!isOwner && !isCreator) {
            return reply(`🔒 This command is for the bot owner only.`);
        }

        const argsText = (text || '').trim();

        // ── Resolve the content to post ──
        // 1) media attached to the command message itself
        // 2) the replied (quoted) message — media, text, or a
        //    forwarded channel post (media/text re-shared)
        // 3) plain typed text
        let sourceMsg = null;      // message node holding media
        let mediaType = null;
        let statusText = null;     // text-status content
        let mediaCaption = '';     // caption for image/video
        let newsletter = null;     // channel info when source is a channel post

        const ownMsg = unwrapMessage(mek.message || {});
        const ownType = detectMediaType(ownMsg);

        if (ownType) {
            sourceMsg = ownMsg;
            mediaType = ownType;
            mediaCaption = argsText;
        } else if (isReply) {
            const rawQuoted = (quoted && quoted.msg) || quotedMessage || null;
            const q = unwrapMessage(rawQuoted || {});
            newsletter = findNewsletterInfo(q);
            const qType = detectMediaType(q);
            if (qType) {
                sourceMsg = q;
                mediaType = qType;
                const nodeCaption = q[`${qType}Message`]?.caption || '';
                mediaCaption = argsText || nodeCaption || '';
            } else {
                statusText = extractTextContent(q);
            }
        }

        if (!mediaType && !statusText && argsText) {
            statusText = argsText;
        }

        // ── Nothing usable ──
        if (!mediaType && !statusText) {
            const isDoc = isReply && !!unwrapMessage((quoted && quoted.msg) || quotedMessage || {})?.documentMessage;
            if (isDoc) {
                return reply(`❌ Documents can't go on a group status. Reply to a text, image, video, voice note or sticker instead.`);
            }
            return reply(xmdBox('GROUP STATUS', [
                '│ ◦ *Text:* .groupstatus <your text>',
                '│ ◦ *Media:* reply to an image, video, voice note or sticker with .groupstatus',
                '│ ◦ *Channel post:* reply to a forwarded channel post with .groupstatus',
                '│ ◦ *Attach:* send media with the caption .groupstatus'
            ]));
        }

        const typeLabel = mediaType
            ? mediaType[0].toUpperCase() + mediaType.slice(1)
            : 'Text';

        await reply(`⏳ Posting ${typeLabel.toLowerCase()} to the group status…`);

        try {
            // Delivery = the .gst/.gcs mechanism (groupx): content
            // wrapped in groupStatusMessageV2, relayed to THIS
            // group with the group-status meta node. No admin
            // preflight — the server is the judge.
            const _st0 = Date.now();
            if (statusText) {
                await postGroupStatusShared(xmd, from, {
                    content: { text: statusText },
                    isText: true
                });
            } else if (mediaType === "audio") {
                const buffer = await downloadMedia(sourceMsg, mediaType);
                if (!buffer?.length) throw new Error("empty media");
                const voiceNote = await convertToVoiceNote(buffer);
                const waveform = await generateWaveform(buffer).catch(() => undefined);
                await postGroupStatusShared(xmd, from, {
                    content: {
                        audio: voiceNote,
                        mimetype: "audio/ogg; codecs=opus",
                        ptt: true,
                        waveform
                    },
                    isText: false
                });
            } else if (mediaType === "sticker") {
                const buffer = await downloadMedia(sourceMsg, mediaType);
                if (!buffer?.length) throw new Error("empty media");
                await postGroupStatusShared(xmd, from, {
                    content: { sticker: buffer },
                    isText: false
                });
            } else {
                const buffer = await downloadMedia(sourceMsg, mediaType);
                if (!buffer?.length) throw new Error("empty media");
                await postGroupStatusShared(xmd, from, {
                    content: {
                        [mediaType]: buffer,
                        caption: mediaCaption || undefined
                    },
                    isText: false
                });
            }
            console.log(`[PIPE] groupstatus send type=${statusText ? 'TEXT' : mediaType.toUpperCase()} ms=${Date.now() - _st0}`);
        } catch (error) {
            console.error(`[GroupStatus] ${typeLabel} post error:`, error);
            return reply(`❌ Could not post that to the group status. Please try again in a moment.`);
        }

        await xmd.sendMessage(from, { react: { text: '✅', key: mek.key } }).catch(() => {});

        const lines = [`│ ◦ *Posted:* ${typeLabel} group status`];
        if (newsletter && newsletter.name) {
            lines.push(`│ ◦ *Channel:* ${newsletter.name}`);
        }
        return reply(xmdBox('GROUP STATUS', lines));

    } catch (error) {
        console.error('GroupStatus Error:', error);
        return reply(`❌ Could not post that to the group status. Please try again in a moment.`);
    }
});

console.log('GROUP STATUS plugin loaded!');
