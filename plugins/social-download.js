// ============================================================
// AHMED XMD — plugins/social-download.js
// ============================================================
// ============================================
// DOWNLOAD COMMANDS - AHMED XMD
// 👑 Developer: AHMED X
// Girl Power Mode: ON
// ============================================

const { xmd } = require('../xmd');
const axios = require('axios');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Transform } = require('stream');
const { pipeline } = require('stream').promises;
const { fakevCard } = require('../lib/fakevCard');
const config = require('../config');

// ============================================
// 📌 API
// ============================================

function boldSerif(str) {
    const A = 0x1d400, a = 0x1d41a, n = 0x1d7ce;
    return String(str).replace(/[A-Za-z0-9]/g, (c) => {
        if (c >= 'A' && c <= 'Z') return String.fromCodePoint(A + c.charCodeAt(0) - 65);
        if (c >= 'a' && c <= 'z') return String.fromCodePoint(a + c.charCodeAt(0) - 97);
        return String.fromCodePoint(n + c.charCodeAt(0) - 48);
    });
}

function girlBox(title, rows) {
    const body = rows.map(([emoji, label, value]) => 
        `│ ${emoji} *${label}:* ${value || ''}`
    ).join('\n');
    return `
┌─── ❖ *${boldSerif(title)}* ❖ ───┐
${body}
└━━━━━━━━━━━━━━━━━━━━━━━━┘

> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !
`;
}
// ============================================
// 📘 FACEBOOK DOWNLOAD
// ============================================
xmd({
    pattern: "fb",
    alias: ["facebook", "fbdl"],
    desc: "Download Facebook video",
    category: "download",
    react: "📥",
    filename: __filename
}, async (xmd, mek, m, { from, q, reply }) => {
    try {
        if (!q) {
            return reply(
                "Please provide a Facebook video link.\n\n" +
                "Example: .fb https://facebook.com/xxxx"
            );
        }

        // Facebook URL check
        if (
            !q.includes("facebook.com") &&
            !q.includes("fb.watch")
        ) {
            return reply("That is not a valid Facebook URL");
        }

        await xmd.sendMessage(from, {
            react: {
                text: "📥",
                key: mek.key
            }
        });

        // X CASPER Facebook API (fb.xcasper.space) — /scrape-best returns
        // candidate media URLs, but WhatsApp's own downloader cannot fetch
        // its "chosen" artplayer stream URL (live failure 2026-11-26:
        // "Failed to fetch stream from artplayer.org..."). So the bot
        // downloads the video itself (browser headers, 100MB cap, HTML
        // rejected) and sends the file — the same pattern as .play2.
        // SilvaTechs is the fallback provider.
        const failBox = (note) =>
            `┌─── ❖ *${boldSerif('FACEBOOK VIDEO')}* ❖ ───┐\n` +
            `│ ❌ *Status:* Download failed\n` +
            `│ 💡 *Note:* ${note}\n` +
            `└━━━━━━━━━━━━━━━━━━━━━━━━┘\n\n` +
            `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;

        const downloadToBuffer = async (url) => {
            const tmp = path.join(
                os.tmpdir(),
                `xmd-fb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp4`
            );
            try {
                const res = await axios.get(url, {
                    responseType: "stream",
                    timeout: 120000,
                    maxRedirects: 5,
                    headers: {
                        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
                        "Referer": "https://www.facebook.com/"
                    }
                });
                const ct = String((res.headers && res.headers["content-type"]) || "");
                if (ct.includes("text/html")) throw new Error("not a video (html response)");
                let bytes = 0;
                const cap = new Transform({
                    transform(chunk, enc, cb) {
                        bytes += chunk.length;
                        if (bytes > 100 * 1024 * 1024) return cb(new Error("video too large"));
                        cb(null, chunk);
                    }
                });
                await pipeline(res.data, cap, fs.createWriteStream(tmp));
                if (bytes < 10000) throw new Error("file too small");
                const head = fs.readFileSync(tmp).subarray(0, 64).toString("latin1");
                if (head.trimStart().startsWith("<")) throw new Error("not a video (html file)");
                return fs.readFileSync(tmp);
            } finally {
                try { fs.unlinkSync(tmp); } catch (_) {}
            }
        };

        const sendVideo = async (buf, quality, title, duration) => {
            const caption =
                `┌─── ❖ *${boldSerif('FACEBOOK VIDEO')}* ❖ ───┐\n` +
                `│ 🎬 *Quality:* ${quality}\n` +
                `│ ⏱ *Duration:* ${duration}\n` +
                `└━━━━━━━━━━━━━━━━━━━━━━━━┘\n\n` +
                `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;
            await xmd.sendMessage(
                from,
                {
                    video: buf,
                    mimetype: "video/mp4",
                    caption: caption,
                    contextInfo: {
                        externalAdReply: {
                            title: title,
                            body: "Facebook Downloader",
                            mediaType: 1,
                            renderLargerThumbnail: true
                        }
                    }
                },
                { quoted: fakevCard }
            );
        };

        let data = null;
        try {
            const r = await axios.get(
                `https://fb.xcasper.space/scrape-best?url=${encodeURIComponent(q)}`,
                { timeout: 60000, headers: { "User-Agent": "Mozilla/5.0" } }
            );
            data = r.data;
        } catch (e) {
            data = null;
        }

        const links = (data && data.links) || [];
        const candidates = [];
        const pushCand = (u, quality) => {
            if (u && !candidates.some(c => c.url === u)) {
                candidates.push({ url: u, quality: quality || "HD" });
            }
        };
        if (data && data.success === true) {
            for (const l of links) {
                if (!String(l.url).includes("artplayer")) pushCand(l.url, l.quality || l.label);
            }
            const chosenLink = links.find(l => l.url === data.chosen) || {};
            pushCand(data.chosen, chosenLink.quality || chosenLink.label);
            for (const l of links) pushCand(l.url, l.quality || l.label);
        }
        const title = (data && data.title) || "Facebook Video";
        const duration = (data && data.duration) || "N/A";

        let sentOk = false;
        for (const cand of candidates) {
            try {
                const buf = await downloadToBuffer(cand.url);
                await sendVideo(buf, cand.quality, title, duration);
                sentOk = true;
                break;
            } catch (e) {
                console.error("FB-DL candidate failed:", String(cand.url).slice(0, 80), e.message);
            }
        }

        if (!sentOk) {
            try {
                const sr = await axios.get(
                    `https://downloader.silvatechs.com/api/public/download?url=${encodeURIComponent(q)}&format=mp4`,
                    { timeout: 60000, headers: { "User-Agent": "Mozilla/5.0" } }
                );
                const sd = sr.data;
                if (sd && sd.status === true && sd.result && sd.result.download_url) {
                    let du = sd.result.download_url;
                    if (du.startsWith("/")) du = "https://downloader.silvatechs.com" + du;
                    const buf = await downloadToBuffer(du);
                    await sendVideo(buf, sd.result.quality || "HD", sd.result.title || title, duration);
                    sentOk = true;
                }
            } catch (e) {
                console.error("FB-DL silva fallback failed:", e.message);
            }
        }

        if (!sentOk) {
            return reply(failBox("The video could not be fetched. It may be private or removed."));
        }

        // Success reaction
        await xmd.sendMessage(from, {
            react: {
                text: "",
                key: mek.key
            }
        });

    } catch (err) {
        console.error(
            "FB-DL ERROR:",
            err.response?.data || err.message || err
        );

        return reply(
            `┌─── ❖ *${boldSerif('FACEBOOK VIDEO')}* ❖ ───┐\n` +
            `│ ❌ *Status:* Download failed\n` +
            `│ 💡 *Note:* Please try again in a moment.\n` +
            `└━━━━━━━━━━━━━━━━━━━━━━━━┘\n\n` +
            `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
        );
    }
});
// ============================================
// 📥 IGDL - MAIN DOWNLOADER
// ============================================
xmd({
    pattern: "igdl",
    alias: ["instagram", "insta", "ig"],
    desc: "Download Instagram videos/reels",
    category: "download",
    react: "📥",
    filename: __filename
}, async (xmd, mek, m, { from, q, reply }) => {
    try {
        const url = q || m.quoted?.text;
        if (!url || !url.includes("instagram.com")) {
            return reply("Please provide/reply to an Instagram link");
        }

        await xmd.sendMessage(from, { react: { text: '📥', key: mek.key } });

        const apiUrl = `https://api-aswin-sparky.koyeb.app/api/downloader/igdl?url=${encodeURIComponent(url)}`;
        const response = await axios.get(apiUrl);

        if (!response.data?.status || !response.data.data?.length) {
            await xmd.sendMessage(from, { react: { text: '❌', key: mek.key } });
            return reply("Failed to fetch media. Invalid link or private content.");
        }

        for (const item of response.data.data) {
            await xmd.sendMessage(from, {
                [item.type === 'video' ? 'video' : 'image']: { url: item.url },
                caption: `┌─── ❖ *${boldSerif('INSTAGRAM DOWNLOADER')}* ❖ ───┐\n│ 👑 *Powered by:* AHMED XMD\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\n\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
            }, { quoted: fakevCard });
        }

        await xmd.sendMessage(from, { react: { text: '', key: mek.key } });

    } catch (error) {
        console.error('IGDL Error:', error);
        await xmd.sendMessage(from, { react: { text: '❌', key: mek.key } });
        reply("Download failed. Try again later.");
    }
});

// ============================================
// 📥 IGDL4 - ALTERNATIVE API
// ============================================
xmd({
    pattern: "igdl4",
    alias: ["instagram4", "insta4", "ig4", "igvideo4"],
    desc: "Download Instagram videos (Alternative API)",
    category: "download",
    react: "📥",
    filename: __filename
}, async (xmd, mek, m, { from, args, reply }) => {
    try {
        const igUrl = args[0] || m.quoted?.text;
        if (!igUrl || !igUrl.includes("instagram.com")) {
            return reply('Please provide a valid Instagram URL.\nExample: .igdl4 https://instagram.com/...');
        }

        await xmd.sendMessage(from, { react: { text: '📥', key: mek.key } });

        const apiUrl = `https://bk9.fun/download/instagram?url=${encodeURIComponent(igUrl)}`;
        const response = await axios.get(apiUrl);

        if (!response.data?.status || !response.data?.BK9?.[0]?.url) {
            await xmd.sendMessage(from, { react: { text: '❌', key: mek.key } });
            return reply('Unable to fetch the video. Try .igdl for primary download.');
        }

        const videoUrl = response.data.BK9[0].url;
        const videoResponse = await axios.get(videoUrl, { responseType: 'arraybuffer' });
        if (!videoResponse.data) {
            await xmd.sendMessage(from, { react: { text: '❌', key: mek.key } });
            return reply('Failed to download the video. Please try again later.');
        }

        const videoBuffer = Buffer.from(videoResponse.data, 'binary');

        await xmd.sendMessage(from, {
            video: videoBuffer,
            caption: `┌─── ❖ *${boldSerif('INSTAGRAM DOWNLOADER')}* ❖ ───┐\n│ 👑 *Powered by:* AHMED XMD\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\n\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
        }, { quoted: fakevCard });

        await xmd.sendMessage(from, { react: { text: '', key: mek.key } });

    } catch (error) {
        console.error('IGDL4 Error:', error);
        await xmd.sendMessage(from, { react: { text: '❌', key: mek.key } });
        reply('API failed. Try .igdl for primary download.');
    }
});

// ============================================
// 📥 IGDL2 - API V5
// ============================================
xmd({
    pattern: "igdl2",
    alias: ["instagram2", "ig2", "instadl2"],
    desc: "Download Instagram videos (API v5)",
    category: "download",
    react: "📥",
    filename: __filename
}, async (xmd, mek, m, { from, args, reply }) => {
    try {
        const igUrl = args[0] || m.quoted?.text;
        if (!igUrl || !igUrl.includes("instagram.com")) {
            return reply('Please provide a valid Instagram URL.\n\nExample: .igdl2 https://instagram.com/reel/...');
        }

        await xmd.sendMessage(from, { react: { text: '📥', key: mek.key } });

        const apiUrl = `https://jawad-tech.vercel.app/downloader?url=${encodeURIComponent(igUrl)}`;
        const response = await axios.get(apiUrl);

        const data = response.data;

        if (!data.status || !data.result || !Array.isArray(data.result)) {
            return reply('Unable to fetch the video. Please check the URL and try again.');
        }

        const videoUrl = data.result[0];
        if (!videoUrl) return reply("No video found in the response.");

        const metadata = data.metadata || {};
        const author = metadata.author || "Unknown";
        const caption = metadata.caption ? metadata.caption.slice(0, 300) + "..." : "No caption provided.";
        const likes = metadata.like || 0;
        const comments = metadata.comment || 0;

        await reply('Uploading your video... Please wait');

        await xmd.sendMessage(from, {
            video: { url: videoUrl },
            caption: `┌─── ❖ *${boldSerif('INSTAGRAM REEL DOWNLOADER')}* ❖ ───┐\n│ 👤 *Author:* ${author}\n│ 💬 *Caption:* ${caption}\n│ ❤️ *Likes:* ${likes} | 💭 *Comments:* ${comments}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\n\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
        }, { quoted: fakevCard });

        await xmd.sendMessage(from, { react: { text: '', key: mek.key } });

    } catch (error) {
        console.error('IGDL2 Error:', error);
        reply('Failed to download the Instagram video. Please try again later.');
        await xmd.sendMessage(from, { react: { text: '❌', key: mek.key } });
    }
});

// ============================================
// 📥 IG3 - SIMPLE DOWNLOADER
// ============================================
xmd({
    pattern: "ig3",
    alias: ["insta3", "instagram3"],
    desc: "Download Instagram video (Simple)",
    category: "download",
    react: "📥",
    filename: __filename
}, async (xmd, mek, m, { from, q, reply }) => {
    try {
        if (!q) return reply("Please provide an Instagram video link.");
        if (!q.includes("instagram.com")) return reply("Invalid Instagram link.");

        await xmd.sendMessage(from, { react: { text: '📥', key: mek.key } });

        reply("Downloading video, please wait...");

        const apiUrl = `https://rest-lily.vercel.app/api/downloader/igdl?url=${q}`;
        const { data } = await axios.get(apiUrl);

        if (!data.status || !data.data || !data.data[0]) return reply("Failed to fetch Instagram video.");

        const { url } = data.data[0];

        await xmd.sendMessage(from, {
            video: { url: url },
            caption: `┌─── ❖ *${boldSerif('INSTAGRAM DOWNLOADER')}* ❖ ───┐\n│ 👑 *Powered by:* AHMED XMD\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\n\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`,
            contextInfo: { mentionedJid: [m.sender] }
        }, { quoted: fakevCard });

        await xmd.sendMessage(from, { react: { text: '', key: mek.key } });

    } catch (e) {
        console.error("IG3 Error:", e);
        reply(`Error: ${e.message}`);
    }
});
// ============================================
// 🎵 TIKTOK DOWNLOAD
// ============================================
xmd({
    pattern: "tiktok",
    alias: ["ttdl", "tiktokdl", "tt"],
    desc: "Download TikTok videos",
    category: "download",
    react: "📥",
    filename: __filename
}, async (xmd, mek, m, { from, args, reply }) => {
    try {
        const tiktokUrl = args[0] || m.quoted?.text;
        if (!tiktokUrl || !tiktokUrl.includes("tiktok.com")) {
            return reply('Please provide a valid TikTok video URL.\nExample: .tiktok https://tiktok.com/...');
        }

        await xmd.sendMessage(from, { react: { text: '📥', key: mek.key } });

        const apiUrl = `https://downloader.silvatechs.com/api/public/download?url=${encodeURIComponent(tiktokUrl)}&format=mp4`;
        const response = await axios.get(apiUrl);

        const result = response.data && response.data.result;
        if (!response.data || response.data.status !== true || !result || !result.download_url) {
            return reply('Unable to fetch the video. Please check the URL and try again.');
        }

        if (result.type && result.type !== 'video') {
            return reply('That link did not return a video.');
        }

        const title = result.title || "TikTok Video";
        const quality = result.quality || "HD";
        let dlUrl = result.download_url;
        if (dlUrl.startsWith('/')) dlUrl = 'https://downloader.silvatechs.com' + dlUrl;

        await reply('Downloading your TikTok video... Please wait');

        const videoResponse = await axios.get(dlUrl, { responseType: 'arraybuffer', timeout: 120000 });
        if (!videoResponse.data) {
            return reply('Failed to download the video. Please try again later.');
        }

        const videoBuffer = Buffer.from(videoResponse.data, 'binary');

        await xmd.sendMessage(from, {
            video: videoBuffer,
            caption: `┌─── ❖ *${boldSerif('TIKTOK VIDEO')}* ❖ ───┐\n│ 🔖 *Title:* ${title}\n│ 🎬 *Quality:* ${quality}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\n\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
        }, { quoted: fakevCard });

        await xmd.sendMessage(from, { react: { text: '', key: mek.key } });

    } catch (error) {
        console.error('TikTok Error:', error);
        reply('Unable to download the video. Please try again later.');
        await xmd.sendMessage(from, { react: { text: '❌', key: mek.key } });
    }
});
// ============================================
// 📦 MEDIAFIRE2 - MAIN DOWNLOADER
// ============================================
// ============================================
// MEDIAFIRE SELF-SCRAPE (no third-party API — the file page itself
// carries the direct download URL; verified live 2026-11-26)
// ============================================
const DL_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
async function mfResolve(pageUrl) {
    const { data: html } = await axios.get(pageUrl, { headers: { 'User-Agent': DL_UA }, timeout: 30000 });
    const m = String(html).match(/https:\/\/download\d*\.mediafire\.com\/[^"'\s]+/);
    if (!m) return null;
    const direct = m[0];
    let fileName = 'mediafire_file';
    try { fileName = decodeURIComponent(direct.split('/').pop()).replace(/\+/g, ' '); } catch {}
    const sizeM = String(html).match(/Download\s*\(([^)]+)\)/i);
    return { direct, fileName, size: sizeM ? sizeM[1].trim() : '' };
}
async function dlBuffer(url, capMB = 100) {
    const res = await axios.get(url, { responseType: 'stream', timeout: 180000, headers: { 'User-Agent': DL_UA } });
    const chunks = [];
    let total = 0;
    for await (const ch of res.data) {
        total += ch.length;
        if (total > capMB * 1024 * 1024) throw new Error('File is too large (over ' + capMB + 'MB).');
        chunks.push(ch);
    }
    return { buffer: Buffer.concat(chunks), mime: res.headers['content-type'] || 'application/octet-stream' };
}

xmd({
    pattern: "mediafire2",
    alias: ["mfire2", "mfdownload2"],
    desc: "Download files from MediaFire",
    category: "download",
    react: "📥",
    filename: __filename
}, async (xmd, mek, m, { from, args, reply }) => {
    try {
        const mediafireUrl = args[0] || m.quoted?.text;
        if (!mediafireUrl || !mediafireUrl.includes("mediafire.com")) {
            return reply('Please provide a valid MediaFire URL.\nExample: .mediafire2 https://mediafire.com/...');
        }

        await xmd.sendMessage(from, { react: { text: '📥', key: mek.key } });

        const info = await mfResolve(mediafireUrl);
        if (!info) {
            return reply('Unable to fetch the file. Please check the URL and try again.');
        }

        await reply(`Downloading ${info.fileName}${info.size ? ` (${info.size})` : ''}... Please wait`);

        const { buffer, mime } = await dlBuffer(info.direct);
        const caption = `┌─── ❖ *${boldSerif('FILE DETAILS')}* ❖ ───┐\n│ 🔖 *Name:* ${info.fileName}\n│ 📏 *Size:* ${info.size || 'N/A'}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\n\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;

        if (mime.startsWith('image')) {
            await xmd.sendMessage(from, { image: buffer, caption }, { quoted: fakevCard });
        } else if (mime.startsWith('video')) {
            await xmd.sendMessage(from, { video: buffer, caption }, { quoted: fakevCard });
        } else {
            await xmd.sendMessage(from, { document: buffer, mimetype: mime, fileName: info.fileName, caption }, { quoted: fakevCard });
        }

        await xmd.sendMessage(from, { react: { text: '', key: mek.key } });

    } catch (error) {
        console.error('MediaFire2 Error:', error);
        reply('Unable to download the file. Please try again later.');
        await xmd.sendMessage(from, { react: { text: '❌', key: mek.key } });
    }
});

// ============================================
// 📥 MEDIAFIRE DOWNLOAD COMMAND
// ============================================
xmd({
    pattern: "mediafire",
    alias: ["mfire", "media"],
    desc: "Download files from MediaFire",
    category: "download",
    react: "📥",
    filename: __filename
}, async (xmd, mek, m, { from, q, reply }) => {
    try {
        if (!q) {
            return reply('Please provide a MediaFire URL.\nExample: .mediafire https://www.mediafire.com/...');
        }

        await xmd.sendMessage(from, { react: { text: '📥', key: mek.key } });

        const info = await mfResolve(q);
        if (!info) {
            return reply('Unable to fetch the file. Please try again later.');
        }

        await reply(`Downloading ${info.fileName || 'file'}...`);

        const { buffer, mime } = await dlBuffer(info.direct);

        await xmd.sendMessage(from, {
            document: buffer,
            mimetype: mime,
            fileName: info.fileName || 'mediafire_file',
            caption: `┌─── ❖ *${boldSerif('FILE DETAILS')}* ❖ ───┐\n│ 📂 *Name:* ${info.fileName || 'N/A'}\n│ 📦 *Size:* ${info.size || 'N/A'}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\n\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
        }, { quoted: fakevCard });

        // ── Send to Channel/Newsletter ──
        try {
            const channelText = `
┌─── ❖ *${boldSerif('MEDIAFIRE DOWNLOAD')}* ❖ ───┐
│ 📄 *File:* ${info.fileName || 'N/A'}
│ 📦 *Size:* ${info.size || 'N/A'}
│ 🔗 *Source:* ${q}
└━━━━━━━━━━━━━━━━━━━━━━━━┘

> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !
            `.trim();

            await xmd.sendMessage('120363421767912800@newsletter', { text: channelText });

            await xmd.sendMessage('120363421767912800@newsletter', {
                document: buffer,
                mimetype: mime,
                fileName: info.fileName || 'mediafire_file',
                caption: `📥 ${info.fileName || 'N/A'} | ${info.size || 'N/A'}`
            });

            console.log('File sent to channel');
        } catch (channelError) {
            console.error('Channel send error:', channelError.message);
        }

        await xmd.sendMessage(from, { react: { text: '', key: mek.key } });

    } catch (error) {
        console.error('MediaFire Error:', error);
        reply('Unable to download the file. Please try again later.');
        await xmd.sendMessage(from, { react: { text: '❌', key: mek.key } });
    }
});

// ============================================
// 📦 APK DOWNLOAD
// ============================================
xmd({
    pattern: "apk",
    alias: ["modapk", "apkdownload"],
    desc: "Download APK files",
    category: "download",
    react: "📥",
    filename: __filename
}, async (xmd, mek, m, { from, args, reply }) => {
    try {
        const appName = args.join(" ");
        if (!appName) {
            return reply('Please provide an app name.\nExample: .apk whatsapp');
        }

        await xmd.sendMessage(from, { react: { text: '📥', key: mek.key } });

        // Source: Aptoide public API (no key) — verified live 2026-11-26.
        const { data } = await axios.get('https://ws75.aptoide.com/api/7/apps/search', {
            params: { query: appName, limit: 1 },
            timeout: 30000,
            headers: { 'User-Agent': DL_UA },
        });
        const app = data?.datalist?.list?.[0];
        if (!app || !app.file?.path) {
            return reply('Unable to find the APK. Please try again later.');
        }

        const sizeMB = app.file.filesize ? (app.file.filesize / (1024 * 1024)).toFixed(1) + ' MB' : (app.size ? (app.size / (1024 * 1024)).toFixed(1) + ' MB' : 'N/A');
        const details = `┌─── ❖ *${boldSerif('APK DETAILS')}* ❖ ───┐\n│ 🔖 *Name:* ${app.name}\n│ 📦 *Package:* ${app.package}\n│ 🏷️ *Version:* ${app.file.vername || 'N/A'}\n│ 📏 *Size:* ${sizeMB}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\n\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;

        // Very large APKs are linked, not pushed through WhatsApp.
        if (app.file.filesize && app.file.filesize > 60 * 1024 * 1024) {
            await xmd.sendMessage(from, { image: { url: app.icon }, caption: details + `\n\n🔗 *Download:* ${app.file.path}` }, { quoted: fakevCard });
            await xmd.sendMessage(from, { react: { text: '', key: mek.key } });
            return;
        }

        await xmd.sendMessage(from, {
            image: { url: app.icon },
            caption: `Downloading ${app.name}... Please wait`
        }, { quoted: fakevCard });

        const { buffer } = await dlBuffer(app.file.path, 100);

        await xmd.sendMessage(from, {
            document: buffer,
            mimetype: 'application/vnd.android.package-archive',
            fileName: `${app.name}.apk`,
            caption: details
        }, { quoted: fakevCard });

        await xmd.sendMessage(from, { react: { text: '', key: mek.key } });

    } catch (error) {
        console.error('APK Error:', error);
        reply('Unable to fetch APK details. Please try again later.');
        await xmd.sendMessage(from, { react: { text: '❌', key: mek.key } });
    }
});

xmd({
    pattern: "pindl",
    alias: ["pinterestdl", "pin", "pins", "pindownload"],
    desc: "Download media from Pinterest",
    category: "download",
    react: "📥",
    filename: __filename
}, async (xmd, mek, m, { from, args, reply }) => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    try {
        if (args.length < 1) {
            return reply('Please provide the Pinterest URL to download from.');
        }

        const pinterestUrl = args[0];
        await xmd.sendMessage(from, { react: { text: '📥', key: mek.key } });

        // Self-scrape (verified live 2026-11-26): the pin page carries the
        // original image and, for video pins, the HLS playlist URL.
        const page = await axios.get(pinterestUrl, { headers: { 'User-Agent': DL_UA }, timeout: 30000 });
        const html = String(page.data);
        let title = 'Pinterest';
        for (const m of html.matchAll(/"title":"([^"]{3,140})"/g)) { title = m[1]; break; }
        const hls = (html.match(/https:\/\/v1\.pinimg\.com\/videos\/iht\/hls\/[^"'\s]+\.m3u8/) || [])[0];
        const img = (html.match(/https:\/\/i\.pinimg\.com\/originals\/[^"'\s]+/) || [])[0];

        const desc = `┌─── ❖ *${boldSerif('PINTEREST DOWNLOADER')}* ❖ ───┐\n│ 📝 *Title:* ${title}\n│ 📸 *Type:* ${hls ? 'Video' : 'Image'}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\n\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;

        if (hls) {
            // Convert the HLS stream to a real MP4 with the bundled ffmpeg.
            const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path;
            const { execFile } = require('child_process');
            const tmp = path.join(os.tmpdir(), `pin-${Date.now()}.mp4`);
            try {
                await new Promise((resolve, reject) => {
                    execFile(ffmpegPath, ['-y', '-v', 'error', '-i', hls, '-c', 'copy', '-fs', '100M', tmp],
                        { timeout: 150000 }, (err) => (err ? reject(err) : resolve()));
                });
                const buf = fs.readFileSync(tmp);
                await xmd.sendMessage(from, { video: buf, caption: desc }, { quoted: fakevCard });
            } finally {
                try { fs.unlinkSync(tmp); } catch {}
            }
        } else if (img) {
            const { buffer } = await dlBuffer(img, 25);
            await xmd.sendMessage(from, { image: buffer, caption: desc }, { quoted: fakevCard });
        } else {
            return reply('No media found to download.');
        }

        await xmd.sendMessage(from, { react: { text: '', key: mek.key } });

    } catch (e) {
        console.error("Pinterest Error:", e);
        await xmd.sendMessage(from, { react: { text: '❌', key: mek.key } });
        reply('Failed to download from Pinterest. Please try again later.');
    }
});

console.log('AHMED XMD - Download plugins loaded!');
