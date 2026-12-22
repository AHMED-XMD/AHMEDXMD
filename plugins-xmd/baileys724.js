'use strict'
/* AHMED XMD TEST — Baileys 7.2.4 features (2026-12-18)
 * .schedule <minutes> <text>  native scheduled message
 * .unschedule                  reply to scheduled msg to cancel
 * .stickerpack [name]          reply to sticker(s) -> real pack (max 60)
 * .username [check|set|lookup] <name>
 * .myusername
 */
const { downloadMediaMessage, getContentType } = require('@whiskeysockets/baileys')
const BANNER = `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛`
const FOOTER = `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
const SC={A:'ᴀ',B:'ʙ',C:'ᴄ',D:'ᴅ',E:'ᴇ',F:'ꜰ',G:'ɢ',H:'ʜ',I:'ɪ',J:'ᴊ',K:'ᴋ',L:'ʟ',M:'ᴍ',N:'ɴ',O:'ᴏ',P:'ᴘ',Q:'ǫ',R:'ʀ',S:'s',T:'ᴛ',U:'ᴜ',V:'ᴠ',W:'ᴡ',X:'x',Y:'ʏ',Z:'ᴢ'}
const tt=t=>String(t).normalize('NFKC').split('').map(c=>/[a-z]/i.test(c)?SC[c.toUpperCase()]:c).join('')
const box=(t,lines)=>`${BANNER}\n\n┌──── *${tt(t)}* ────┐\n${lines.map(l=>`│ ${l}`).join('\n')}\n└──────────────────────┘\n\n${FOOTER}`

function parseSchedule(args){
  const m=String(args||'').trim().match(/^(\d+)\s*(m|min|h|hour|hours)?\s+([\s\S]+)$/i)
  if(!m) return null
  let mins=parseInt(m[1],10); if(/^h/i.test(m[2]||'')) mins*=60
  if(mins<1||mins>60*24*30) return null
  return {mins,text:m[3].trim()}
}

module.exports={commands:[
 {pattern:'schedule',aliases:['schedmsg','schedulemsg'],fromMe:true,desc:'schedule a message — .schedule <minutes> <text>',usage:'.schedule 10 Hello',type:'owner',
  handler:async(sock,msg,args,ctx)=>{
    const p=parseSchedule(args)
    if(!p) return ctx.reply(box('Schedule Message',['◦ *Use:* .schedule <minutes> <text>','◦ Example: .schedule 10 Hello','◦ Hours: .schedule 2h Hello']))
    try{
      const when=new Date(Date.now()+p.mins*60000)
      await sock.sendMessage(ctx.jid,{text:p.text,scheduledTimestamp:when})
      return ctx.reply(box('Scheduled',['✅ Message scheduled',`🕐 *In:* ${p.mins} minute(s)`,`💬 *Text:* ${p.text.slice(0,80)}`,'◦ Reply to it with .unschedule to cancel']))
    }catch(e){console.error('[schedule]',e?.message||e);return ctx.reply('Scheduled message could not be set. Please try again.')}
  }},
 {pattern:'unschedule',aliases:['cancelschedule'],fromMe:true,desc:'cancel a scheduled message — reply to it',usage:'.unschedule (reply)',type:'owner',
  handler:async(sock,msg,args,ctx)=>{
    const q=ctx.quoted&&ctx.quoted()
    if(!q||!q.key) return ctx.reply(box('Unschedule',['◦ Reply to the scheduled message','◦ Then type .unschedule']))
    try{await sock.unscheduleMessage(ctx.jid,q.key);return ctx.reply(box('Unschedule',['✅ Scheduled message cancelled']))}
    catch(e){console.error('[unschedule]',e?.message||e);return ctx.reply('Could not cancel that scheduled message.')}
  }},
 {pattern:'stickerpack',aliases:['makepack','pack'],fromMe:true,desc:'make a real sticker pack — reply to a sticker',usage:'.stickerpack [pack name] (reply to sticker)',type:'owner',
  handler:async(sock,msg,args,ctx)=>{
    const q=ctx.quoted&&ctx.quoted(); const qm=q&&ctx.unwrap(q)
    if(!q||getContentType(qm)!=='stickerMessage') return ctx.reply(box('Sticker Pack',['◦ Reply to a sticker','◦ Type .stickerpack My Pack','◦ Pack opens as a real pack, save it']))
    try{
      const buf=await downloadMediaMessage(q,'buffer',{})
      if(!buf) throw new Error('download')
      const name=(args||'').trim().slice(0,40)||'AHMED XMD'
      await sock.sendMessage(ctx.jid,{stickerPack:{name,publisher:'AHMED XMD',cover:buf,stickers:[{data:buf}]}})
    }catch(e){console.error('[stickerpack]',e?.message||e);return ctx.reply('Sticker pack could not be made. Please try again.')}
  }},
 {pattern:'username',aliases:['uname'],fromMe:true,desc:'username check/set/lookup — .username check <name>',usage:'.username check <name> • .username set <name> • .username lookup <name>',type:'owner',
  handler:async(sock,msg,args,ctx)=>{
    const parts=String(args||'').trim().split(/\s+/); const action=(parts[0]||'').toLowerCase(); const name=(parts[1]||'').replace(/^@/,'')
    try{
      if(action==='check'&&name){const r=await sock.checkUsernameAvailability(name);return ctx.reply(box('Username',['👤 *@'+name+'*',r&&r.available?'✅ Available':'❌ Not available']))}
      if(action==='set'&&name){await sock.setUsername(name);return ctx.reply(box('Username',['✅ Username set to *@'+name+'*']))}
      if(action==='lookup'&&name){const r=await sock.resolveUsername(name);return ctx.reply(box('Username Lookup',['👤 *@'+name+'*',r&&r.jid?'✅ Found':'❌ Not found']))}
      const info=await sock.getUsername().catch(()=>null)
      return ctx.reply(box('Username',[info&&info.username?'👤 *Yours:* @'+info.username:'👤 *Yours:* Not set','◦ .username check <name>','◦ .username set <name>','◦ .username lookup <name>']))
    }catch(e){console.error('[username]',e?.message||e);return ctx.reply('Username action could not be done. WhatsApp may not allow it on this account yet.')}
  }},
 {pattern:'myusername',aliases:[],fromMe:true,desc:'show your WhatsApp username',usage:'.myusername',type:'owner',
  handler:async(sock,msg,args,ctx)=>{
    try{const info=await sock.getUsername();return ctx.reply(box('My Username',[info&&info.username?'👤 *@'+info.username+'*':'👤 Not set yet','◦ Set: .username set <name>']))}
    catch(e){return ctx.reply('Username could not be checked. WhatsApp may not allow it on this account yet.')}
  }},
],_parseSchedule:parseSchedule}
