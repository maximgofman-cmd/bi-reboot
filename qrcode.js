// Compact pure-JS ISO/IEC 18004 QR Code SVG generator (Byte mode, ECC Level L, Versions 1-10)
(function () {
  // Capacities (data codewords) and EC codewords per block for Level L, Versions 1..10
  const V_INFO = [
    null,
    { total: 26, data: 19, ec: 7, blocks: 1, align: [] },
    { total: 44, data: 34, ec: 10, blocks: 1, align: [6, 18] },
    { total: 70, data: 55, ec: 15, blocks: 1, align: [6, 22] },
    { total: 100, data: 80, ec: 20, blocks: 1, align: [6, 26] },
    { total: 134, data: 108, ec: 26, blocks: 1, align: [6, 30] },
    { total: 172, data: 136, ec: 18, blocks: 2, align: [6, 34] }
  ];

  // GF(256) tables with primitive polynomial 0x11d
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

  function gfMul(a, b) {
    return (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], EXP[i]);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(dataBytes, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const rem = new Array(ecLen).fill(0);
    for (let i = 0; i < dataBytes.length; i++) {
      const factor = dataBytes[i] ^ rem[0];
      rem.shift();
      rem.push(0);
      for (let j = 0; j < ecLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
    return rem;
  }

  function encodeQRMatrix(text) {
    const utf8 = Array.from(new TextEncoder().encode(text));
    let ver = 1;
    while (ver <= 6 && utf8.length + 2 > V_INFO[ver].data) ver++;
    if (ver > 6) throw new Error("URL too long for compact QR");
    const info = V_INFO[ver];

    // Build bit stream: Mode 0100 (byte), 8-bit length, bytes, terminator
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };
    pushBits(0b0100, 4);
    pushBits(utf8.length, 8);
    utf8.forEach(b => pushBits(b, 8));
    const maxBits = info.data * 8;
    for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCw = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i + b];
      dataCw.push(byte);
    }
    const pads = [0xec, 0x11];
    let pIdx = 0;
    while (dataCw.length < info.data) {
      dataCw.push(pads[pIdx % 2]);
      pIdx++;
    }

    // Split blocks & compute RS EC
    const blockSize = info.data / info.blocks;
    const dataBlocks = [];
    const ecBlocks = [];
    for (let b = 0; b < info.blocks; b++) {
      const blk = dataCw.slice(b * blockSize, (b + 1) * blockSize);
      dataBlocks.push(blk);
      ecBlocks.push(rsEncode(blk, info.ec));
    }
    const finalCw = [];
    for (let i = 0; i < blockSize; i++) {
      for (let b = 0; b < info.blocks; b++) finalCw.push(dataBlocks[b][i]);
    }
    for (let i = 0; i < info.ec; i++) {
      for (let b = 0; b < info.blocks; b++) finalCw.push(ecBlocks[b][i]);
    }

    const size = ver * 4 + 17;
    const mat = Array.from({ length: size }, () => new Array(size).fill(null));
    const isFunc = Array.from({ length: size }, () => new Array(size).fill(false));

    const setFunc = (r, c, val) => {
      if (r >= 0 && r < size && c >= 0 && c < size) {
        mat[r][c] = val ? 1 : 0;
        isFunc[r][c] = true;
      }
    };

    const drawFinder = (tr, tc) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const inWhite = dr >= 1 && dr <= 5 && dc >= 1 && dc <= 5;
          const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setFunc(tr + dr, tc + dc, inOuter && (!inWhite || inCore));
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Alignment patterns
    if (info.align.length) {
      for (const ar of info.align) {
        for (const ac of info.align) {
          if ((ar === 6 && ac === 6) || (ar === 6 && ac === size - 7) || (ar === size - 7 && ac === 6)) continue;
          for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
              const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
              setFunc(ar + dr, ac + dc, dark);
            }
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      if (!isFunc[6][i]) setFunc(6, i, i % 2 === 0);
      if (!isFunc[i][6]) setFunc(i, 6, i % 2 === 0);
    }

    // Dark module & reserve format info areas
    setFunc(4 * ver + 9, 8, true);
    for (let i = 0; i < 9; i++) {
      if (!isFunc[8][i]) setFunc(8, i, false);
      if (!isFunc[i][8]) setFunc(i, 8, false);
    }
    for (let i = 0; i < 8; i++) {
      setFunc(8, size - 1 - i, false);
      setFunc(size - 1 - i, 8, false);
    }

    // Place data bits (zigzag)
    const allBits = [];
    finalCw.forEach(b => {
      for (let i = 7; i >= 0; i--) allBits.push((b >> i) & 1);
    });
    let bitIdx = 0;
    let upward = true;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let v = 0; v < size; v++) {
        const r = upward ? size - 1 - v : v;
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          if (!isFunc[r][c]) {
            const bit = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
            // Mask 0: (r + c) % 2 === 0
            mat[r][c] = ((r + c) % 2 === 0) ? (bit ^ 1) : bit;
          }
        }
      }
      upward = !upward;
    }

    // Format string for ECC Level L (01) + Mask 0 (000) -> precomputed BCH ^ 0x5412 = 0x77c4 (111011111000100)
    const fmt = 0x77c4;
    const fBits = (i) => (fmt >> i) & 1;
    for (let i = 0; i <= 5; i++) mat[8][i] = fBits(14 - i);
    mat[8][7] = fBits(8);
    mat[8][8] = fBits(7);
    mat[7][8] = fBits(6);
    for (let i = 9; i < 15; i++) mat[14 - i][8] = fBits(14 - i);

    for (let i = 0; i < 8; i++) mat[8][size - 1 - i] = fBits(i);
    for (let i = 8; i < 15; i++) mat[size - 15 + i][8] = fBits(i);

    return mat;
  }

  window.renderQRCodeSVG = function (text, pixelSize = 240) {
    try {
      const mat = encodeQRMatrix(text);
      const n = mat.length;
      const pad = 3;
      const total = n + pad * 2;
      let rects = "";
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          if (mat[r][c]) {
            rects += `<rect x="${c + pad}" y="${r + pad}" width="1.03" height="1.03" fill="#0D0D11"/>`;
          }
        }
      }
      return `<svg width="${pixelSize}" height="${pixelSize}" viewBox="0 0 ${total} ${total}" xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#FFFFFF"/>${rects}</svg>`;
    } catch (err) {
      return `<div style="padding:20px; font-size:13px; color:#FF3366;">Вставьте более короткую ссылку для генерации QR</div>`;
    }
  };
})();
