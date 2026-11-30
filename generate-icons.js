/**
 * Generate simple placeholder icons for the PWA manifest.
 * Run once: node generate-icons.js
 */

const fs = require('fs');
const path = require('path');

// Create icons directory
const iconsDir = path.join(__dirname, 'public', 'icons');
if (!fs.existsSync(iconsDir)) fs.mkdirSync(iconsDir, { recursive: true });

// Generate a simple SVG-based PNG-like icon using base64 encoded minimal PNGs
// We'll create SVG files and minimal PNG stubs

function createSVGIcon(size) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" rx="${size * 0.18}" fill="#1565C0"/>
  <text x="${size/2}" y="${size * 0.65}" font-size="${size * 0.52}" text-anchor="middle" fill="white" font-family="Arial">🖨️</text>
  <text x="${size/2}" y="${size * 0.88}" font-size="${size * 0.12}" text-anchor="middle" fill="rgba(255,255,255,0.75)" font-family="Arial" font-weight="bold">PRINT</text>
</svg>`;
}

// Save SVG icons (browsers accept SVG too)
fs.writeFileSync(path.join(iconsDir, 'icon-192.svg'), createSVGIcon(192));
fs.writeFileSync(path.join(iconsDir, 'icon-512.svg'), createSVGIcon(512));

// Try to generate actual PNGs using sharp if available
try {
  const sharp = require('sharp');
  const svg192 = Buffer.from(createSVGIcon(192));
  const svg512 = Buffer.from(createSVGIcon(512));

  sharp(svg192).png().toFile(path.join(iconsDir, 'icon-192.png'), (err) => {
    if (err) console.log('Could not generate icon-192.png:', err.message);
    else console.log('✅ Generated icon-192.png');
  });

  sharp(svg512).png().toFile(path.join(iconsDir, 'icon-512.png'), (err) => {
    if (err) console.log('Could not generate icon-512.png:', err.message);
    else console.log('✅ Generated icon-512.png');
  });
} catch (e) {
  console.log('⚠️  sharp not available, using SVG icons instead (still works in most browsers)');
  // Update manifest to use SVG
  const manifestPath = path.join(__dirname, 'public', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.icons = [
    { src: '/icons/icon-192.svg', sizes: '192x192', type: 'image/svg+xml' },
    { src: '/icons/icon-512.svg', sizes: '512x512', type: 'image/svg+xml' }
  ];
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  console.log('✅ Manifest updated to use SVG icons');
}

console.log('✅ Icons generated in public/icons/');
