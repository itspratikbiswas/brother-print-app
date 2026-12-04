/**
 * Brother DCP-B7500D Pro Mobile Print App — WebUSB + PJL + PCL5/PDF Engine
 * Zero ads, 100% client-side, works offline via Service Worker.
 */

// ═══════════════════════════════════════════════════════════════════
//  CONSTANTS & STATE
// ═══════════════════════════════════════════════════════════════════
const BROTHER_VID = 0x04F9;
const BROTHER_PID = 0x041B;
const HISTORY_KEY = 'brother_print_history_v2';

const PAPER_MM = {
  A4:        { w: 210,   h: 297,   pcl: 26, pjl: 'A4' },
  Letter:    { w: 215.9, h: 279.4, pcl: 2,  pjl: 'LETTER' },
  Legal:     { w: 215.9, h: 355.6, pcl: 3,  pjl: 'LEGAL' },
  A5:        { w: 148,   h: 210,   pcl: 25, pjl: 'A5' },
  B5:        { w: 176,   h: 250,   pcl: 45, pjl: 'JISB5' },
  Executive: { w: 184.2, h: 266.7, pcl: 1,  pjl: 'EXECUTIVE' }
};

const state = {
  device: null,
  ifaceNum: null,
  epOut: null,
  epIn: null,
  inputMode: 'file', // 'file' | 'camera' | 'note' | 'idcard'
  queue: [],         // Array of { id, file, type, name, size, pdfDoc, pageCount, img }
  activeIdx: -1,
  previewPage: 1,
  rotation: 0,       // 0, 90, 180, 270
  idFrontImg: null,
  idBackImg: null,
  isPrinting: false,
  history: loadHistory()
};

// Configure PDF.js worker if available
if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
}

// ═══════════════════════════════════════════════════════════════════
//  DOM HELPERS
// ═══════════════════════════════════════════════════════════════════
const $ = (id) => document.getElementById(id);

let _toastTimer = null;
function toast(msg, type = '') {
  const el = $('toast');
  el.textContent = msg;
  el.className = 'show ' + type;
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => { el.className = ''; }, 3600);
}

function fmtSize(b) {
  if (b < 1024) return b + ' B';
  if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
  return (b / 1048576).toFixed(2) + ' MB';
}

function fileExt(name) {
  return (name.split('.').pop() || '').toLowerCase();
}

