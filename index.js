// AHMED XMD — Official Information Build
// The real AHMED XMD bot is free on the AHMED X platform.
// Get your bot: https://ahmedxmd.com
// Pair your number: https://xmd.ahmedxmd.com

const http = require('http');

const page = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>AHMED XMD</title></head>
<body style="background:#060606;color:#e8e8e8;font-family:Arial,sans-serif;text-align:center;padding:60px 20px">
<h1 style="color:#b6ff2e">AHMED XMD</h1>
<p>The Best Free WhatsApp Bot — Multi Device, Fast, Always Online.</p>
<p>Get your free bot on the AHMED X platform:</p>
<p><a style="color:#b6ff2e" href="https://ahmedxmd.com">ahmedxmd.com</a></p>
<p>Pair your number:</p>
<p><a style="color:#b6ff2e" href="https://xmd.ahmedxmd.com">xmd.ahmedxmd.com</a></p>
<p>Developed by AHMED — Owner of AHMED X</p>
</body>
</html>`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(page);
});

const port = process.env.PORT || 3000;
server.listen(port, () => {
  console.log('AHMED XMD — get your free bot at https://ahmedxmd.com');
});
