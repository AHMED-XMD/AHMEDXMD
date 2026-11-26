// ============================================================
// AHMED XMD — plugins/ytmovies-trailer.js
// ============================================================
// ============================================
// AHMED XMD - MOVIE DOWNLOADER (API BASED)
// 👑 Developer: AHMED X
// Girl Power Mode: ON
// 🔧 NO PUPPETEER - Uses simple API
// ============================================

const axios = require('axios');
const { xmd } = require('../xmd');
const { fakevCard } = require('../lib/fakevCard');

// ============================================
// 🎀 WAIT FOR USER REPLY
// ============================================
function waitForReply(xmd, from, messageId, timeout = 60000) {
    return new Promise((resolve) => {
        const handler = async (msgData) => {
            try {
                const msg = msgData.messages[0];
                if (!msg || !msg.message) return;

                const sender = msg.key.remoteJid;
                if (sender !== from) return;

                const quoted = msg.message.extendedTextMessage?.contextInfo?.stanzaId;
                const isReply = quoted === messageId;

                const text = msg.message.conversation || 
                           msg.message.extendedTextMessage?.text || '';

                if (isReply || text) {
                    resolve(msg);
                    xmd.ev.off('messages.upsert', handler);
                }
            } catch (e) {
                console.error('waitForReply Error:', e);
            }
        };

        xmd.ev.on('messages.upsert', handler);

        setTimeout(() => {
            xmd.ev.off('messages.upsert', handler);
            resolve(null);
        }, timeout);
    });
}