function fileIcon(name) {
  const e = fileExt(name);
  if (e === 'pdf') return '📋';
  if (['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'tif', 'tiff'].includes(e)) return '🖼️';
  if (['txt', 'md', 'csv', 'log', 'json'].includes(e)) return '📄';
  return '📁';
}

function setProgress(pct, text) {
  $('prog-wrap').style.display = 'block';
  $('prog-bar').style.width = Math.min(100, Math.max(0, pct)) + '%';
  $('prog-pct').textContent = Math.round(pct) + '%';
  if (text) $('prog-text').textContent = text;
}

function hideProgress() {
  $('prog-wrap').style.display = 'none';
}

// ═══════════════════════════════════════════════════════════════════
//  NAVIGATION & MODES
// ═══════════════════════════════════════════════════════════════════
function showPage(name, btn) {
  document.querySelectorAll('.page').forEach((p) => p.classList.remove('on'));
  document.querySelectorAll('nav .tab').forEach((b) => b.classList.remove('on'));
  $('p-' + name).classList.add('on');
  if (btn) btn.classList.add('on');
  if (name === 'status') renderStatusPage();
}

function setInputMode(mode, btn) {
  state.inputMode = mode;
  document.querySelectorAll('.mode-btn').forEach((b) => b.classList.remove('on'));
  if (btn) btn.classList.add('on');

  ['file', 'camera', 'note', 'idcard'].forEach((m) => {
    $('mode-' + m).style.display = (m === mode) ? 'block' : 'none';
  });

  // Show image adjustments for camera, image files, or idcard
  updateEditorVisibility();
  renderPreview();
  updatePrintButton();
}

function toggleAdvanced() {
  const el = $('adv-settings');
  const open = el.style.display === 'block';
  el.style.display = open ? 'none' : 'block';
  $('adv-toggle').textContent = open ? '▾ Show Advanced Brother Settings' : '▴ Hide Advanced Brother Settings';
}

// ═══════════════════════════════════════════════════════════════════
//  WEBUSB CONNECTION
// ═══════════════════════════════════════════════════════════════════
function showUsbAlert(html) {
  const el = $('usb-diag-alert');
  if (!el) return;
  if (!html) { el.style.display = 'none'; el.innerHTML = ''; return; }
  el.innerHTML = html;
  el.style.display = 'block';
}

async function connectUSB(showAll = false) {
  showUsbAlert(null);

  if (!navigator.usb) {
    const msg = '❌ <strong>WebUSB is not available in this browser.</strong><br/>Please open this URL directly in <strong>Google Chrome</strong> (not Samsung Internet, Mi Browser, or an in-app browser).';
    showUsbAlert(msg);
    toast('❌ Open in Google Chrome for USB printing.', 'err');
    return;
  }

  try {
    const filters = showAll ? [] : [{ vendorId: BROTHER_VID }];
    const device = await navigator.usb.requestDevice({ filters });
    await openUsbDevice(device);
    showUsbAlert(null);
    toast('✅ Printer connected!', 'ok');
  } catch (err) {
    if (err.name === 'NotFoundError') {
      if (!showAll) {
        showUsbAlert(
          '<strong>No Brother printer selected / found.</strong><br/>' +
          '1️⃣ Tap <strong>"All USB Devices"</strong> above right to check if any USB device appears.<br/>' +
          '2️⃣ On Oppo / Realme / OnePlus / Vivo / Xiaomi: go to <strong>Settings → Additional Settings → OTG Connection</strong> and turn it <strong>ON</strong>.<br/>' +
          '3️⃣ Ensure the printer is <strong>powered ON</strong> (not asleep) and your USB-B cable + OTG adapter are firmly connected.'
        );
      } else {
        showUsbAlert(
          '<strong>No USB devices detected by your phone.</strong><br/>' +
          '• Turn ON <strong>OTG Connection</strong> in Android Settings.<br/>' +
          '• Check your OTG adapter & printer USB cable (some adapters are charge-only or loose).'
        );
      }
      toast('⚠️ No printer detected — see checklist', 'warn');
    } else {
      const detail = escapeHtml(`${err.name}: ${err.message}`);
      let hint = '';
      if (/claim|access|busy|network|security/i.test(err.name + ' ' + err.message)) {
        hint = '<br/>💡 <strong>Fix:</strong> Android\'s built-in Print Service may have locked the printer. Go to <strong>Android Settings → Connected devices → Printing</strong> and turn OFF <strong>Default Print Service</strong>, then replug OTG.';
      }
      showUsbAlert(`<strong>Connection failed:</strong> ${detail}${hint}`);
      toast('❌ ' + err.message, 'err');
    }
  }
}

async function openUsbDevice(device) {
  await device.open();
  if (device.configuration === null) {
    await device.selectConfiguration(1);
  }

  let ifaceNum = 0;
  let epOut = null;
  let epIn = null;

  // Prefer Printer Class (0x07)
  for (const iface of device.configuration.interfaces) {
    for (const alt of iface.alternates) {
      if (alt.interfaceClass === 7) {
        ifaceNum = iface.interfaceNumber;
        for (const ep of alt.endpoints) {
          if (ep.direction === 'out' && ep.type === 'bulk' && epOut === null) epOut = ep.endpointNumber;
          if (ep.direction === 'in' && ep.type === 'bulk' && epIn === null) epIn = ep.endpointNumber;
        }
        break;
      }
    }
    if (epOut !== null) break;
  }

  // Fallback to interface 0 bulk endpoints
  if (epOut === null && device.configuration.interfaces.length > 0) {
    const first = device.configuration.interfaces[0];
    ifaceNum = first.interfaceNumber;
    for (const alt of first.alternates) {
      for (const ep of alt.endpoints) {
        if (ep.direction === 'out' && ep.type === 'bulk' && epOut === null) epOut = ep.endpointNumber;
        if (ep.direction === 'in' && ep.type === 'bulk' && epIn === null) epIn = ep.endpointNumber;
      }
    }
  }

  if (epOut === null) {
    throw new Error('No Bulk OUT printer endpoint found on this USB device.');
  }

  await device.claimInterface(ifaceNum);

  state.device = device;
  state.ifaceNum = ifaceNum;
  state.epOut = epOut;
  state.epIn = epIn;

  onUsbConnected();
}

function onUsbConnected() {
  const name = state.device.productName || 'Brother DCP-B7500D';
  const vid = '0x' + state.device.vendorId.toString(16).toUpperCase().padStart(4, '0');
  const pid = '0x' + state.device.productId.toString(16).toUpperCase().padStart(4, '0');

  $('pi-name').textContent = name;
  $('pi-sub').textContent = `VID ${vid} · PID ${pid} · EP OUT ${state.epOut}${state.epIn ? ' / IN ' + state.epIn : ''}`;
  $('printer-info').classList.add('show');
  $('connect-btn').textContent = '✅ Printer Connected';
  $('connect-btn').classList.add('connected');
  $('dot').className = 'dot ok';
  $('usb-status').textContent = name + ' ready';

  updatePrintButton();
  renderStatusPage();
}

async function disconnectUSB() {
  if (state.device) {
    try { await state.device.releaseInterface(state.ifaceNum); } catch {}
    try { await state.device.close(); } catch {}
  }
  state.device = null;
  state.ifaceNum = null;
  state.epOut = null;
  state.epIn = null;

  $('printer-info').classList.remove('show');
  $('connect-btn').textContent = '🔌 Connect Brother via USB OTG';
  $('connect-btn').classList.remove('connected');
  $('dot').className = 'dot err';
  $('usb-status').textContent = 'Printer not connected';

  updatePrintButton();
  renderStatusPage();
  toast('Printer disconnected');
}

// Handle physical unplug
navigator.usb?.addEventListener('disconnect', (e) => {
  if (state.device && e.device === state.device) {
    state.device = null;
    state.ifaceNum = null;
    state.epOut = null;
    state.epIn = null;
    $('printer-info').classList.remove('show');
    $('connect-btn').textContent = '🔌 Connect Brother via USB OTG';
    $('connect-btn').classList.remove('connected');
    $('dot').className = 'dot err';
    $('usb-status').textContent = 'USB cable disconnected';
    updatePrintButton();
    renderStatusPage();
    toast('⚠️ USB printer unplugged', 'warn');
  }
});

// Auto-reconnect previously paired Brother device
async function tryAutoReconnect() {
  if (!navigator.usb) return;
  try {
    const devices = await navigator.usb.getDevices();
    const brother = devices.find((d) => d.vendorId === BROTHER_VID) || devices[0];
    if (brother) {
      await openUsbDevice(brother);
      toast('🔌 Printer auto-reconnected!', 'ok');
    }
  } catch {
    state.device = null;
  }
}

// ═══════════════════════════════════════════════════════════════════
//  FILE QUEUE & INPUT HANDLERS
// ═══════════════════════════════════════════════════════════════════
async function handleFilesSelected(fileList) {
  if (!fileList || fileList.length === 0) return;

  for (const file of Array.from(fileList)) {
    const ext = fileExt(file.name);
    const item = {
      id: Date.now() + Math.random(),
      file,
      name: file.name,
      size: file.size,
      ext,
      type: ext === 'pdf' ? 'pdf' : (['txt', 'md', 'csv', 'log', 'json'].includes(ext) ? 'text' : 'image'),
      pdfDoc: null,
      pageCount: 1,
      img: null,
      text: null
    };

    try {
      if (item.type === 'pdf') {
        if (window.pdfjsLib) {
          const buf = await file.arrayBuffer();
          item.pdfDoc = await window.pdfjsLib.getDocument({ data: buf }).promise;
          item.pageCount = item.pdfDoc.numPages;
        }
      } else if (item.type === 'text') {
        item.text = await file.text();
        item.pageCount = Math.max(1, Math.ceil(item.text.split('\n').length / 55));
      } else {
        item.img = await loadImageFromFile(file);
      }
      state.queue.push(item);
    } catch (err) {
      toast(`❌ Failed to load "${file.name}": ${err.message}`, 'err');
    }
  }

  if (state.queue.length > 0 && state.activeIdx === -1) {
    state.activeIdx = 0;
    state.previewPage = 1;
  } else if (state.queue.length > 0) {
    state.activeIdx = state.queue.length - 1;
    state.previewPage = 1;
  }

  renderQueue();
  updateEditorVisibility();
  await renderPreview();
  updatePrintButton();
}

function selectQueueItem(idx) {
  state.activeIdx = idx;
  state.previewPage = 1;
  state.rotation = 0;
  renderQueue();
  updateEditorVisibility();
  renderPreview();
}

function removeQueueItem(idx, ev) {
  if (ev) ev.stopPropagation();
  state.queue.splice(idx, 1);
  if (state.queue.length === 0) {
    state.activeIdx = -1;
  } else if (state.activeIdx >= state.queue.length) {
    state.activeIdx = state.queue.length - 1;
  }
  state.previewPage = 1;
  renderQueue();
  updateEditorVisibility();
  renderPreview();
  updatePrintButton();
}

function clearQueue() {
  state.queue = [];
  state.activeIdx = -1;
  state.previewPage = 1;
  $('file-input').value = '';
  $('camera-input').value = '';
  renderQueue();
  updateEditorVisibility();
  renderPreview();
  updatePrintButton();
}

function renderQueue() {
  const wrap = $('queue-list');
  if (state.queue.length === 0) {
    wrap.innerHTML = '';
    wrap.style.display = 'none';
    return;
  }

  wrap.style.display = 'flex';
  wrap.innerHTML = state.queue.map((item, i) => `
    <div class="q-item ${i === state.activeIdx ? 'active' : ''}" onclick="selectQueueItem(${i})">
      <div class="q-icon">${fileIcon(item.name)}</div>
      <div class="q-info">
        <div class="q-name">${escapeHtml(item.name)}</div>
        <div class="q-meta">${fmtSize(item.size)} · ${item.pageCount} ${item.pageCount === 1 ? 'page' : 'pages'}</div>
      </div>
      <button class="q-rm" onclick="removeQueueItem(${i}, event)" title="Remove">✕</button>
    </div>
  `).join('');
}

async function handleCameraCapture(file) {
  if (!file) return;
  // Auto-enable document scan filter for camera shots
  $('img-filter').value = 'docbw';
  state.queue = [];
  state.activeIdx = -1;
  await handleFilesSelected([file]);
  toast('📷 Photo loaded with Document Scan filter!', 'ok');
}

async function handleIdCardImage(side, file) {
  if (!file) return;
  try {
    const img = await loadImageFromFile(file);
    if (side === 'front') {
      state.idFrontImg = img;
      $('id-front-label').textContent = '✅ ' + file.name;
    } else {
      state.idBackImg = img;
      $('id-back-label').textContent = '✅ ' + file.name;
    }
    await renderPreview();
    updatePrintButton();
  } catch (err) {
    toast('❌ Could not load image: ' + err.message, 'err');
  }
}

function rotatePreview() {
  state.rotation = (state.rotation + 90) % 360;
  renderPreview();
}

function changePreviewPage(delta) {
  const item = state.queue[state.activeIdx];
  if (!item) return;
  const next = state.previewPage + delta;
  if (next >= 1 && next <= item.pageCount) {
    state.previewPage = next;
    renderPreview();
  }
}

function updateEditorVisibility() {
  const item = state.queue[state.activeIdx];
  const isPdf = (state.inputMode === 'file' && item?.type === 'pdf');
  const isImg = ((state.inputMode === 'file' || state.inputMode === 'camera') && item?.type === 'image') || state.inputMode === 'idcard';

  $('pdf-range-box').style.display = isPdf ? 'block' : 'none';
  $('image-tools-box').style.display = (isImg || isPdf) ? 'block' : 'none';
  $('fit-row').style.display = isImg ? 'grid' : 'none';
  $('note-tools-box').style.display = (state.inputMode === 'note' || item?.type === 'text') ? 'block' : 'none';
}

// ═══════════════════════════════════════════════════════════════════
//  LIVE CANVAS PREVIEW ENGINE
// ═══════════════════════════════════════════════════════════════════
async function renderPreview() {
  const canvas = $('preview-canvas');
  const ctx = canvas.getContext('2d');
  const pager = $('preview-pager');
  const card = $('preview-card');

  const paper = PAPER_MM[$('paper').value] || PAPER_MM.A4;
  const orient = $('orient').value;
  const pw = orient === 'landscape' ? paper.h : paper.w;
  const ph = orient === 'landscape' ? paper.w : paper.h;

  // Preview resolution (~4 px/mm for crisp preview)
  const scale = 4;
  canvas.width = Math.round(pw * scale);
  canvas.height = Math.round(ph * scale);

  // White paper background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Check if we have content to preview
  let hasContent = false;

  if (state.inputMode === 'note') {
    const text = $('note-text').value;
    hasContent = text.trim().length > 0;
    pager.style.display = 'none';
    if (hasContent) {
      drawTextOnCanvas(ctx, canvas.width, canvas.height, text, parseInt($('note-fontsize').value) || 12);
    }
  } else if (state.inputMode === 'idcard') {
    hasContent = !!(state.idFrontImg || state.idBackImg);
    pager.style.display = 'none';
    if (hasContent) {
      drawIdCardOnCanvas(ctx, canvas.width, canvas.height);
    }
  } else {
    const item = state.queue[state.activeIdx];
    if (item) {
      hasContent = true;
      if (item.type === 'pdf') {
        if (item.pdfDoc) {
          pager.style.display = 'flex';
          $('page-indicator').textContent = `Page ${state.previewPage} / ${item.pageCount}`;
          await drawPdfPageOnCanvas(item.pdfDoc, state.previewPage, canvas);
        } else {
          pager.style.display = 'none';
          drawPlaceholder(ctx, canvas.width, canvas.height, '📋 PDF Ready\n' + item.name + '\n(Native PDF Pass-Through)');
        }
      } else if (item.type === 'image' && item.img) {
        pager.style.display = 'none';
        drawImageOnCanvas(ctx, canvas.width, canvas.height, item.img);
      } else if (item.type === 'text') {
        pager.style.display = 'none';
        drawTextOnCanvas(ctx, canvas.width, canvas.height, item.text || '', parseInt($('note-fontsize').value) || 11);
      }
    } else {
      pager.style.display = 'none';
    }
  }

  card.style.display = hasContent ? 'block' : 'none';
  if (hasContent) {
    applyCanvasFilters(ctx, canvas.width, canvas.height);
    drawMarginGuides(ctx, canvas.width, canvas.height);
  }
}

function getMarginPx(width, height) {
  const m = $('margin-mode').value;
  if (m === 'none') return 0;
  if (m === 'wide') return Math.round(Math.min(width, height) * 0.085);
  return Math.round(Math.min(width, height) * 0.045); // normal ~10mm
}

function drawMarginGuides(ctx, w, h) {
  const m = getMarginPx(w, h);
  if (m <= 0) return;
  ctx.save();
  ctx.strokeStyle = 'rgba(21, 101, 192, 0.2)';
  ctx.setLineDash([6, 6]);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(m, m, w - m * 2, h - m * 2);
  ctx.restore();
}

async function drawPdfPageOnCanvas(pdfDoc, pageNum, canvas) {
  const page = await pdfDoc.getPage(pageNum);
  const vp1 = page.getViewport({ scale: 1, rotation: state.rotation });
  const m = getMarginPx(canvas.width, canvas.height);
  const availW = canvas.width - m * 2;
  const availH = canvas.height - m * 2;
  const fitScale = Math.min(availW / vp1.width, availH / vp1.height);
  const vp = page.getViewport({ scale: fitScale, rotation: state.rotation });

  const off = document.createElement('canvas');
  off.width = Math.round(vp.width);
  off.height = Math.round(vp.height);
  await page.render({ canvasContext: off.getContext('2d'), viewport: vp }).promise;

  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const dx = Math.round((canvas.width - off.width) / 2);
  const dy = Math.round((canvas.height - off.height) / 2);
  ctx.drawImage(off, dx, dy);
}

function drawImageOnCanvas(ctx, cw, ch, img) {
  const m = getMarginPx(cw, ch);
  const availW = cw - m * 2;
  const availH = ch - m * 2;
  const fit = $('fit-mode').value;

  const rot = state.rotation;
  const iw = (rot === 90 || rot === 270) ? img.height : img.width;
  const ih = (rot === 90 || rot === 270) ? img.width : img.height;

  let drawW, drawH;
  if (fit === 'fill') {
    const s = Math.max(availW / iw, availH / ih);
    drawW = iw * s;
    drawH = ih * s;
  } else {
    const s = Math.min(availW / iw, availH / ih);
    drawW = iw * s;
    drawH = ih * s;
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(m, m, availW, availH);
  ctx.clip();

  ctx.translate(cw / 2, ch / 2);
  ctx.rotate((rot * Math.PI) / 180);
  if (rot === 90 || rot === 270) {
    ctx.drawImage(img, -drawH / 2, -drawW / 2, drawH, drawW);
  } else {
    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  }
  ctx.restore();
}

function drawIdCardOnCanvas(ctx, cw, ch) {
  const m = getMarginPx(cw, ch);
  const cardW = Math.round((cw - m * 2) * 0.62); // Standard ID card width ~85.6mm on A4
  const cardH = Math.round(cardW * (54 / 85.6));
  const cx = Math.round((cw - cardW) / 2);
  const topY = Math.round(ch * 0.14);
  const botY = Math.round(ch * 0.54);

  const drawSlot = (img, y, label) => {
    ctx.save();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.strokeRect(cx, y, cardW, cardH);
    if (img) {
      const s = Math.min(cardW / img.width, cardH / img.height);
      const dw = img.width * s;
      const dh = img.height * s;
      ctx.drawImage(img, cx + (cardW - dw) / 2, y + (cardH - dh) / 2, dw, dh);
    } else {
      ctx.fillStyle = '#94a3b8';
      ctx.font = `600 ${Math.round(cw * 0.03)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(label, cx + cardW / 2, y + cardH / 2);
    }
    ctx.restore();
  };

  drawSlot(state.idFrontImg, topY, 'FRONT SIDE');
  drawSlot(state.idBackImg, botY, 'BACK SIDE');
}

function drawTextOnCanvas(ctx, cw, ch, text, ptSize = 12) {
  const m = getMarginPx(cw, ch) || Math.round(cw * 0.05);
  const pxSize = Math.max(12, Math.round((ptSize / 72) * (cw / 8.27)));
  const lineH = Math.round(pxSize * 1.4);
  const maxW = cw - m * 2;

  ctx.save();
  ctx.fillStyle = '#000000';
  ctx.font = `${pxSize}px "Courier New", monospace`;
  ctx.textBaseline = 'top';

  const lines = wrapTextLines(ctx, text, maxW);
  let y = m;
  for (const line of lines) {
    if (y + lineH > ch - m) break;
    ctx.fillText(line, m, y);
    y += lineH;
  }
  ctx.restore();
}

function drawPlaceholder(ctx, cw, ch, text) {
  ctx.save();
  ctx.fillStyle = '#334155';
  ctx.font = `600 ${Math.round(cw * 0.035)}px sans-serif`;
  ctx.textAlign = 'center';
  const lines = text.split('\n');
  lines.forEach((l, i) => {
    ctx.fillText(l, cw / 2, ch / 2 + (i - 1) * Math.round(cw * 0.06));
  });
  ctx.restore();
}

function applyCanvasFilters(ctx, w, h) {
  const filter = $('img-filter').value;
  const bright = parseInt($('img-bright').value) || 0;
  const contrast = parseInt($('img-contrast').value) || 0;

  if (filter === 'original' && bright === 0 && contrast === 0) return;

  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  const cFactor = (259 * (contrast + 255)) / (255 * (259 - contrast));

  for (let i = 0; i < d.length; i += 4) {
    let r = d[i], g = d[i + 1], b = d[i + 2];

    if (bright !== 0) {
      r += bright; g += bright; b += bright;
    }
    if (contrast !== 0) {
      r = cFactor * (r - 128) + 128;
      g = cFactor * (g - 128) + 128;
      b = cFactor * (b - 128) + 128;
    }

    r = Math.min(255, Math.max(0, r));
    g = Math.min(255, Math.max(0, g));
    b = Math.min(255, Math.max(0, b));

    if (filter === 'gray') {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      r = g = b = lum;
    } else if (filter === 'docbw') {
      // High-contrast crisp laser document scan curve
      let lum = 0.299 * r + 0.587 * g + 0.114 * b;
      lum = lum > 175 ? 255 : (lum < 95 ? 0 : (lum - 95) * (255 / 80));
      r = g = b = lum;
    }

    d[i] = r; d[i + 1] = g; d[i + 2] = b;
  }
  ctx.putImageData(imgData, 0, 0);
}

// ═══════════════════════════════════════════════════════════════════
//  PAGE RANGE PARSER
// ═══════════════════════════════════════════════════════════════════
function getSelectedPageNumbers(totalPages) {
  const mode = $('page-range-mode').value;
  if (mode === 'all') {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  if (mode === 'current') {
    return [Math.min(totalPages, Math.max(1, state.previewPage))];
  }
  if (mode === 'odd') {
    return Array.from({ length: totalPages }, (_, i) => i + 1).filter((p) => p % 2 === 1);
  }
  if (mode === 'even') {
    const ev = Array.from({ length: totalPages }, (_, i) => i + 1).filter((p) => p % 2 === 0);
    return ev.length ? ev : [1];
  }

  // Custom e.g. "1-3, 5, 8-10"
  const raw = ($('page-range-custom').value || '').trim();
  if (!raw) return Array.from({ length: totalPages }, (_, i) => i + 1);

  const pages = new Set();
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed.includes('-')) {
      const [a, b] = trimmed.split('-').map((n) => parseInt(n.trim(), 10));
      if (!isNaN(a) && !isNaN(b)) {
        const start = Math.max(1, Math.min(a, b));
        const end = Math.min(totalPages, Math.max(a, b));
        for (let p = start; p <= end; p++) pages.add(p);
      }
    } else {
      const n = parseInt(trimmed, 10);
      if (!isNaN(n) && n >= 1 && n <= totalPages) pages.add(n);
    }
  }
  return pages.size > 0 ? Array.from(pages).sort((a, b) => a - b) : [1];
}

// ═══════════════════════════════════════════════════════════════════
//  PRINT PIPELINE (PJL + PDF 1.7 + PCL5 RASTER + RAW PCL TEXT)
// ═══════════════════════════════════════════════════════════════════
function getPrintSettings() {
  return {
    copies: Math.min(99, Math.max(1, parseInt($('copies').value, 10) || 1)),
    collate: $('collate').value === 'on',
    orient: $('orient').value,
    paperKey: $('paper').value,
    paper: PAPER_MM[$('paper').value] || PAPER_MM.A4,
    duplex: $('duplex').value, // 'off' | 'long' | 'short'
    nup: parseInt($('nup').value, 10) || 1,
    tray: $('tray').value,     // 'AUTO' | 'TRAY1' | 'MANUAL'
    media: $('media').value,   // 'PLAIN' | 'THIN' | 'THICK' | 'RECYCLED' | 'BOND' | 'ENVELOPE'
    quality: $('quality').value, // 'draft' (300) | 'normal' (600) | 'fine' (1200)
    eco: $('eco-mode').value === 'on',
    density: parseInt($('density').value, 10) || 0,
    engine: $('engine-mode').value // 'auto' | 'pcl5' | 'pdf' | 'rawtext'
  };
}

function buildPjlHeader(lang, s, jobName = 'MobilePrint') {
  const dpi = s.quality === 'draft' ? 300 : (s.quality === 'fine' ? 1200 : 600);
  const lines = [
    `\x1B%-12345X@PJL JOB NAME="${jobName.replace(/"/g, '')}"`,
    `@PJL SET COPIES=${s.copies}`,
    `@PJL SET QTY=${s.collate ? s.copies : 1}`,
    `@PJL SET ORIENTATION=${s.orient.toUpperCase()}`,
    `@PJL SET PAPER=${s.paper.pjl}`,
    `@PJL SET RESOLUTION=${dpi}`,
    `@PJL SET ECONOMODE=${s.eco ? 'ON' : 'OFF'}`,
    `@PJL SET DENSITY=${s.density}`,
    `@PJL SET MEDIATYPE=${s.media}`,
    `@PJL SET MANUALFEED=${s.tray === 'MANUAL' ? 'ON' : 'OFF'}`
  ];

  if (s.tray !== 'AUTO' && s.tray !== 'MANUAL') {
    lines.push(`@PJL SET MEDIASOURCE=${s.tray}`);
  }
  if (s.duplex === 'long') {
    lines.push(`@PJL SET DUPLEX=ON`, `@PJL SET BINDING=LONGEDGE`);
  } else if (s.duplex === 'short') {
    lines.push(`@PJL SET DUPLEX=ON`, `@PJL SET BINDING=SHORTEDGE`);
  } else {
    lines.push(`@PJL SET DUPLEX=OFF`);
  }

  lines.push(`@PJL ENTER LANGUAGE=${lang}`);
  return lines.join('\r\n') + '\r\n';
}

function buildPjlFooter() {
  return `\x1B%-12345X@PJL EOJ\r\n\x1B%-12345X`;
}

async function doPrint() {
  if (!state.device) {
    toast('🔌 Connect your printer first!', 'warn');
    return;
  }
  if (state.isPrinting) return;

  state.isPrinting = true;
  const btn = $('print-btn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spin"></span><span>Preparing job…</span>';

  const s = getPrintSettings();

  try {
    if (state.inputMode === 'note') {
      const text = $('note-text').value;
      if (!text.trim()) throw new Error('Note is empty.');
      await printTextContent('Quick Note', text, s);
      addHistory('📝 Quick Note', 1, s);
    } else if (state.inputMode === 'idcard') {
      if (!state.idFrontImg && !state.idBackImg) throw new Error('Select at least one ID side.');
      const canvas = await renderHighResIdCard(s);
      await printCanvases('ID Card Copy', [canvas], s);
      addHistory('🆔 ID Card Layout', 1, s);
    } else {
      if (state.queue.length === 0) throw new Error('Select a file first.');
      for (let i = 0; i < state.queue.length; i++) {
        const item = state.queue[i];
        setProgress(5, `Job ${i + 1}/${state.queue.length}: ${item.name}`);
        await printQueueItem(item, s);
        addHistory(item.name, item.pageCount, s);
      }
    }

    setProgress(100, 'Sent to Brother DCP-B7500D!');
    toast(`✅ Print job sent! (${s.copies} ${s.copies === 1 ? 'copy' : 'copies'})`, 'ok');
    setTimeout(hideProgress, 2500);
  } catch (err) {
    toast('❌ ' + err.message, 'err');
    console.error(err);
    hideProgress();
  } finally {
    state.isPrinting = false;
    updatePrintButton();
  }
}

async function printQueueItem(item, s) {
  const hasFilters = $('img-filter').value !== 'original' ||
    parseInt($('img-bright').value, 10) !== 0 ||
    parseInt($('img-contrast').value, 10) !== 0 ||
    state.rotation !== 0;

  if (item.type === 'text') {
    await printTextContent(item.name, item.text || '', s);
    return;
  }

  if (item.type === 'pdf') {
    const rangeMode = $('page-range-mode').value;
    const canPassThrough =
      item.pdfDoc === null ||
      (s.engine !== 'pcl5' && rangeMode === 'all' && s.nup === 1 && !hasFilters);

    if (canPassThrough && s.engine !== 'pcl5') {
      setProgress(25, 'Sending native PDF to printer…');
      const pdfBytes = new Uint8Array(await item.file.arrayBuffer());
      const hdr = new TextEncoder().encode(buildPjlHeader('PDF', s, item.name));
      const ftr = new TextEncoder().encode(buildPjlFooter());
      await sendBuffersOverUsb([hdr, pdfBytes, ftr]);
      return;
    }

    // Render selected pages (and optional N-up) to high-res canvases
    const pages = getSelectedPageNumbers(item.pageCount);
    const canvases = await renderPdfPagesToCanvases(item.pdfDoc, pages, s);
    await printCanvases(item.name, canvases, s);
    return;
  }

  // Image
  const canvas = await renderHighResImage(item.img, s);
  await printCanvases(item.name, [canvas], s);
}

async function printTextContent(name, text, s) {
  if (s.engine === 'rawtext') {
    const pt = parseInt($('note-fontsize').value, 10) || 12;
    const cpi = pt <= 10 ? 12 : 10;
    const hdr = buildPjlHeader('PCL', s, name) +
      `\x1BE\x1B&l${s.orient === 'landscape' ? 1 : 0}O\x1B&l${s.paper.pcl}A\x1B(s0p${cpi}h${pt}v0s0b3T`;
    const pages = paginatePlainText(text, 58);
    const body = pages.join('\x0C') + '\x0C\x1BE';
    const bytes = new TextEncoder().encode(hdr + body + buildPjlFooter());
    await sendBuffersOverUsb([bytes]);
    return;
  }

  // Render formatted multi-page text to canvases so Unicode/wrap/margins look crisp
  const dpi = s.quality === 'draft' ? 200 : 300;
  const pw = s.orient === 'landscape' ? s.paper.h : s.paper.w;
  const ph = s.orient === 'landscape' ? s.paper.w : s.paper.h;
  const cw = Math.round((pw / 25.4) * dpi);
  const ch = Math.round((ph / 25.4) * dpi);

  const pt = parseInt($('note-fontsize').value, 10) || 12;
  const pxSize = Math.round((pt / 72) * dpi);
  const lineH = Math.round(pxSize * 1.45);
  const margin = Math.round(dpi * 0.55);

  const probe = document.createElement('canvas').getContext('2d');
  probe.font = `${pxSize}px "Courier New", monospace`;
  const allLines = wrapTextLines(probe, text, cw - margin * 2);

  const linesPerPage = Math.max(1, Math.floor((ch - margin * 2) / lineH));
  const canvases = [];
  for (let i = 0; i < allLines.length; i += linesPerPage) {
    const c = document.createElement('canvas');
    c.width = cw;
    c.height = ch;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cw, ch);
    ctx.fillStyle = '#000000';
    ctx.font = `${pxSize}px "Courier New", monospace`;
    ctx.textBaseline = 'top';
    const chunk = allLines.slice(i, i + linesPerPage);
    chunk.forEach((l, idx) => ctx.fillText(l, margin, margin + idx * lineH));
    canvases.push(c);
  }
  await printCanvases(name, canvases, s);
}

// ─── High-Res Renderers (300 DPI) ─────────────────────────────────
function getTargetDimensions(s) {
  const dpi = s.quality === 'draft' ? 200 : 300;
  const pw = s.orient === 'landscape' ? s.paper.h : s.paper.w;
  const ph = s.orient === 'landscape' ? s.paper.w : s.paper.h;
  return {
    dpi,
    cw: Math.round((pw / 25.4) * dpi),
    ch: Math.round((ph / 25.4) * dpi)
  };
}

async function renderHighResImage(img, s) {
  const { cw, ch } = getTargetDimensions(s);
  const c = document.createElement('canvas');
  c.width = cw;
  c.height = ch;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cw, ch);
  drawImageOnCanvas(ctx, cw, ch, img);
  applyCanvasFilters(ctx, cw, ch);
  return c;
}

async function renderHighResIdCard(s) {
  const { cw, ch } = getTargetDimensions(s);
  const c = document.createElement('canvas');
  c.width = cw;
  c.height = ch;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, cw, ch);
  drawIdCardOnCanvas(ctx, cw, ch);
  applyCanvasFilters(ctx, cw, ch);
  return c;
}

