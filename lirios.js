#!/usr/bin/env node
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const { exec } = require('child_process');

const DEFAULT_ART_FILE = path.join(__dirname, 'ascii-art (400c).txt');
const ART_266_FILE = path.join(__dirname, 'ascii-art (266c).txt');
const ART_400_FILE = path.join(__dirname, 'ascii-art (400c).txt');
const IMG_FILE = path.join(__dirname, 'img', 'flor_sem_fundo.png');

function resolveArtFile(argv) {
  const fileIdx = argv.indexOf('--file');
  if (fileIdx !== -1 && argv[fileIdx + 1]) {
    return path.resolve(argv[fileIdx + 1]);
  }
  if (argv.includes('--266') || argv.includes('--266c')) {
    return ART_266_FILE;
  }
  if (argv.includes('--400') || argv.includes('--400c')) {
    return ART_400_FILE;
  }
  return DEFAULT_ART_FILE;
}

// ============================================================================
// Carrega ascii-art.txt preservando 100% dos caracteres originais
// ============================================================================
function loadTrimmedArt(filePath) {
  if (!fs.existsSync(filePath)) {
    console.error(`Erro: arquivo não encontrado em ${filePath}`);
    process.exit(1);
  }

  const rawLines = fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n').split('\n');

  let minRow = rawLines.length;
  let maxRow = -1;
  let minCol = Infinity;
  let maxCol = -1;

  for (let r = 0; r < rawLines.length; r++) {
    const line = rawLines[r];
    for (let c = 0; c < line.length; c++) {
      if (line[c] !== ' ' && line[c] !== '\t') {
        if (r < minRow) minRow = r;
        if (r > maxRow) maxRow = r;
        if (c < minCol) minCol = c;
        if (c > maxCol) maxCol = c;
      }
    }
  }

  if (maxRow < minRow) {
    console.error('Erro: o arquivo ascii-art.txt está vazio.');
    process.exit(1);
  }

  const lines = [];
  for (let r = minRow; r <= maxRow; r++) {
    const slice = rawLines[r].slice(minCol, maxCol + 1);
    lines.push(slice.padEnd(maxCol - minCol + 1, ' '));
  }

  return {
    lines,
    width: maxCol - minCol + 1,
    height: maxRow - minRow + 1,
  };
}

// ============================================================================
// Segmentação botânica geodésica (identifica cada flor, botão e caule real
// seguindo os pixels conectados da arte — sem cortes em quadrantes)
// ============================================================================
function createMinHeap() {
  const idxs = [];
  const costs = [];
  return {
    get size() {
      return idxs.length;
    },
    push(idx, cost) {
      let i = idxs.length;
      idxs.push(idx);
      costs.push(cost);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (costs[p] <= cost) break;
        idxs[i] = idxs[p];
        costs[i] = costs[p];
        i = p;
      }
      idxs[i] = idx;
      costs[i] = cost;
    },
    pop() {
      const topIdx = idxs[0];
      const topCost = costs[0];
      const lastIdx = idxs.pop();
      const lastCost = costs.pop();
      const n = idxs.length;
      if (n > 0) {
        let i = 0;
        while (true) {
          const l = (i << 1) + 1;
          const r = l + 1;
          let s = i;
          if (l < n && costs[l] < lastCost) s = l;
          if (r < n && costs[r] < (s === i ? lastCost : costs[l])) s = r;
          if (s === i) break;
          idxs[i] = idxs[s];
          costs[i] = costs[s];
          i = s;
        }
        idxs[i] = lastIdx;
        costs[i] = lastCost;
      }
      return [topIdx, topCost];
    },
  };
}

