const x = require('./xmd')
const ad = require('./lib/xmd-adapter')
ad.registerOurPlugins(x)
const core = require(require.resolve('./plugins-xmd/core.js'))
const fs = require('fs')
// core.js exports commands; find buildMenu via the module's internal: re-require with a probe
const src = fs.readFileSync('./plugins-xmd/core.js', 'utf8')
const mod = { exports: {} }
const fn = new Function('module', 'exports', 'require', src + '\nmodule.exports.__buildMenu = buildMenu; module.exports.__menuList = menuList;')
fn(mod, mod.exports, require)
const ctx = { botName: 'AHMED XMD', ownerName: 'AHMED X', prefix: '.', mode: 'PRIVATE', user: 'AHMED X' }
const text = mod.exports.__buildMenu(ctx)
fs.writeFileSync('/tmp/menu.txt', text)
console.log('chars:', text.length)
console.log('lines:', text.split('\n').length)
console.log('longest line:', Math.max(...text.split('\n').map((l) => l.length)))
