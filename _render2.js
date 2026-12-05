const x = require('./xmd')
const ad = require('./lib/xmd-adapter')
ad.registerOurPlugins(x)
const fs = require('fs')
const baseSrc = fs.readFileSync('./plugins-xmd/core.js', 'utf8')
const SC = {a:'ᴀ',b:'ʙ',c:'ᴄ',d:'ᴅ',e:'ᴇ',f:'ꜰ',g:'ɢ',h:'ʜ',i:'ɪ',j:'ᴊ',k:'ᴋ',l:'ʟ',m:'ᴍ',n:'ɴ',o:'ᴏ',p:'ᴘ',q:'ǫ',r:'ʀ',s:'s',t:'ᴛ',u:'ᴜ',v:'ᴠ',w:'ᴡ',x:'x',y:'ʏ',z:'ᴢ'}
function render(src) {
  const mod = { exports: {} }
  const fn = new Function('module', 'exports', 'require', src + '\nmodule.exports.__buildMenu = buildMenu;')
  fn(mod, mod.exports, require)
  const facade = ad.getFacade('923249405385')
  facade.startedAt = Date.now() - 5 * 60000
  return mod.exports.__buildMenu({ registry: facade.registry, session: facade, pushName: 'amed' })
}
function trim(text) {
  const lines = text.split('\n')
  const out = []
  let ownerCmds = 0, inOwner = false
  for (const l of lines) {
    if (l.includes('𝐎𝐖𝐍𝐄𝐑')) inOwner = true
    if (inOwner && l.startsWith('│ .')) { ownerCmds++; if (ownerCmds > 6) continue }
    if (inOwner && l.startsWith('└') && ownerCmds >= 6) { out.push(l); break }
    out.push(l)
  }
  out.push('', '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !')
  return out.join('\n')
}
const scFn = `\nfunction smallCaps(s){ return [...String(s).toLowerCase()].map(c => (${JSON.stringify(SC)})[c] || c).join('') }\n`
const v2 = baseSrc.replace('boldSerif(r.pattern.toUpperCase())', 'smallCaps(r.pattern)') + scFn
const v3 = baseSrc.replace('boldSerif(r.pattern.toUpperCase())', 'boldSans(r.pattern.toUpperCase())')
fs.writeFileSync('menu-sample2.txt', trim(render(v2)))
fs.writeFileSync('menu-sample3.txt', trim(render(v3)))
console.log('OK')
