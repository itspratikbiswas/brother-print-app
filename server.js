/**
 * Brother DCP-B7500D Mobile Print Server — HTTPS Edition
 * Serves the WebUSB print app over HTTPS so Chrome on Android can use WebUSB.
 */

const https = require('https');
const http  = require('http');
const express = require('express');
const path  = require('path');
const fs    = require('fs');
const os    = require('os');
const selfsigned = require('selfsigned');
const QRCode = require('qrcode');

const app  = express();
const PORT = 3500;        // HTTPS
const HTTP_PORT = 3501;  // HTTP redirect

// ─── Generate or load self-signed cert ───────────────────────────────────────
const CERT_DIR  = path.join(__dirname, 'certs');
const CERT_FILE = path.join(CERT_DIR, 'cert.pem');
const KEY_FILE  = path.join(CERT_DIR, 'key.pem');

async function getCert() {
  if (fs.existsSync(CERT_FILE) && fs.existsSync(KEY_FILE)) {
    return { cert: fs.readFileSync(CERT_FILE), key: fs.readFileSync(KEY_FILE) };
  }

  if (!fs.existsSync(CERT_DIR)) fs.mkdirSync(CERT_DIR);

  const ip    = getLocalIP();
  const attrs = [{ name: 'commonName', value: ip }];
  const pems  = await selfsigned.generate(attrs, {
    days: 3650,
    algorithm: 'sha256',
    extensions: [
      { name: 'subjectAltName', altNames: [
          { type: 7, ip },
          { type: 7, ip: '127.0.0.1' },
          { type: 2, value: 'localhost' }
        ]
      }
    ]
  });

  fs.writeFileSync(CERT_FILE, pems.cert);
  fs.writeFileSync(KEY_FILE,  pems.private);
  console.log('✅ Self-signed certificate generated');
  return { cert: pems.cert, key: pems.private };
}

function getLocalIP() {
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const i of ifaces) {
      if (i.family === 'IPv4' && !i.internal) return i.address;
    }
  }
  return '127.0.0.1';
}

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ─── QR Code page ─────────────────────────────────────────────────────────────
app.get('/qr', async (req, res) => {
  const url = `https://${getLocalIP()}:${PORT}`;
  const qr  = await QRCode.toDataURL(url, { width: 280, margin: 2, color: { dark: '#1565C0' } });
  res.send(`<!DOCTYPE html><html><head>
<meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Scan to Print</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:sans-serif;background:#f0f4ff;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px;text-align:center}
  h1{color:#1565C0;font-size:1.5rem;margin-bottom:8px}
  p{color:#555;margin-bottom:20px;font-size:0.9rem}
  .qr-box{background:white;border-radius:20px;padding:20px;box-shadow:0 4px 24px rgba(21,101,192,0.15);display:inline-block}
  img{display:block}
  code{background:#e8f0fe;color:#1565C0;padding:10px 20px;border-radius:10px;font-size:1rem;display:block;margin-top:16px;word-break:break-all}
  .warn{background:#fff3cd;border:1px solid #ffc107;border-radius:10px;padding:12px 16px;margin-top:16px;font-size:0.82rem;color:#856404;text-align:left}
</style></head><body>
<h1>🖨️ Brother Print App</h1>
<p>Scan with Chrome on your Android phone:</p>
<div class="qr-box"><img src="${qr}" alt="QR"/></div>
<code>${url}</code>
<div class="warn">
  ⚠️ <strong>First visit:</strong> Chrome will show a security warning (untrusted cert).<br/>
  Tap <strong>"Advanced" → "Proceed to ${getLocalIP()}"</strong> — this is safe, it's your own PC.
</div>
</body></html>`);
});

// ─── Catch-all → serve app ────────────────────────────────────────────────────
app.get('/{*path}', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ─── HTTP → HTTPS redirect ────────────────────────────────────────────────────
const redirectApp = express();
redirectApp.use((req, res) => {
  res.redirect(301, `https://${req.hostname}:${PORT}${req.url}`);
});

// ─── Start servers ────────────────────────────────────────────────────────────
getCert().then(({ cert, key }) => {
  const httpsServer = https.createServer({ cert, key }, app);
  const httpServer  = http.createServer(redirectApp);

  httpsServer.listen(PORT, '0.0.0.0', () => {
    const ip = getLocalIP();
    console.log('\n╔══════════════════════════════════════════════════════╗');
    console.log('║   🖨️  Brother DCP-B7500D Mobile Print App            ║');
    console.log('╠══════════════════════════════════════════════════════╣');
    console.log(`║  HTTPS server on port ${PORT}                           ║`);
    console.log(`║                                                        ║`);
    console.log(`║  Open on your PHONE (Chrome):                          ║`);
    console.log(`║  👉 https://${ip}:${PORT}                        ║`);
    console.log(`║                                                        ║`);
    console.log(`║  Scan QR code from PC browser:                         ║`);
    console.log(`║  http://localhost:${HTTP_PORT}/qr                           ║`);
    console.log('╚══════════════════════════════════════════════════════╝\n');
    console.log('⚠️  On first open, Chrome will warn about the certificate.');
    console.log('   Tap Advanced → Proceed to continue. This is your own PC.\n');
  });

  httpServer.listen(HTTP_PORT, '0.0.0.0', () => {
    console.log(`📡 QR page at: http://localhost:${HTTP_PORT}/qr\n`);
  });
});
