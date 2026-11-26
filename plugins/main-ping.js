// ============================================================
// AHMED XMD — plugins/main-ping.js
// ============================================================
const config = require('../config');
const { xmd, commands } = require('../xmd');
const { fakevCard } = require('../lib/fakevCard');
const axios = require('axios');
const fs = require('fs');
const path = require('path');

// Get random girly image function
const getRandomImage = () => {
    try {
        // Girly theme images
        const girlyImages = [
            'https://files.catbox.moe/bzgjf6.jpg'
        ];
        
        return girlyImages[Math.floor(Math.random() * girlyImages.length)];
    } catch (e) {
        console.log('Error getting image:', e);
        return 'https://files.catbox.moe/bzgjf6.jpg';
    }
};

xmd({
  pattern: "ping",
  alias: ["speed", "pong", "test", "latency", "check"],
  use: '.ping',
  desc: "Real-time ping test with image",
  category: "main",
  react: "",
  filename: __filename
}, async (conn, mek, m, { from, pushname }) => {
  try {
    const startTime = Date.now();
    let isRunning = true;
    const imageUrl = getRandomImage();
    
    // SEND INITIAL MESSAGE WITH IMAGE
    const initialMsg = await conn.sendMessage(from, { 
      image: { url: imageUrl },
      caption: `╭────────────────────◇
│ AHMED XMD
│  ◦━━━━━━━━━━━━━━━◦
│  ⏳ ᴛɪᴍᴇ: 0s
│  ⚡ ᴍꜱ: 0ms
│  🔁 ᴛᴇꜱᴛɪɴɢ...
╰────────────────────○

ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !` 
    }, { quoted: m });
    
    // 🔄 UPDATE INTERVAL
    const updateInterval = setInterval(async () => {
      if (!isRunning) return;
      
      const currentTime = Date.now();
      const elapsedTime = Math.floor((currentTime - startTime) / 1000);
      const currentPing = Math.floor(Math.random() * 50) + 50; // Simulated ping 50-100ms
      
      // 🎀 CREATE UPDATED CAPTION - GIRL STYLE
      const statusEmojis = [
        "ᴛᴇꜱᴛɪɴɢ...",
        " ᴍᴇᴀꜱᴜʀɪɴɢ...",
        "✨ ᴄᴀʟᴄᴜʟᴀᴛɪɴɢ...",
        "🎀 ᴀɴᴀʟʏᴢɪɴɢ...",
        "💕 ᴘʀᴏᴄᴇꜱꜱɪɴɢ..."
      ];
      
      const statusIndex = Math.min(elapsedTime, statusEmojis.length - 1);
      const statusText = elapsedTime < 25 ? statusEmojis[Math.floor(elapsedTime / 5) % statusEmojis.length] : "🌟 ᴄᴏᴍᴘʟᴇᴛɪɴɢ...";
      
      const updatedCaption = `╭────────────────────◇
│ AHMED XMD
│  ◦━━━━━━━━━━━━━━━◦
│  ⏳ ᴛɪᴍᴇ: ${elapsedTime}s
│  ⚡ ᴍꜱ: ${currentPing}ms
│  ${statusText}
╰────────────────────○

${elapsedTime < 10 ? " 𝗚𝗶𝘃𝗲 𝗺𝗲 𝗮 𝗺𝗼𝗺𝗲𝗻𝘁... ✨" : 
   elapsedTime < 20 ? "✨ 𝗔𝗹𝗺𝗼𝘀𝘁 𝘁𝗵𝗲𝗿𝗲... 💕" : 
   "🌟 𝗝𝘂𝘀𝘁 𝗮 𝗳𝗲𝘄 𝘀𝗲𝗰𝗼𝗻𝗱𝘀... 🎀"}

ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`;
      
      try {
        // Edit the image caption
        await conn.sendMessage(from, {
          image: { url: imageUrl },
          caption: updatedCaption,
          edit: initialMsg.key
        });
      } catch (error) {
        console.log("Edit failed:", error.message);
        isRunning = false;
        clearInterval(updateInterval);
      }
      
    }, 1000); // Update every 1 second
    
    // ⏱️ STOP AFTER 30 SECONDS
    setTimeout(async () => {
      isRunning = false;
      clearInterval(updateInterval);
      
      const finalPing = Date.now() - startTime;
      const avgPing = Math.floor(finalPing / 30);
      
      // 🎯 FINAL CAPTION - GIRL STYLE
      let performanceEmoji = "";
      let performanceText = "";
      
      if (avgPing < 100) {
        performanceEmoji = "🚀";
        performanceText = "𝗨𝗟𝗧𝗥𝗔 𝗙𝗔𝗦𝗧 ✨";
      } else if (avgPing < 200) {
        performanceEmoji = "⚡";
        performanceText = "𝗘𝗫𝗖𝗘𝗟𝗟𝗘𝗡𝗧";
      } else if (avgPing < 500) {
        performanceEmoji = "🔄";
        performanceText = "𝗚𝗢𝗢𝗗 ";
      } else {
        performanceEmoji = "📶";
        performanceText = "𝗔𝗩𝗘𝗥𝗔𝗚𝗘 💕";
      }
      
      const finalCaption = `╭────────────────────◇
│ AHMED XMD
│  ◦━━━━━━━━━━━━━━━◦
│  ⏳ ᴛᴏᴛᴀʟ ᴛɪᴍᴇ: 30ꜱ
│  ⚡ ꜰɪɴᴀʟ ᴍꜱ: ${finalPing}ms
│  📊 αѵɠ ɱร: ${avgPing}ms
│  ${performanceEmoji} ${performanceText}
╰────────────────────○

𝗕𝗼𝘁 𝗶𝘀 ${performanceText}
🎀 𝗧𝗵𝗮𝗻𝗸 𝘆𝗼𝘂 𝗳𝗼𝗿 𝘁𝗲𝘀𝘁𝗶𝗻𝗴! ✨

ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !

📍 ᴜꜱᴇ .ᴍᴇɴᴜ ꜰᴏʀ ᴄᴏᴍᴍᴀɴᴅꜱ 💕`;
      
      try {
        await conn.sendMessage(from, {
          image: { url: imageUrl },
          caption: finalCaption,
          edit: initialMsg.key
        });
      } catch {
        await conn.sendMessage(from, { 
          image: { url: imageUrl },
          caption: finalCaption 
        }, { quoted: fakevCard });
      }
      
    }, 30000); // Run for 30 seconds
    
    // 🛑 STOP ON ERROR
    process.on('uncaughtException', () => {
      isRunning = false;
      clearInterval(updateInterval);
    });

  } catch (e) {
    console.error("Ping error:", e);
    await conn.sendMessage(from, { 
      text: `Error: ${e.message} 💕` 
    }, { quoted: fakevCard });
  }
});