function segmentBouquet(art) {
  const W = art.width;
  const H = art.height;
  const N = W * H;

  const isInk = new Uint8Array(N);
  for (let y = 0; y < H; y++) {
    const line = art.lines[y];
    const rowOff = y * W;
    for (let x = 0; x < W; x++) {
      isInk[rowOff + x] = line[x] !== ' ' ? 1 : 0;
    }
  }

  // Órgãos reais do buquê com âncora de crescimento (base/cálice) e sequência temporal
  const organs = [
    // 0: Caules e folhas da base (crescem de baixo para cima)
    { id: 0, ax: 0.38, ay: 0.95, start: 0.0, dur: 2.1 },
    // 1: Lírio inferior direito (desabrocha a partir do seu cálice)
    { id: 1, ax: 0.60, ay: 0.68, start: 1.8, dur: 2.1 },
    // 2: Lírio médio esquerdo
    { id: 2, ax: 0.39, ay: 0.51, start: 3.5, dur: 2.1 },
    // 3: Botão médio direito
    { id: 3, ax: 0.69, ay: 0.45, start: 5.2, dur: 1.4 },
    // 4: Lírio superior direito
    { id: 4, ax: 0.60, ay: 0.25, start: 6.1, dur: 2.1 },
    // 5: Botão superior esquerdo
    { id: 5, ax: 0.41, ay: 0.24, start: 7.8, dur: 1.5 },
  ];

  // Sementes dentro do núcleo real de cada órgão botânico
  const seeds = [
    // 0: caules e folhas inferiores
    { id: 0, nx: 0.37, ny: 0.92 },
    { id: 0, nx: 0.39, ny: 0.78 },
    { id: 0, nx: 0.21, ny: 0.65 },
    { id: 0, nx: 0.25, ny: 0.75 },
    { id: 0, nx: 0.68, ny: 0.89 },
    { id: 0, nx: 0.45, ny: 0.56 },
    // 1: lírio inferior direito
    { id: 1, nx: 0.74, ny: 0.65 },
    { id: 1, nx: 0.63, ny: 0.66 },
    { id: 1, nx: 0.86, ny: 0.67 },
    // 2: lírio médio esquerdo
    { id: 2, nx: 0.30, ny: 0.42 },
    { id: 2, nx: 0.16, ny: 0.43 },
    { id: 2, nx: 0.42, ny: 0.42 },
    // 3: botão médio direito
    { id: 3, nx: 0.80, ny: 0.38 },
    { id: 3, nx: 0.73, ny: 0.43 },
    // 4: lírio superior direito
    { id: 4, nx: 0.68, ny: 0.18 },
    { id: 4, nx: 0.58, ny: 0.20 },
    { id: 4, nx: 0.80, ny: 0.21 },
    // 5: botão superior esquerdo
    { id: 5, nx: 0.36, ny: 0.11 },
    { id: 5, nx: 0.39, ny: 0.19 },
  ];

  const dist = new Float64Array(N).fill(1e12);
  const label = new Int8Array(N).fill(-1);
  const heap = createMinHeap();

  for (const s of seeds) {
    const sx = Math.min(W - 1, Math.max(0, Math.round(s.nx * (W - 1))));
    const sy = Math.min(H - 1, Math.max(0, Math.round(s.ny * (H - 1))));
    const idx = sy * W + sx;
    dist[idx] = 0;
    label[idx] = s.id;
    heap.push(idx, 0);
  }

  const dirs = [
    [-1, 0, 1.0],
    [1, 0, 1.0],
    [0, -1, 1.0],
    [0, 1, 1.0],
    [-1, -1, 1.414],
    [1, -1, 1.414],
    [-1, 1, 1.414],
    [1, 1, 1.414],
  ];

  // Dijkstra multi-fonte: atravessar ar vazio custa 10x mais que seguir as pétalas conectadas
  while (heap.size > 0) {
    const [idx, d] = heap.pop();
    if (d > dist[idx]) continue;
    const x = idx % W;
    const y = (idx - x) / W;
    const lbl = label[idx];

    for (let k = 0; k < dirs.length; k++) {
      const nx = x + dirs[k][0];
      const ny = y + dirs[k][1];
      if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
      const nIdx = ny * W + nx;
      const weight = isInk[nIdx] ? 1.0 : 10.0;
      const nd = d + dirs[k][2] * weight;
      if (nd < dist[nIdx]) {
        dist[nIdx] = nd;
        label[nIdx] = lbl;
        heap.push(nIdx, nd);
      }
    }
  }

  // Calcula distância geodésica a partir do cálice/base de cada órgão para crescer ao longo das pétalas
  const growthDist = new Float64Array(N).fill(0);

  for (const org of organs) {
    const oDist = new Float64Array(N).fill(1e12);
    const oHeap = createMinHeap();
    const ax = Math.min(W - 1, Math.max(0, Math.round(org.ax * (W - 1))));
    const ay = Math.min(H - 1, Math.max(0, Math.round(org.ay * (H - 1))));
    const startIdx = ay * W + ax;
    oDist[startIdx] = 0;
    oHeap.push(startIdx, 0);

    let maxD = 1;

    while (oHeap.size > 0) {
      const [idx, d] = oHeap.pop();
      if (d > oDist[idx]) continue;
      if (isInk[idx] && label[idx] === org.id && d > maxD) {
        maxD = d;
      }
      const x = idx % W;
      const y = (idx - x) / W;

      for (let k = 0; k < dirs.length; k++) {
        const nx = x + dirs[k][0];
        const ny = y + dirs[k][1];
        if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
        const nIdx = ny * W + nx;
        const sameOrgan = label[nIdx] === org.id;
        const weight = sameOrgan ? (isInk[nIdx] ? 1.0 : 3.5) : 18.0;
        const nd = d + dirs[k][2] * weight;
        if (nd < oDist[nIdx]) {
          oDist[nIdx] = nd;
          oHeap.push(nIdx, nd);
        }
      }
    }

    for (let i = 0; i < N; i++) {
      if (isInk[i] && label[i] === org.id) {
        growthDist[i] = Math.min(1, oDist[i] / maxD);
      }
    }
  }

  // Serializa de forma compacta apenas os caracteres visíveis: [x, y, organId, distByte(0..255), charCode]
  const cells = [];
  for (let y = 0; y < H; y++) {
    const line = art.lines[y];
    const rowOff = y * W;
    for (let x = 0; x < W; x++) {
      const idx = rowOff + x;
      if (!isInk[idx]) continue;
      const orgId = label[idx] >= 0 ? label[idx] : 0;
      const dByte = Math.round(growthDist[idx] * 255);
      cells.push(x, y, orgId, dByte, line.charCodeAt(x));
    }
  }

  return { organs, cells };
}

