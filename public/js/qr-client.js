/**
 * Pure Client-Side ISO/IEC 18004 QR Code Generator (HTML5 Canvas & SVG — Zero Server Load)
 * Supports Byte mode, Error Correction Level M, Versions 1-10 + Copy, Share (image), and Print.
 */
(function () {
  'use strict';

  const VERSION_SPECS = [
    { version: 1, ecPerBlock: 10, blocks: [{ count: 1, data: 16 }], align: [] },
    { version: 2, ecPerBlock: 16, blocks: [{ count: 1, data: 28 }], align: [6, 18] },
    { version: 3, ecPerBlock: 26, blocks: [{ count: 1, data: 44 }], align: [6, 22] },
    { version: 4, ecPerBlock: 18, blocks: [{ count: 2, data: 32 }], align: [6, 26] },
    { version: 5, ecPerBlock: 24, blocks: [{ count: 2, data: 43 }], align: [6, 30] },
    { version: 6, ecPerBlock: 16, blocks: [{ count: 4, data: 27 }], align: [6, 34] },
    { version: 7, ecPerBlock: 18, blocks: [{ count: 4, data: 31 }], align: [6, 22, 38] },
    { version: 8, ecPerBlock: 22, blocks: [{ count: 2, data: 38 }, { count: 2, data: 39 }], align: [6, 24, 42] },
    { version: 9, ecPerBlock: 22, blocks: [{ count: 3, data: 36 }, { count: 2, data: 37 }], align: [6, 26, 46] },
    { version: 10, ecPerBlock: 26, blocks: [{ count: 4, data: 43 }, { count: 1, data: 44 }], align: [6, 28, 50] },
  ];

  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
  })();

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGen(deg) {
    let poly = new Uint8Array([1]);
    for (let i = 0; i < deg; i++) {
      const next = new Uint8Array(poly.length + 1);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsEc(data, ecCount) {
    const gen = rsGen(ecCount);
    const rem = new Uint8Array(ecCount);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      rem.copyWithin(0, 1);
      rem[ecCount - 1] = 0;
      if (factor !== 0) {
        for (let j = 0; j < ecCount; j++) rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
    return rem;
  }

  function appendBits(bits, val, len) {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  }

  function selectSpec(byteLen) {
    for (const s of VERSION_SPECS) {
      const cap = s.blocks.reduce((sum, b) => sum + b.count * b.data, 0);
      const countBits = s.version <= 9 ? 8 : 16;
      if (4 + countBits + byteLen * 8 <= cap * 8) return s;
    }
    throw new Error('Enlace demasiado largo para código QR');
  }

  function formatBits(mask) {
    const data = mask; // ECC level M => 00
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return ((data << 10) | rem) ^ 0x5412;
  }

  function versionBits(v) {
    let rem = v;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    return (v << 12) | rem;
  }

  function maskCond(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  }

  function generateMatrix(text) {
    const bytes = new TextEncoder().encode(text);
    const spec = selectSpec(bytes.length);
    const cap = spec.blocks.reduce((sum, b) => sum + b.count * b.data, 0);
    const bits = [];
    appendBits(bits, 0b0100, 4);
    appendBits(bits, bytes.length, spec.version <= 9 ? 8 : 16);
    for (const b of bytes) appendBits(bits, b, 8);
    appendBits(bits, 0, Math.min(4, cap * 8 - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCw = new Uint8Array(cap);
    let idx = 0;
    for (let i = 0; i < bits.length; i += 8) {
      let v = 0;
      for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
      dataCw[idx++] = v;
    }
    const pad = [0xec, 0x11];
    let pIdx = 0;
    while (idx < cap) dataCw[idx++] = pad[pIdx++ % 2];

    const dBlocks = [];
    const eBlocks = [];
    let off = 0;
    for (const g of spec.blocks) {
      for (let i = 0; i < g.count; i++) {
        const sl = dataCw.slice(off, off + g.data);
        off += g.data;
        dBlocks.push(sl);
        eBlocks.push(rsEc(sl, spec.ecPerBlock));
      }
    }

    const finalCw = [];
    const maxLen = Math.max(...dBlocks.map((b) => b.length));
    for (let i = 0; i < maxLen; i++) for (const b of dBlocks) if (i < b.length) finalCw.push(b[i]);
    for (let i = 0; i < spec.ecPerBlock; i++) for (const e of eBlocks) finalCw.push(e[i]);

    const size = spec.version * 4 + 17;
    const mod = Array.from({ length: size }, () => Array(size).fill(false));
    const isFunc = Array.from({ length: size }, () => Array(size).fill(false));
    const setF = (r, c, d) => {
      if (r >= 0 && r < size && c >= 0 && c < size) {
        mod[r][c] = d;
        isFunc[r][c] = true;
      }
    };
    const finder = (cr, cc) => {
      for (let dr = -4; dr <= 4; dr++)
        for (let dc = -4; dc <= 4; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setF(cr + dr, cc + dc, dist !== 2 && dist !== 4);
        }
    };
    finder(3, 3);
    finder(3, size - 4);
    finder(size - 4, 3);

    for (let i = 0; i < size; i++) {
      if (!isFunc[6][i]) setF(6, i, i % 2 === 0);
      if (!isFunc[i][6]) setF(i, 6, i % 2 === 0);
    }

    for (let i = 0; i < spec.align.length; i++) {
      for (let j = 0; j < spec.align.length; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === spec.align.length - 1) || (i === spec.align.length - 1 && j === 0)) continue;
        const cr = spec.align[i];
        const cc = spec.align[j];
        for (let dr = -2; dr <= 2; dr++)
          for (let dc = -2; dc <= 2; dc++) setF(cr + dr, cc + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
      }
    }

    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        setF(8, i, false);
        setF(i, 8, false);
      }
    }
    for (let i = size - 8; i < size; i++) {
      setF(8, i, false);
      setF(i, 8, false);
    }
    setF(size - 8, 8, true);

    if (spec.version >= 7) {
      const vb = versionBits(spec.version);
      for (let i = 0; i < 18; i++) {
        const bit = ((vb >>> i) & 1) === 1;
        setF(size - 11 + (i % 3), Math.floor(i / 3), bit);
        setF(Math.floor(i / 3), size - 11 + (i % 3), bit);
      }
    }

    let bIdx = 0;
    const totalBits = finalCw.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          const r = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
          if (!isFunc[r][c]) {
            const dark = bIdx < totalBits && ((finalCw[bIdx >>> 3] >>> (7 - (bIdx & 7))) & 1) === 1;
            mod[r][c] = dark;
            bIdx++;
          }
        }
      }
    }

    // Apply mask 0 (clean balanced pattern) + format bits
    const mask = 0;
    const out = mod.map((row, r) => row.map((v, c) => (!isFunc[r][c] && maskCond(mask, r, c) ? !v : v)));
    const fmt = formatBits(mask);
    for (let i = 0; i <= 5; i++) out[8][i] = ((fmt >>> i) & 1) === 1;
    out[8][7] = ((fmt >>> 6) & 1) === 1;
    out[8][8] = ((fmt >>> 7) & 1) === 1;
    out[7][8] = ((fmt >>> 8) & 1) === 1;
    for (let i = 9; i < 15; i++) out[14 - i][8] = ((fmt >>> i) & 1) === 1;
    for (let i = 0; i < 8; i++) out[size - 1 - i][8] = ((fmt >>> i) & 1) === 1;
    for (let i = 8; i < 15; i++) out[8][size - 15 + i] = ((fmt >>> i) & 1) === 1;
    out[size - 8][8] = true;
    return out;
  }

  function renderToCanvas(canvas, text, sizePx) {
    const mat = generateMatrix(text);
    const n = mat.length;
    const quiet = 4;
    const total = n + quiet * 2;
    const px = sizePx || 600;
    canvas.width = px;
    canvas.height = px;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, px, px);
    ctx.fillStyle = '#000000';
    const cell = px / total;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (mat[r][c]) {
          ctx.fillRect(Math.floor((c + quiet) * cell), Math.floor((r + quiet) * cell), Math.ceil(cell), Math.ceil(cell));
        }
      }
    }
  }

  async function canvasToBlob(canvas) {
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  }

  async function copyQrImage(text) {
    const canvas = document.createElement('canvas');
    renderToCanvas(canvas, text, 900);
    const blob = await canvasToBlob(canvas);
    if (navigator.clipboard && window.ClipboardItem) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return 'copied';
    }
    // Fallback download if browser lacks ClipboardItem image support
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = 'codigo-qr.png';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return 'downloaded';
  }

  async function shareQrImage(text, title) {
    const canvas = document.createElement('canvas');
    renderToCanvas(canvas, text, 900);
    const blob = await canvasToBlob(canvas);
    const file = new File([blob], 'codigo-qr.png', { type: 'image/png' });
    if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ title: title || 'Código QR', text, files: [file] });
      return 'shared';
    }
    const a = document.createElement('a');
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = 'codigo-qr.png';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return 'downloaded';
  }

  function printQrImage(text, label) {
    const canvas = document.createElement('canvas');
    renderToCanvas(canvas, text, 900);
    const dataUrl = canvas.toDataURL('image/png');
    const win = window.open('', '_blank', 'width=640,height=740');
    if (!win) {
      window.print();
      return;
    }
    const doc = win.document;
    doc.title = `Imprimir QR — ${label || text}`;
    const body = doc.body;
    body.style.cssText = 'margin:0;padding:36px;text-align:center;font-family:system-ui,sans-serif;background:#fff;color:#000';
    const h = doc.createElement('h2');
    h.textContent = label || 'Código QR de acceso directo';
    const img = doc.createElement('img');
    img.src = dataUrl;
    img.style.cssText = 'width:340px;height:340px;margin:16px auto;display:block;border:2px solid #000;padding:8px';
    const p = doc.createElement('p');
    p.textContent = text;
    p.style.cssText = 'font-family:monospace;font-size:15px;word-break:break-all';
    body.appendChild(h);
    body.appendChild(img);
    body.appendChild(p);
    img.onload = () => {
      win.focus();
      win.print();
    };
  }

  window.DCQR = {
    renderToCanvas,
    copyQrImage,
    shareQrImage,
    printQrImage,
  };
})();