// ============================================
// 🎬 MOVIE SEARCH (Using API)
// ============================================
xmd({
    pattern: "ytmovietrailer",
    alias: ["ytfilmtrailer", "ytmoviestrailer", "ytmt", "trailer", "youtubemoviestrailer"],
    desc: "Search and download movies as document",
    category: "media",
    react: "",
    filename: __filename
},
async (xmd, mek, m, { from, reply, text, pushname }) => {
    try {
        if (!text) {
            return reply(`*Movie Downloader*

┌─── ❖ *𝐇𝐎𝐖 𝐓𝐎 𝐔𝐒𝐄* ❖ ───┐
│ 1️⃣ \`.movietrailer Avenger\`
│ 2️⃣ \`.filmtrailer 2026\`
│ 📌 After results, reply:
│ ¹ - First Movie Trailer 
│ ² - Second Movie Trailer 
│ 📌 Movie will be sent as *DOCUMENT*
└━━━━━━━━━━━━━━━━━━━━━━━━┘

> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`);
        }

        await xmd.sendMessage(from, { react: { text: '', key: mek.key } });

        // 🔥 SEARCH MOVIES USING YTS (NO PUPPETEER)
        const yts = require('yt-search');
        const searchResults = await yts(text + ' movie trailer');

        if (!searchResults || !searchResults.videos || searchResults.videos.length === 0) {
            return reply(`No movies found for *"${text}"*!\n\nTry different keywords.`);
        }

        // 🔥 Show results (max 10)
        const movieList = searchResults.videos.slice(0, 10);
        let listText = `*Search Results for: ${text}*\n┌─── ❖ *𝐒𝐄𝐀𝐑𝐂𝐇 𝐑𝐄𝐒𝐔𝐋𝐓𝐒* ❖ ───┐\n`;

        movieList.forEach((movie, index) => {
            const emoji = ['', '', '✨', '🎥', '🎬', '💝', '🌺', '🦋', '👑', '💗'][index] || '🎬';
            listText += `│ ${emoji} *${index + 1}.* ${movie.title}\n`;
            listText += `│ ⭐ ${movie.views || 'N/A'}\n`;
        });

        listText += `└━━━━━━━━━━━━━━━━━━━━━━━━┘

Reply with a *number* (1-${Math.min(movieList.length, 10)}) to download as DOCUMENT!

> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;

        const sentMsg = await xmd.sendMessage(from, {
            image: { url: 'https://files.catbox.moe/bzgjf6.jpg' },
            caption: listText
        }, { quoted: fakevCard });

        // 🔥 Wait for user reply
        const replyMsg = await waitForReply(xmd, from, sentMsg.key.id, 60000);

        if (!replyMsg) {
            return reply(`Timeout! Please search again.`);
        }

        const replyText = replyMsg.message.conversation || 
                         replyMsg.message.extendedTextMessage?.text || '';
        const num = parseInt(replyText.trim());

        if (isNaN(num) || num < 1 || num > movieList.length) {
            return reply(`Invalid number! Please reply with 1-${movieList.length}.`);
        }

        const selectedMovie = movieList[num - 1];

        await xmd.sendMessage(from, { react: { text: '', key: replyMsg.key } });

        // 🔥 DOWNLOAD VIDEO FROM YOUTUBE
        const BASE = 'https://arslan-apis-v2.vercel.app';
        const apiUrl = `${BASE}/download/ytmp4?url=${encodeURIComponent(selectedMovie.url)}`;
        
        const dlMsg = await xmd.sendMessage(from, {
            text: `┌─── ❖ *📥 𝐃𝐎𝐖𝐍𝐋𝐎𝐀𝐃𝐈𝐍𝐆* ❖ ───┐
│ 🎬 ${selectedMovie.title.substring(0, 30)}...
│ ⏳ Processing...
└━━━━━━━━━━━━━━━━━━━━━━━━┘

> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
        }, { quoted: replyMsg });

        const { data } = await axios.get(apiUrl, { timeout: 60000 });

        const downloadUrl = data?.result?.download_url || 
                           data?.result?.downloadUrl || 
                           data?.result?.url || 
                           data?.url || 
                           data?.link || 
                           data?.result?.download?.url;

        if (!downloadUrl) {
            await xmd.sendMessage(from, { delete: dlMsg.key });
            return reply(`Could not retrieve download link!`);
        }

        // 🔥 Download file
        const response = await axios({
            method: 'GET',
            url: downloadUrl,
            responseType: 'arraybuffer',
            timeout: 300000,
            maxContentLength: Infinity,
            maxBodyLength: Infinity
        });

        if (!response.data) {
            await xmd.sendMessage(from, { delete: dlMsg.key });
            return reply(`Failed to download movie!`);
        }

        const fileBuffer = Buffer.from(response.data);
        const fileSize = (fileBuffer.length / 1024 / 1024).toFixed(2);
        const fileName = `${selectedMovie.title.replace(/[^a-zA-Z0-9]/g, '_')}.mp4`;

        await xmd.sendMessage(from, { delete: dlMsg.key });

        // 🔥 Send as DOCUMENT
        const docCaption = `┌─── ❖ *✅ 𝐌𝐎𝐕𝐈𝐄 𝐃𝐎𝐖𝐍𝐋𝐎𝐀𝐃𝐄𝐃* ❖ ───┐
│ 🎬 ${selectedMovie.title.substring(0, 40)}
│ 💾 ${fileSize} MB
│ 📄 Sent as Document
│ 👑 By AHMED XMD
└━━━━━━━━━━━━━━━━━━━━━━━━┘

> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;

        await xmd.sendMessage(from, {
            document: fileBuffer,
            mimetype: "video/mp4",
            fileName: fileName,
            caption: docCaption
        }, { quoted: fakevCard });

        await xmd.sendMessage(from, { react: { text: '', key: replyMsg.key } });

    } catch (err) {
        console.error('Movie Error:', err);
        
        if (err.code === 'ECONNABORTED' || err.message.includes('timeout')) {
            return reply("⏳ API timeout. Please try again later.");
        }

        reply(`Movie download failed: ${err.message || 'Unknown error'}`);
    }
});

console.log('AHMED XMD - Movie Downloader (API Based) loaded!');