async function renderPdfPagesToCanvases(pdfDoc, pageNums, s) {
  const { cw, ch } = getTargetDimensions(s);
  const nup = s.nup;
  const outCanvases = [];

  if (nup === 1) {
    for (let i = 0; i < pageNums.length; i++) {
      setProgress(10 + (i / pageNums.length) * 35, `Rendering PDF page ${pageNums[i]}…`);
      const c = document.createElement('canvas');
      c.width = cw;
      c.height = ch;
      await drawPdfPageOnCanvas(pdfDoc, pageNums[i], c);
      applyCanvasFilters(c.getContext('2d'), cw, ch);
      outCanvases.push(c);
    }
    return outCanvases;
  }

  // N-up (2-up or 4-up)
  const cols = nup === 2 ? (s.orient === 'landscape' ? 2 : 1) : 2;
  const rows = nup === 2 ? (s.orient === 'landscape' ? 1 : 2) : 2;
  const pad = Math.round(Math.min(cw, ch) * 0.03);
  const cellW = Math.floor((cw - pad * (cols + 1)) / cols);
  const cellH = Math.floor((ch - pad * (rows + 1)) / rows);

  for (let i = 0; i < pageNums.length; i += nup) {
    setProgress(10 + (i / pageNums.length) * 35, `Compositing N-up sheet…`);
    const sheet = document.createElement('canvas');
    sheet.width = cw;
    sheet.height = ch;
    const sctx = sheet.getContext('2d');
    sctx.fillStyle = '#ffffff';
    sctx.fillRect(0, 0, cw, ch);

    for (let j = 0; j < nup && i + j < pageNums.length; j++) {
      const pNum = pageNums[i + j];
      const page = await pdfDoc.getPage(pNum);
      const vp1 = page.getViewport({ scale: 1, rotation: state.rotation });
      const fitScale = Math.min(cellW / vp1.width, cellH / vp1.height);
      const vp = page.getViewport({ scale: fitScale, rotation: state.rotation });

      const tmp = document.createElement('canvas');
      tmp.width = Math.round(vp.width);
      tmp.height = Math.round(vp.height);
      await page.render({ canvasContext: tmp.getContext('2d'), viewport: vp }).promise;

      const col = j % cols;
      const row = Math.floor(j / cols);
      const x = pad + col * (cellW + pad) + Math.round((cellW - tmp.width) / 2);
      const y = pad + row * (cellH + pad) + Math.round((cellH - tmp.height) / 2);
      sctx.drawImage(tmp, x, y);
    }
    applyCanvasFilters(sctx, cw, ch);
    outCanvases.push(sheet);
  }
  return outCanvases;
}

