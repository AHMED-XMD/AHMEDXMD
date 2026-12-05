// ============================================================
// AHMED XMD — plugins/view-once.js
// ============================================================
// ============================================
// VIEW ONCE PLUGIN - AHMED XMD (FINAL)
// 👑 Developer: AHMED X
// 🔥 Fixed: Unsupported media type error
// ============================================

const { fakevCard } = require('../lib/fakevCard');
const { xmd } = require('../xmd');
const config = require('../settings');

// ============================================
// KEYWORDS — MOVED TO OUR ENGINE (owner order 2026-12-05)
// The trigger-word system no longer lives in this file: words
// are per-number settings on AHMED XMD's own engine
// (.addkeyword/.removekeyword/.vvkeywords in
// plugins-xmd/vvkeywords.js, trigger in lib/xmd-features.js
// vvKeywordTry, opener = the shared proto-based .vv). The old
// in-RAM word list, the on-body keyword hook and the three
// keyword command registrations that were here are REMOVED, so
// the broken quoted-copy opener below can never again fire on a
// keyword reply and leak "Unsupported media type!" into a chat.
// ============================================

// ============================================
// 🔥 VIEW ONCE HANDLER (FULLY FIXED)
// ============================================

async function handleViewOnce(client, mek, m, context) {
    try {
        const { from, reply, quoted, isReply, repliedType, sender } = context;

        // ============================================
        // 🔥 CHECK REPLY
        // ============================================

        let viewOnceContent = null;
        let isViewOnce = false;
        let buffer = null;
        let mtype = null;
        let originalCaption = '';
        let mimetype = '';
        let ptt = false;

        // ── Get quoted message ──
        const quotedMsg = quoted?.msg || 
                          quoted || 
                          mek?.quoted || 
                          mek?.message?.extendedTextMessage?.contextInfo?.quotedMessage;

        if (!quotedMsg) {
            return reply(`Please reply to a *view once* image/video/audio message.\n\n*Use:* .vv [reply]`);
        }

        // ── Check if view once ──
        if (quotedMsg.viewOnce) {
            isViewOnce = true;
            viewOnceContent = quotedMsg;
        } else if (quotedMsg.viewOnceMessage) {
            isViewOnce = true;
            viewOnceContent = quotedMsg.viewOnceMessage.message;
        } else if (quotedMsg.viewOnceMessageV2) {
            isViewOnce = true;
            viewOnceContent = quotedMsg.viewOnceMessageV2.message;
        } else if (quotedMsg.viewOnceMessageV2Extension) {
            isViewOnce = true;
            viewOnceContent = quotedMsg.viewOnceMessageV2Extension.message;
        } else if (quotedMsg.imageMessage?.viewOnce) {
            isViewOnce = true;
            viewOnceContent = quotedMsg.imageMessage;
        } else if (quotedMsg.videoMessage?.viewOnce) {
            isViewOnce = true;
            viewOnceContent = quotedMsg.videoMessage;
        }

        if (!isViewOnce || !viewOnceContent) {
            return reply(`Please reply to a *view once* image/video/audio message!`);
        }

        // ── Get caption ──
        if (viewOnceContent.imageMessage) {
            originalCaption = viewOnceContent.imageMessage.caption || '';
            mimetype = viewOnceContent.imageMessage.mimetype || 'image/jpeg';
            mtype = 'image';
        } else if (viewOnceContent.videoMessage) {
            originalCaption = viewOnceContent.videoMessage.caption || '';
            mimetype = viewOnceContent.videoMessage.mimetype || 'video/mp4';
            mtype = 'video';
        } else if (viewOnceContent.audioMessage) {
            mimetype = viewOnceContent.audioMessage.mimetype || 'audio/mpeg';
            ptt = viewOnceContent.audioMessage.ptt || false;
            mtype = 'audio';
        } else {
            // Try to detect from content
            if (viewOnceContent.mimetype) {
                if (viewOnceContent.mimetype.startsWith('image')) {
                    mtype = 'image';
                } else if (viewOnceContent.mimetype.startsWith('video')) {
                    mtype = 'video';
                } else if (viewOnceContent.mimetype.startsWith('audio')) {
                    mtype = 'audio';
                }
            }
        }

        // ── If still no mtype ──
        if (!mtype) {
            return reply(`Unsupported media type! Please reply to image/video/audio view once.`);
        }

        // ── Download ──
        try {
            let msgToDownload = viewOnceContent;
            
            // ── Handle different view once formats ──
            if (viewOnceContent.imageMessage) {
                msgToDownload = viewOnceContent.imageMessage;
            } else if (viewOnceContent.videoMessage) {
                msgToDownload = viewOnceContent.videoMessage;
            } else if (viewOnceContent.audioMessage) {
                msgToDownload = viewOnceContent.audioMessage;
            }

            const stream = await downloadContentFromMessage(msgToDownload, mtype);
            let chunks = [];
            for await (const chunk of stream) {
                chunks.push(chunk);
            }
            buffer = Buffer.concat(chunks);

        } catch (e) {
            console.error('[ViewOnce] Download error:', e.message);
            
            // ── Fallback: Try quoted.download() ──
            try {
                if (typeof quoted?.download === 'function') {
                    buffer = await quoted.download();
                } else if (typeof mek?.quoted?.download === 'function') {
                    buffer = await mek.quoted.download();
                }
            } catch (e2) {
                console.error('[ViewOnce] Fallback download error:', e2.message);
            }
        }

        if (!buffer || buffer.length === 0) {
            return reply('❌ Failed to download media. Please try again.');
        }

        // ── Send processing reaction ──
        await client.sendMessage(from, { react: { text: '', key: mek.key } });


        // ── Build caption ──
        let captionText = `┌─── ❖ *𝐕𝐈𝐄𝐖 𝐎𝐍𝐂𝐄 𝐑𝐄𝐓𝐑𝐈𝐄𝐕𝐄𝐃* ❖ ───┐\n`;

        if (originalCaption) {
            captionText += `│ 📝 *Caption:* ${originalCaption}\n`;
        }

        captionText += `│ 📁 *Type:* ${mtype.charAt(0).toUpperCase() + mtype.slice(1)}\n`;
        captionText += `│ 📦 *Size:* ${formatBytes(buffer.length)}\n`;
        captionText += `└━━━━━━━━━━━━━━━━━━━━━━━━┘\n\n`;
        captionText += `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;

        let messageContent = {};
        
        if (mtype === 'image') {
            messageContent = {
                image: buffer,
                caption: captionText,
                mimetype: mimetype || 'image/jpeg'
            };
        } else if (mtype === 'video') {
            messageContent = {
                video: buffer,
                caption: captionText,
                mimetype: mimetype || 'video/mp4'
            };
        } else if (mtype === 'audio') {
            messageContent = {
                audio: buffer,
                mimetype: mimetype || 'audio/mpeg',
                ptt: ptt
            };
        } else {
            return reply(`Unsupported media type: ${mtype}`);
        }

        // ── Send to DM ──
        await client.sendMessage(sender, messageContent, { quoted: fakevCard });

        await client.sendMessage(from, { react: { text: '', key: mek.key } });

    } catch (error) {
        console.error('[ViewOnce] Error:', error);
        await context.reply(`❌ Error: ${error.message || error}`);
        await client.sendMessage(from, { react: { text: '❌', key: mek.key } });
    }
}

function formatBytes(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

// (The old on-body keyword hook that fired the quoted-copy
// opener on keyword replies was here — removed 2026-12-05, see
// the KEYWORDS note at the top of this file.)

// ============================================
// 👑 VV COMMAND
// ============================================
xmd({
  pattern: "vv",
  alias: ["vv3", "viewonce", "getvv", "savemedia"],
  react: "👑",
  desc: "Retrieve view once messages (Owner Only)",
  category: "owner",
  filename: __filename
}, async (client, mek, m, {
  from,
  isOwner,
  isCreator,
  reply,
  sender,
  isReply,
  quoted,
  quotedMessage,
  repliedType
}) => {
  try {
    if (!isOwner && !isCreator) {
      return reply(`🔒 This command is for the bot owner only.`);
    }

    if (!isReply) {
      const helpMsg = `┌─── ❖ *𝐕𝐈𝐄𝐖 𝐎𝐍𝐂𝐄 𝐇𝐄𝐋𝐏* ❖ ───┐
│ 👑 Reply to a view once
│ 📸 Image, Video, Audio
│ Auto-save to DM
└━━━━━━━━━━━━━━━━━━━━━━━━┘

Example:
.vv (reply to view once)

> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;
      return reply(helpMsg);
    }

    await handleViewOnce(client, mek, m, { 
        from, reply, quoted, isReply, repliedType, sender 
    });

  } catch (error) {
    console.error("VV Error:", error);
    reply(`Error: ${error.message}`);
  }
});

// ============================================
// 🎀 VV2 - SEND TO DM
// ============================================
xmd({
  pattern: "vv2",
  alias: ["sendvv", "dmvv", "saveto"],
  react: "💕",
  desc: "Send view once to DM (Owner Only)",
  category: "owner",
  filename: __filename
}, async (client, mek, m, {
  from,
  isOwner,
  isCreator,
  reply,
  sender,
  isReply,
  quoted,
  quotedMessage,
  repliedType
}) => {
  try {
    if (!isOwner && !isCreator) {
      return reply(`🔒 This command is for the bot owner only.`);
    }

    if (!isReply) {
      return reply(`Reply to a view once message to send to DM!`);
    }

    await handleViewOnce(client, mek, m, { 
        from, reply, quoted, isReply, repliedType, sender 
    });

  } catch (error) {
    console.error("VV2 Error:", error);
    reply(`Error: ${error.message}`);
  }
});

// ============================================
// 👑 VV KEYWORDS / ADD / REMOVE — REMOVED (2026-12-05)
// These three commands now live on our own engine in
// plugins-xmd/vvkeywords.js (see the KEYWORDS note at the top
// of this file). Nothing in this file registers them anymore.
// ============================================

console.log('AHMED XMD - View Once plugin loaded!');
