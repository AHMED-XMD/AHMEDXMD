process.chdir('/home/hatch/workspace/ahmedxmd-testbuild')
const x = require('./xmd')
const ad = require('./lib/xmd-adapter')
ad.registerOurPlugins(x)
const fs = require('fs')
const src = fs.readFileSync('./plugins-xmd/core.js', 'utf8')
const mod = { exports: {} }
const fn = new Function('module', 'exports', 'require', src + '\nmodule.exports.__buildMenu = buildMenu;')
fn(mod, mod.exports, require)
const facade = ad.getFacade('923249405385')
facade.startedAt = Date.now() - 5 * 60000
const ctx = { registry: facade.registry, session: facade, pushName: 'amed' }
const text = mod.exports.__buildMenu(ctx)
fs.writeFileSync('./menu-sample.txt', text)
console.log('chars:', text.length, 'lines:', text.split('\n').length)