// ============================================================================
// Gera a página HTML/Canvas com cores reais de img/flor_sem_fundo.png
// (ou monocromático quando iniciado com --no-color)
// ============================================================================
function buildHtml(art, seg, options) {
  const payload = JSON.stringify({
    lines: art.lines,
    width: art.width,
    height: art.height,
    organs: seg.organs,
    cells: seg.cells,
    initialColor: options.useColor,
    hasRefImage: options.hasRefImage,
  });

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Lírios em ASCII</title>
  <style>
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }
    html, body {
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #161616;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: "Consolas", "Cascadia Mono", "Courier New", monospace;
      user-select: none;
    }
    canvas {
      display: block;
    }
    .hint {
      position: fixed;
      bottom: 12px;
      left: 50%;
      transform: translateX(-50%);
      font-size: 12px;
      letter-spacing: 0.03em;
      color: rgba(232, 232, 230, 0.42);
      pointer-events: none;
      white-space: nowrap;
    }
    .stopped {
      position: fixed;
      inset: 0;
      background: rgba(22, 22, 22, 0.92);
      display: none;
      align-items: center;
      justify-content: center;
      font-size: 15px;
      color: #dedede;
    }
  </style>
</head>
<body>
  <canvas id="scene"></canvas>
  <div class="hint" id="hint">Lírios ao vento • Scroll ou +/- zoom • R rever • C cores • T tema • Q ou Esc sair</div>
  <div class="stopped" id="stopped">Animação encerrada. Pode fechar esta aba.</div>

  <script>
    const DATA = ${payload};
    const canvas = document.getElementById('scene');
    const ctx = canvas.getContext('2d');
    const hintEl = document.getElementById('hint');
    const stoppedEl = document.getElementById('stopped');

    const W = DATA.width;
    const H = DATA.height;
    const ORGANS = DATA.organs;
    const INTRO_END = 9.6;

    // Reconstrói lista rápida de células visíveis (100% fiéis ao ascii-art.txt)
    const raw = DATA.cells;
    const cellCount = raw.length / 5;
    const cxArr = new Uint16Array(cellCount);
    const cyArr = new Uint16Array(cellCount);
    const cOrgArr = new Uint8Array(cellCount);
    const cDistArr = new Float32Array(cellCount);
    const cCharArr = new Array(cellCount);
    const cColorArr = new Array(cellCount);

    // Paleta fallback baseada em img/flor_sem_fundo.png (usada antes da imagem carregar ou se ausente)
    function fallbackColorFor(orgId, dist) {
      if (orgId === 0) {
        // Caules e folhas verdes
        return dist < 0.5 ? 'rgb(106,148,74)' : 'rgb(138,176,96)';
      }
      if (orgId === 3 || orgId === 5) {
        // Botões rosa-esverdeados
        return dist < 0.4 ? 'rgb(164,176,112)' : 'rgb(236,162,174)';
      }
      // Lírios cor-de-rosa com bordas marfim e miolo carmesim
      if (dist < 0.35) return 'rgb(228,88,128)';
      if (dist < 0.72) return 'rgb(246,148,176)';
      return 'rgb(252,218,228)';
    }

    for (let i = 0, p = 0; i < cellCount; i++, p += 5) {
      cxArr[i] = raw[p];
      cyArr[i] = raw[p + 1];
      cOrgArr[i] = raw[p + 2];
      cDistArr[i] = raw[p + 3] / 255;
      cCharArr[i] = String.fromCharCode(raw[p + 4]);
      cColorArr[i] = fallbackColorFor(cOrgArr[i], cDistArr[i]);
    }

    // Linhas completas para o modo monocromático otimizado
    const rows = DATA.lines.map((text, y) => {
      const ny = H > 1 ? y / (H - 1) : 0;
      return { y, ny, text, flex: Math.pow(1 - ny, 1.45) };
    });

    let fontSize = 8;
    let charW = 5;
    let lineH = 8;
    let totalW = 0;
    let totalH = 0;
    let originX = 0;
    let originY = 0;
    const DEFAULT_ZOOM = 0.75;
    let userZoom = DEFAULT_ZOOM;
    let panX = 0;
    let panY = 0;
    let dragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let darkTheme = true;
    let colorMode = DATA.initialColor;
    let running = true;
    let rafId = null;

    // Buffer offscreen pré-renderizado com as cores reais para manter 60 FPS no loop infinito
    const colorBuffer = document.createElement('canvas');
    const colorCtx = colorBuffer.getContext('2d');
    let colorBufferReady = false;

    // Partículas delicadas no fundo que dançam sincronizadas com a brisa das folhas
    const MOTE_PALETTE = [
      '246,231,236', // marfim suave
      '236,158,184', // rosa pétala
      '234,210,154', // pólen dourado
      '158,194,136', // verde folha suave
    ];
    const motes = [];
    for (let i = 0; i < 58; i++) {
      const depth = 0.35 + Math.random() * 0.65;
      motes.push({
        x: Math.random(),
        y: Math.random(),
        vx: (0.008 + Math.random() * 0.014) * depth,
        vy: (-0.003 - Math.random() * 0.007) * depth,
        radius: (0.9 + Math.random() * 1.5) * depth,
        phaseX: Math.random() * Math.PI * 2,
        phaseY: Math.random() * Math.PI * 2,
        phaseTwinkle: Math.random() * Math.PI * 2,
        swayFreq: 0.7 + Math.random() * 0.9,
        depth,
        rgb: MOTE_PALETTE[i % MOTE_PALETTE.length],
      });
    }

    function drawWindMotes(t, vw, vh, breezeStrength) {
      const globalFade = smoothstep(0.3, 2.2, t);
      if (globalFade <= 0.01) return;

      // Usa a mesma cadência da brisa das folhas para os pontos dançarem em sintonia
      const windGust = 0.72 + 0.28 * Math.sin(t * 0.34);
      const windWave = Math.sin(t * 1.05) + 0.42 * Math.sin(t * 0.62 + 1.3);

      for (let i = 0; i < motes.length; i++) {
        const m = motes[i];
        const baseX = ((m.x + t * m.vx * (0.75 + 0.35 * windGust)) % 1 + 1) % 1;
        const baseY = ((m.y + t * m.vy) % 1 + 1) % 1;

        // Balanço orgânico ("sambando" com o vento)
        const danceX = (Math.sin(t * m.swayFreq + m.phaseX) * 18 + windWave * 14 * breezeStrength) * m.depth;
        const danceY = Math.sin(t * (m.swayFreq * 1.15) + m.phaseY) * 12 * m.depth;

        const px = baseX * vw + danceX;
        const py = baseY * vh + danceY;

        const twinkle = 0.30 + 0.70 * (0.5 + 0.5 * Math.sin(t * 1.5 + m.phaseTwinkle));
        const alpha = globalFade * twinkle * (0.18 + 0.30 * m.depth);

        const rgb = colorMode
          ? m.rgb
          : (darkTheme ? '228,228,226' : '50,50,50');

        // Halo suave nos pontos um pouco maiores
        if (m.radius > 1.35) {
          ctx.fillStyle = 'rgba(' + rgb + ',' + (alpha * 0.25).toFixed(3) + ')';
          ctx.beginPath();
          ctx.arc(px, py, m.radius * 2.6, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = 'rgba(' + rgb + ',' + alpha.toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(px, py, m.radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    function clamp(v, lo, hi) {
      return v < lo ? lo : v > hi ? hi : v;
    }

    function smoothstep(e0, e1, x) {
      const t = clamp((x - e0) / (e1 - e0), 0, 1);
      return t * t * (3 - 2 * t);
    }

    function easeOutBack(x) {
      const c1 = 1.35;
      const c3 = c1 + 1;
      const u = x - 1;
      return 1 + c3 * u * u * u + c1 * u * u;
    }

    function fontSpec(size) {
      return '600 ' + size + 'px "Consolas", "Cascadia Mono", "Courier New", monospace';
    }

    function applyThemeStyles() {
      document.body.style.background = darkTheme ? '#161616' : '#f8f8f7';
      hintEl.style.color = darkTheme ? 'rgba(232, 232, 230, 0.42)' : 'rgba(40, 40, 40, 0.45)';
      stoppedEl.style.background = darkTheme ? 'rgba(22, 22, 22, 0.92)' : 'rgba(248, 248, 247, 0.92)';
      stoppedEl.style.color = darkTheme ? '#dedede' : '#444';
    }

    function rebuildColorBuffer() {
      const dpr = window.devicePixelRatio || 1;
      const bw = Math.max(1, Math.ceil(totalW * dpr));
      const bh = Math.max(1, Math.ceil(totalH * dpr));
      colorBuffer.width = bw;
      colorBuffer.height = bh;
      colorCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      colorCtx.clearRect(0, 0, totalW, totalH);
      colorCtx.font = fontSpec(fontSize);
      colorCtx.textBaseline = 'top';

      for (let i = 0; i < cellCount; i++) {
        colorCtx.fillStyle = cColorArr[i];
        colorCtx.fillText(cCharArr[i], cxArr[i] * charW, cyArr[i] * lineH);
      }
      colorBufferReady = true;
    }

    // Amostra as cores reais pixel a pixel de img/flor_sem_fundo.png alinhadas ao bounding box da arte
    function sampleColorsFromImage(img) {
      const sw = img.naturalWidth || img.width;
      const sh = img.naturalHeight || img.height;
      const tmp = document.createElement('canvas');
      tmp.width = sw;
      tmp.height = sh;
      const tctx = tmp.getContext('2d');
      tctx.drawImage(img, 0, 0);
      const data = tctx.getImageData(0, 0, sw, sh).data;

      // Encontra o bounding box exato do buquê na imagem (ignorando fundo transparente ou preto puro)
      let minX = sw, maxX = -1, minY = sh, maxY = -1;
      for (let y = 0; y < sh; y++) {
        const rowOff = y * sw * 4;
        for (let x = 0; x < sw; x++) {
          const p = rowOff + x * 4;
          if (data[p + 3] > 24 && (data[p] + data[p + 1] + data[p + 2]) > 22) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX <= minX || maxY <= minY) return;

      const boxW = maxX - minX;
      const boxH = maxY - minY;

      function readValidPixel(px, py) {
        if (px < 0 || px >= sw || py < 0 || py >= sh) return null;
        const p = (py * sw + px) * 4;
        if (data[p + 3] > 24 && (data[p] + data[p + 1] + data[p + 2]) > 22) {
          return [data[p], data[p + 1], data[p + 2]];
        }
        return null;
      }

      for (let i = 0; i < cellCount; i++) {
        const nx = W > 1 ? cxArr[i] / (W - 1) : 0;
        const ny = H > 1 ? cyArr[i] / (H - 1) : 0;
        const ix = Math.round(minX + nx * boxW);
        const iy = Math.round(minY + ny * boxH);

        let rgb = readValidPixel(ix, iy);
        if (!rgb) {
          // Busca o pixel colorido mais próximo nas bordas finas das pétalas
          outer: for (let rad = 2; rad <= 12; rad += 2) {
            for (let dy = -rad; dy <= rad; dy += rad) {
              for (let dx = -rad; dx <= rad; dx += rad) {
                rgb = readValidPixel(ix + dx, iy + dy);
                if (rgb) break outer;
              }
            }
          }
        }

        if (rgb) {
          // Realça levemente tons muito escuros para manter legibilidade no fundo #161616
          let r = rgb[0], g = rgb[1], b = rgb[2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (lum < 68) {
            const boost = 68 / Math.max(lum, 18);
            r = Math.min(255, Math.round(r * boost));
            g = Math.min(255, Math.round(g * boost));
            b = Math.min(255, Math.round(b * boost));
          }
          cColorArr[i] = 'rgb(' + r + ',' + g + ',' + b + ')';
        }
      }

      rebuildColorBuffer();
    }

    function resize() {
      const dpr = window.devicePixelRatio || 1;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      canvas.width = Math.floor(vw * dpr);
      canvas.height = Math.floor(vh * dpr);
      canvas.style.width = vw + 'px';
      canvas.style.height = vh + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const testSize = 20;
      ctx.font = fontSpec(testSize);
      const ratioW = ctx.measureText('M').width / testSize;
      const ratioH = 0.96;

      const padX = Math.max(10, vw * 0.015);
      const padY = Math.max(24, vh * 0.02);
      const availW = Math.max(100, vw - padX * 2);
      const availH = Math.max(100, vh - padY * 2);

      const sizeByW = availW / (W * ratioW);
      const sizeByH = availH / (H * ratioH);
      const baseSize = Math.max(1.5, Math.min(sizeByW, sizeByH));
      fontSize = baseSize * userZoom;

      ctx.font = fontSpec(fontSize);
      charW = ctx.measureText('M').width;
      lineH = fontSize * ratioH;

      totalW = W * charW;
      totalH = H * lineH;
      originX = (vw - totalW) / 2 + panX;
      originY = (vh - totalH) / 2 + panY;

      rebuildColorBuffer();
    }

    window.addEventListener('resize', resize);
    window.addEventListener('wheel', (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      userZoom = clamp(userZoom * factor, 0.5, 4.0);
      if (userZoom <= DEFAULT_ZOOM + 0.02) { panX = 0; panY = 0; }
      resize();
    }, { passive: false });

    canvas.addEventListener('mousedown', (e) => {
      dragging = true;
      dragStartX = e.clientX - panX;
      dragStartY = e.clientY - panY;
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      panX = e.clientX - dragStartX;
      panY = e.clientY - dragStartY;
      resize();
    });
    window.addEventListener('mouseup', () => { dragging = false; });

    resize();

    if (DATA.hasRefImage) {
      const refImg = new Image();
      refImg.onload = () => sampleColorsFromImage(refImg);
      refImg.src = '/ref.png';
    }

    let startTime = performance.now();
    const rowDx = new Float32Array(H);
    const rowDy = new Float32Array(H);
    const rowShimmer = new Float32Array(H);

    function draw(now) {
      if (!running) return;

      const t = (now - startTime) / 1000;
      const breezeStrength = smoothstep(0.4, 2.8, t);
      const introActive = t < INTRO_END;

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const dpr = window.devicePixelRatio || 1;

      ctx.fillStyle = darkTheme ? '#161616' : '#f8f8f7';
      ctx.fillRect(0, 0, vw, vh);

      // Pontos suaves no fundo dançando com a mesma brisa das pétalas
      drawWindMotes(t, vw, vh, breezeStrength);

      ctx.font = fontSpec(fontSize);
      ctx.textBaseline = 'top';
      const monoColor = darkTheme ? '#e4e4e2' : '#141414';

      const breezeAmp = Math.max(2, totalW * 0.012);

      for (let y = 0; y < H; y++) {
        const r = rows[y];
        const primary = Math.sin(t * 1.05 + r.ny * 3.1);
        const secondary = 0.42 * Math.sin(t * 0.62 - r.ny * 1.9 + 1.3);
        const gust = 0.72 + 0.28 * Math.sin(t * 0.34);
        rowDx[y] = (primary + secondary) * gust * r.flex * breezeAmp * breezeStrength;
        rowDy[y] = Math.sin(t * 0.85 + r.ny * 2.2) * lineH * 0.18 * r.flex * breezeStrength;
        rowShimmer[y] = 1 - 0.07 * (0.5 + 0.5 * Math.sin(t * 1.2 + r.ny * 3.0)) * breezeStrength;
      }

      if (!introActive) {
        if (colorMode && colorBufferReady) {
          // Desenha cada linha colorida direto do buffer offscreen (60 FPS suaves)
          const srcW = colorBuffer.width;
          const srcRowH = lineH * dpr;
          for (let y = 0; y < H; y++) {
            const sy = y * srcRowH;
            const sh = Math.min(srcRowH, colorBuffer.height - sy);
            if (sh <= 0) continue;
            ctx.globalAlpha = clamp(rowShimmer[y], 0, 1);
            ctx.drawImage(
              colorBuffer,
              0, sy, srcW, sh,
              originX + rowDx[y], originY + y * lineH + rowDy[y], totalW, sh / dpr
            );
          }
        } else {
          ctx.fillStyle = monoColor;
          for (let y = 0; y < H; y++) {
            ctx.globalAlpha = clamp(rowShimmer[y], 0, 1);
            ctx.fillText(rows[y].text, originX + rowDx[y], originY + y * lineH + rowDy[y]);
          }
        }
      } else {
        // Crescimento orgânico flor por flor
        const orgProg = new Float32Array(ORGANS.length);
        const orgAxPx = new Float32Array(ORGANS.length);
        const orgAyPx = new Float32Array(ORGANS.length);

        for (let k = 0; k < ORGANS.length; k++) {
          const o = ORGANS[k];
          orgProg[k] = clamp((t - o.start) / o.dur, 0, 1);
          const ayRow = clamp(Math.round(o.ay * (H - 1)), 0, H - 1);
          orgAxPx[k] = originX + o.ax * totalW + rowDx[ayRow];
          orgAyPx[k] = originY + o.ay * totalH + rowDy[ayRow];
        }

        if (!colorMode) ctx.fillStyle = monoColor;

        for (let i = 0; i < cellCount; i++) {
          const k = cOrgArr[i];
          const p = orgProg[k];
          if (p <= 0.001) continue;

          const d = cDistArr[i];
          const localP = smoothstep(d * 0.68, d * 0.68 + 0.32, p);
          if (localP <= 0.005) continue;

          const x = cxArr[i];
          const y = cyArr[i];
          const targetX = originX + x * charW + rowDx[y];
          const targetY = originY + y * lineH + rowDy[y];

          const grow = 0.42 + 0.58 * easeOutBack(localP);
          const drawX = orgAxPx[k] + (targetX - orgAxPx[k]) * grow;
          const drawY = orgAyPx[k] + (targetY - orgAyPx[k]) * grow;

          const alpha = smoothstep(0, 0.38, localP) * rowShimmer[y];
          ctx.globalAlpha = clamp(alpha, 0, 1);
          if (colorMode) ctx.fillStyle = cColorArr[i];
          ctx.fillText(cCharArr[i], drawX, drawY);
        }
      }

      ctx.globalAlpha = 1;
      rafId = requestAnimationFrame(draw);
    }

    rafId = requestAnimationFrame(draw);

    function exitApp(immediate) {
      if (!running) return;
      running = false;
      if (rafId) cancelAnimationFrame(rafId);
      navigator.sendBeacon(immediate ? '/exit?now=1' : '/exit');
      if (immediate) {
        stoppedEl.style.display = 'flex';
        window.close();
      }
    }

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || e.key === 'q' || e.key === 'Q') {
        exitApp(true);
      } else if (e.key === 'r' || e.key === 'R') {
        startTime = performance.now();
      } else if (e.key === 'c' || e.key === 'C') {
        colorMode = !colorMode;
      } else if (e.key === 't' || e.key === 'T') {
        darkTheme = !darkTheme;
        applyThemeStyles();
      } else if (e.key === '+' || e.key === '=') {
        userZoom = clamp(userZoom * 1.15, 0.5, 4.0);
        resize();
      } else if (e.key === '-') {
        userZoom = clamp(userZoom / 1.15, 0.5, 4.0);
        if (userZoom <= DEFAULT_ZOOM + 0.02) { panX = 0; panY = 0; }
        resize();
      } else if (e.key === '0') {
        userZoom = DEFAULT_ZOOM; panX = 0; panY = 0;
        resize();
      }
    });

    window.addEventListener('pagehide', () => {
      if (running) navigator.sendBeacon('/exit');
    });
  </script>
</body>
</html>`;
}

// ============================================================================
// Abre no navegador padrão e mantém o script rodando até o usuário sair
// ============================================================================
function openBrowser(url) {
  let cmd;
  if (process.platform === 'win32') {
    cmd = `start "" "${url}"`;
  } else if (process.platform === 'darwin') {
    cmd = `open "${url}"`;
  } else {
    cmd = `xdg-open "${url}"`;
  }
  exec(cmd, (err) => {
    if (err) {
      console.log(`Abra manualmente no navegador: ${url}`);
    }
  });
}

const ART_FILE = resolveArtFile(process.argv);
const useColor = !process.argv.includes('--no-color');
const noOpen = process.argv.includes('--no-open');
const hasRefImage = fs.existsSync(IMG_FILE);
const refImageBuf = hasRefImage ? fs.readFileSync(IMG_FILE) : null;

const art = loadTrimmedArt(ART_FILE);
const seg = segmentBouquet(art);
const html = buildHtml(art, seg, { useColor, hasRefImage });
let shutdownTimer = null;

const server = http.createServer((req, res) => {
  if (req.url && req.url.startsWith('/exit')) {
    res.writeHead(204);
    res.end();
    const immediate = req.url.includes('now=1');
    if (shutdownTimer) clearTimeout(shutdownTimer);
    shutdownTimer = setTimeout(() => {
      server.close(() => process.exit(0));
    }, immediate ? 80 : 900);
    return;
  }

  if (req.url === '/ref.png' && refImageBuf) {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' });
    res.end(refImageBuf);
    return;
  }

  if (shutdownTimer) {
    clearTimeout(shutdownTimer);
    shutdownTimer = null;
  }

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});

server.listen(0, '127.0.0.1', () => {
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/`;
  const artName = path.basename(ART_FILE);
  console.log(`Lírios em ASCII [${artName} • ${useColor ? 'colorido' : 'sem cor'}] rodando em ${url}`);
  console.log('Pressione Q ou Esc na janela, feche a aba ou use Ctrl+C aqui para sair.');
  if (!noOpen) {
    openBrowser(url);
  }
});

process.on('SIGINT', () => {
  server.close(() => process.exit(0));
});

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
});