// ─── Canvas Output Dispatcher (PDF Wrapper vs PCL5 Raster) ────────
async function printCanvases(jobName, canvases, s) {
  if (s.engine === 'pcl5') {
    await printCanvasesAsPcl5Raster(jobName, canvases, s);
  } else {
    // Auto / PDF Wrapper: pack canvases as clean PDF 1.4 JPEG pages
    await printCanvasesAsPdf(jobName, canvases, s);
  }
}

async function printCanvasesAsPdf(jobName, canvases, s) {
  setProgress(45, 'Building PDF print stream…');
  const ptW = Math.round((s.orient === 'landscape' ? s.paper.h : s.paper.w) * 72 / 25.4);
  const ptH = Math.round((s.orient === 'landscape' ? s.paper.w : s.paper.h) * 72 / 25.4);

  const pageEntries = [];
  for (let i = 0; i < canvases.length; i++) {
    const jpegBytes = await canvasToJpegBytes(canvases[i], 0.9);
    pageEntries.push({
      w: canvases[i].width,
      h: canvases[i].height,
      ptW,
      ptH,
      jpeg: jpegBytes
    });
  }

  const pdfBytes = buildMinimalPdfFromJpegs(pageEntries);
  const hdr = new TextEncoder().encode(buildPjlHeader('PDF', s, jobName));
  const ftr = new TextEncoder().encode(buildPjlFooter());
  await sendBuffersOverUsb([hdr, pdfBytes, ftr]);
}

async function printCanvasesAsPcl5Raster(jobName, canvases, s) {
  setProgress(45, 'Dithering for PCL5 laser raster…');
  const { dpi } = getTargetDimensions(s);
  const enc = new TextEncoder();

  const chunks = [
    enc.encode(buildPjlHeader('PCL', s, jobName)),
    enc.encode(`\x1BE\x1B&l${s.orient === 'landscape' ? 1 : 0}O\x1B&l${s.paper.pcl}A\x1B*t${dpi}R`)
  ];

  for (let p = 0; p < canvases.length; p++) {
    setProgress(45 + (p / canvases.length) * 15, `Encoding page ${p + 1}/${canvases.length}…`);
    const c = canvases[p];
    const w = c.width;
    const h = c.height;
    const imgData = c.getContext('2d').getImageData(0, 0, w, h).data;

    // Floyd-Steinberg 1-bit dithering into PCL5 1-bit raster rows
    const gray = new Float32Array(w * h);
    for (let i = 0, j = 0; i < imgData.length; i += 4, j++) {
      gray[j] = 0.299 * imgData[i] + 0.587 * imgData[i + 1] + 0.114 * imgData[i + 2];
    }

    const rowBytesLen = Math.ceil(w / 8);
    chunks.push(enc.encode(`\x1B*p0x0Y\x1B*r1A`));

    for (let y = 0; y < h; y++) {
      const row = new Uint8Array(rowBytesLen);
      let hasInk = false;
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const oldVal = gray[idx];
        const newVal = oldVal < 128 ? 0 : 255;
        const err = oldVal - newVal;

        if (newVal === 0) {
          row[x >> 3] |= (0x80 >> (x & 7));
          hasInk = true;
        }
        if (x + 1 < w) gray[idx + 1] += err * (7 / 16);
        if (y + 1 < h) {
          if (x > 0) gray[idx + w - 1] += err * (3 / 16);
          gray[idx + w] += err * (5 / 16);
          if (x + 1 < w) gray[idx + w + 1] += err * (1 / 16);
        }
      }

      if (hasInk) {
        chunks.push(enc.encode(`\x1B*b${rowBytesLen}W`));
        chunks.push(row);
      } else {
        chunks.push(enc.encode(`\x1B*b0W`));
      }
    }

    chunks.push(enc.encode(`\x1B*rC\x0C`)); // End raster + form feed
  }

  chunks.push(enc.encode(`\x1BE` + buildPjlFooter()));
  await sendBuffersOverUsb(chunks);
}

// Pure-JS Minimal PDF 1.4 Builder (embeds JPEG pages cleanly)
function buildMinimalPdfFromJpegs(pages) {
  const enc = new TextEncoder();
  const parts = [];
  const offsets = [0];
  let len = 0;

  const pushStr = (str) => {
    const b = enc.encode(str);
    parts.push(b);
    len += b.length;
  };
  const pushBytes = (b) => {
    parts.push(b);
    len += b.length;
  };

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  // Object 1: Catalog, Object 2: Pages
  // Each page uses 3 objects: Page (3 + i*3), Contents (4 + i*3), Image XObject (5 + i*3)
  const pageObjIds = pages.map((_, i) => 3 + i * 3);

  offsets[1] = len;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  offsets[2] = len;
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => id + ' 0 R').join(' ')}] /Count ${pages.length} >>\nendobj\n`);

  pages.forEach((p, i) => {
    const pageId = 3 + i * 3;
    const contId = 4 + i * 3;
    const imgId = 5 + i * 3;
    const contentStream = `q\n${p.ptW} 0 0 ${p.ptH} 0 0 cm\n/Im0 Do\nQ\n`;

    offsets[pageId] = len;
    pushStr(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.ptW} ${p.ptH}] ` +
      `/Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contId} 0 R >>\nendobj\n`
    );

    offsets[contId] = len;
    pushStr(`${contId} 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`);

    offsets[imgId] = len;
    pushStr(
      `${imgId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`
    );
    pushBytes(p.jpeg);
    pushStr('\nendstream\nendobj\n');
  });

  const xrefPos = len;
  const totalObjs = 3 + pages.length * 3;
  pushStr(`xref\n0 ${totalObjs}\n0000000000 65535 f \n`);
  for (let id = 1; id < totalObjs; id++) {
    pushStr(String(offsets[id]).padStart(10, '0') + ' 00000 n \n');
  }
  pushStr(`trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);

  const out = new Uint8Array(len);
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

async function sendBuffersOverUsb(buffers) {
  if (!state.device || state.epOut === null) {
    throw new Error('Printer is not connected.');
  }

  // Merge small chunks into 64KB USB transfers
  const totalLen = buffers.reduce((acc, b) => acc + b.byteLength, 0);
  const CHUNK = 65536;
  let sent = 0;

  let pending = new Uint8Array(0);
  for (const buf of buffers) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    const merged = new Uint8Array(pending.length + u8.length);
    merged.set(pending, 0);
    merged.set(u8, pending.length);
    pending = merged;

    while (pending.length >= CHUNK) {
      const slice = pending.slice(0, CHUNK);
      pending = pending.slice(CHUNK);
      await state.device.transferOut(state.epOut, slice);
      sent += slice.length;
      setProgress(55 + (sent / totalLen) * 43, `Sending to printer (${fmtSize(sent)} / ${fmtSize(totalLen)})…`);
    }
  }

  if (pending.length > 0) {
    await state.device.transferOut(state.epOut, pending);
    sent += pending.length;
    setProgress(98, `Sending to printer (${fmtSize(sent)} / ${fmtSize(totalLen)})…`);
  }
}

// ═══════════════════════════════════════════════════════════════════
//  PRINTER DIAGNOSTICS & TOOLS
// ═══════════════════════════════════════════════════════════════════
async function printTestPage() {
  if (!state.device) {
    toast('🔌 Connect your printer first!', 'warn');
    return;
  }
  try {
    setProgress(15, 'Generating test page…');
    const s = getPrintSettings();
    s.copies = 1;
    const { cw, ch, dpi } = getTargetDimensions(s);
    const c = document.createElement('canvas');
    c.width = cw;
    c.height = ch;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cw, ch);

    const m = Math.round(dpi * 0.5);
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 4;
    ctx.strokeRect(m, m, cw - m * 2, ch - m * 2);

    ctx.fillStyle = '#000000';
    ctx.font = `bold ${Math.round(dpi * 0.28)}px sans-serif`;
    ctx.fillText('BROTHER DCP-B7500D TEST PAGE', m + 40, m + Math.round(dpi * 0.45));

    ctx.font = `${Math.round(dpi * 0.14)}px monospace`;
    const info = [
      `Date/Time : ${new Date().toLocaleString()}`,
      `Device    : ${state.device.productName || 'Brother DCP-B7500D'}`,
      `USB ID    : VID 0x${state.device.vendorId.toString(16).toUpperCase()} / PID 0x${state.device.productId.toString(16).toUpperCase()}`,
      `Paper     : ${s.paperKey} (${s.orient}) @ ${dpi} DPI`,
      `Engine    : ${s.engine.toUpperCase()} via WebUSB OTG`
    ];
    info.forEach((line, idx) => {
      ctx.fillText(line, m + 40, m + Math.round(dpi * 0.85) + idx * Math.round(dpi * 0.25));
    });

    // Grayscale bars
    const barY = m + Math.round(dpi * 2.4);
    const barW = Math.floor((cw - m * 2 - 80) / 10);
    for (let i = 0; i < 10; i++) {
      const shade = Math.round((i / 9) * 255);
      ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
      ctx.fillRect(m + 40 + i * barW, barY, barW - 4, Math.round(dpi * 0.5));
      ctx.strokeRect(m + 40 + i * barW, barY, barW - 4, Math.round(dpi * 0.5));
    }

    // Fine resolution lines
    const lineY = barY + Math.round(dpi * 0.8);
    for (let i = 1; i <= 6; i++) {
      ctx.lineWidth = i;
      ctx.beginPath();
      ctx.moveTo(m + 40, lineY + i * 30);
      ctx.lineTo(cw - m - 40, lineY + i * 30);
      ctx.stroke();
    }

    await printCanvases('Test Page', [c], s);
    addHistory('🧪 Diagnostic Test Page', 1, s);
    setProgress(100, 'Test page sent!');
    toast('✅ Test page sent!', 'ok');
    setTimeout(hideProgress, 2000);
  } catch (err) {
    hideProgress();
    toast('❌ ' + err.message, 'err');
  }
}

async function queryPrinterPjl(cmdText) {
  if (!state.device) {
    toast('🔌 Connect your printer first!', 'warn');
    return;
  }
  const outEl = $('diag-output');
  outEl.textContent = `Sending: ${cmdText}\nWaiting for response…`;

  try {
    const payload = `\x1B%-12345X@PJL\r\n${cmdText}\r\n\x1B%-12345X`;
    await state.device.transferOut(state.epOut, new TextEncoder().encode(payload));

    if (state.epIn === null) {
      outEl.textContent = `Sent: ${cmdText}\n(Printer has no Bulk IN endpoint to read replies.)`;
      return;
    }

    // Read response with short timeout
    const readPromise = state.device.transferIn(state.epIn, 4096);
    const timeoutPromise = new Promise((_, rej) => setTimeout(() => rej(new Error('No reply within 2.5s')), 2500));
    const res = await Promise.race([readPromise, timeoutPromise]);
    const reply = new TextDecoder().decode(res.data).trim();
    outEl.textContent = reply || '(Empty reply from printer)';
  } catch (err) {
    outEl.textContent = `Query finished: ${err.message}`;
  }
}

async function resetPrinter() {
  if (!state.device) {
    toast('🔌 Connect your printer first!', 'warn');
    return;
  }
  try {
    const cmd = `\x1B%-12345X@PJL RESET\r\n\x1B%-12345X`;
    await state.device.transferOut(state.epOut, new TextEncoder().encode(cmd));
    toast('🔄 Reset command sent to printer', 'ok');
  } catch (err) {
    toast('❌ ' + err.message, 'err');
  }
}

// ═══════════════════════════════════════════════════════════════════
//  HISTORY & STATUS
// ═══════════════════════════════════════════════════════════════════
function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
  } catch {
    return [];
  }
}

function addHistory(name, pages, s) {
  state.history.unshift({
    name,
    pages,
    copies: s.copies,
    paper: s.paperKey,
    duplex: s.duplex,
    time: new Date().toLocaleString()
  });
  if (state.history.length > 30) state.history.length = 30;
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history)); } catch {}
}

function clearHistory() {
  state.history = [];
  try { localStorage.removeItem(HISTORY_KEY); } catch {}
  renderStatusPage();
  toast('History cleared');
}

function renderStatusPage() {
  const wu = $('st-webusb');
  if (navigator.usb) { wu.textContent = 'Supported ✓'; wu.className = 'badge ok'; }
  else               { wu.textContent = 'Not Supported ✗'; wu.className = 'badge err'; }

  const sw = $('st-offline');
  if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
    sw.textContent = 'Cached Offline ✓'; sw.className = 'badge ok';
  } else {
    sw.textContent = 'Online Mode'; sw.className = 'badge warn';
  }

  const sp = $('st-printer');
  if (state.device) {
    sp.textContent = 'Connected ✓'; sp.className = 'badge ok';
    $('st-vid').textContent = '0x' + state.device.vendorId.toString(16).toUpperCase().padStart(4, '0');
    $('st-pid').textContent = '0x' + state.device.productId.toString(16).toUpperCase().padStart(4, '0');
    $('st-iface').textContent = `IF ${state.ifaceNum} · OUT ${state.epOut}${state.epIn !== null ? ' · IN ' + state.epIn : ''}`;
  } else {
    sp.textContent = 'Not Connected'; sp.className = 'badge err';
    $('st-vid').textContent = '—';
    $('st-pid').textContent = '—';
    $('st-iface').textContent = '—';
  }

  const hl = $('history');
  if (state.history.length === 0) {
    hl.innerHTML = '<div style="text-align:center;color:var(--muted);font-size:.85rem;padding:8px 0">No prints yet</div>';
  } else {
    hl.innerHTML = state.history.map((h) => `
      <div class="hist-row">
        <div class="hist-icon">${fileIcon(h.name)}</div>
        <div class="hist-info">
          <div class="hist-name">${escapeHtml(h.name)}</div>
          <div class="hist-meta">${h.copies}× · ${h.paper} · ${h.duplex !== 'off' ? '2-sided' : '1-sided'} · ${h.time}</div>
        </div>
      </div>
    `).join('');
  }
}

// ═══════════════════════════════════════════════════════════════════
//  MISC UTILITIES
// ═══════════════════════════════════════════════════════════════════
function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Invalid image file')); };
    img.src = url;
  });
}

function canvasToJpegBytes(canvas, quality = 0.9) {
  return new Promise((resolve) => {
    canvas.toBlob(async (blob) => {
      resolve(new Uint8Array(await blob.arrayBuffer()));
    }, 'image/jpeg', quality);
  });
}

function wrapTextLines(ctx, text, maxW) {
  const out = [];
  for (const rawLine of text.split(/\r?\n/)) {
    if (rawLine === '') { out.push(''); continue; }
    let cur = '';
    for (const ch of rawLine) {
      if (ctx.measureText(cur + ch).width > maxW && cur.length > 0) {
        out.push(cur);
        cur = ch;
      } else {
        cur += ch;
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

function paginatePlainText(text, linesPerPage) {
  const raw = text.split(/\r?\n/);
  const pages = [];
  for (let i = 0; i < raw.length; i += linesPerPage) {
    pages.push(raw.slice(i, i + linesPerPage).join('\r\n'));
  }
  return pages.length ? pages : [''];
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function updatePrintButton() {
  const btn = $('print-btn');
  if (!state.device) {
    btn.disabled = true;
    btn.innerHTML = '<span>🔌</span><span>Connect Printer First</span>';
    return;
  }

  let ready = false;
  let label = 'Print';

  if (state.inputMode === 'note') {
    ready = $('note-text').value.trim().length > 0;
    label = ready ? 'Print Quick Note' : 'Type a note to print';
  } else if (state.inputMode === 'idcard') {
    ready = !!(state.idFrontImg || state.idBackImg);
    label = ready ? 'Print ID Card Layout' : 'Add front/back ID photos';
  } else {
    ready = state.queue.length > 0;
    if (ready) {
      label = state.queue.length === 1
        ? `Print "${state.queue[0].name.slice(0, 20)}${state.queue[0].name.length > 20 ? '…' : ''}"`
        : `Print All (${state.queue.length} files)`;
    } else {
      label = 'Select a file first';
    }
  }

  btn.disabled = !ready;
  btn.innerHTML = `<span>🖨️</span><span>${escapeHtml(label)}</span>`;
}

// ═══════════════════════════════════════════════════════════════════
//  EVENT BINDINGS & INIT
// ═══════════════════════════════════════════════════════════════════
window.addEventListener('DOMContentLoaded', () => {
  $('file-input').addEventListener('change', (e) => handleFilesSelected(e.target.files));
  $('camera-input').addEventListener('change', (e) => handleCameraCapture(e.target.files[0]));
  $('id-front-input').addEventListener('change', (e) => handleIdCardImage('front', e.target.files[0]));
  $('id-back-input').addEventListener('change', (e) => handleIdCardImage('back', e.target.files[0]));

  $('note-text').addEventListener('input', () => {
    renderPreview();
    updatePrintButton();
  });

  $('page-range-mode').addEventListener('change', () => {
    $('page-range-custom').style.display = $('page-range-mode').value === 'custom' ? 'block' : 'none';
  });

  ['paper', 'orient', 'margin-mode', 'fit-mode', 'img-filter', 'img-bright', 'img-contrast', 'note-fontsize'].forEach((id) => {
    $(id).addEventListener('change', renderPreview);
    $(id).addEventListener('input', renderPreview);
  });

  tryAutoReconnect();
  updateEditorVisibility();
  updatePrintButton();
  renderStatusPage();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').then(() => renderStatusPage()).catch(() => {});
  }
});
