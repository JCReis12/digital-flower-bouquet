#!/usr/bin/env node
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const { exec } = require('child_process');

const ART_FILE = path.join(__dirname, 'ascii-art.txt');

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

  // Serializa de forma compacta apenas os caracteres visíveis: [x, y, organId, distByte(0..255)]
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
// Gera a página HTML/Canvas com crescimento orgânico flor por flor + brisa
// ============================================================================
function buildHtml(art, seg) {
  const payload = JSON.stringify({
    lines: art.lines,
    width: art.width,
    height: art.height,
    organs: seg.organs,
    cells: seg.cells,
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
  <div class="hint" id="hint">Lírios ao vento • Scroll ou +/- zoom • R rever • T tema • Q ou Esc sair</div>
  <div class="stopped" id="stopped">Animação encerrada. Pode fechar esta aba.</div>

  <script>
    const DATA = ${payload};
    const canvas = document.getElementById('scene');
    const ctx = canvas.getContext('2d');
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

    for (let i = 0, p = 0; i < cellCount; i++, p += 5) {
      cxArr[i] = raw[p];
      cyArr[i] = raw[p + 1];
      cOrgArr[i] = raw[p + 2];
      cDistArr[i] = raw[p + 3] / 255;
      cCharArr[i] = String.fromCharCode(raw[p + 4]);
    }

    // Linhas completas para o loop ultra-leve após todas as flores crescerem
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
    let userZoom = 1.0;
    let panX = 0;
    let panY = 0;
    let dragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let darkTheme = true;
    let running = true;
    let rafId = null;
    const hintEl = document.getElementById('hint');

    function applyThemeStyles() {
      document.body.style.background = darkTheme ? '#161616' : '#f8f8f7';
      hintEl.style.color = darkTheme ? 'rgba(232, 232, 230, 0.42)' : 'rgba(40, 40, 40, 0.45)';
      stoppedEl.style.background = darkTheme ? 'rgba(22, 22, 22, 0.92)' : 'rgba(248, 248, 247, 0.92)';
      stoppedEl.style.color = darkTheme ? '#dedede' : '#444';
    }

    function clamp(v, lo, hi) {
      return v < lo ? lo : v > hi ? hi : v;
    }

    function smoothstep(e0, e1, x) {
      const t = clamp((x - e0) / (e1 - e0), 0, 1);
      return t * t * (3 - 2 * t);
    }

    // Curva orgânica de abertura/crescimento com leve expansão elástica nas pétalas
    function easeOutBack(x) {
      const c1 = 1.35;
      const c3 = c1 + 1;
      const u = x - 1;
      return 1 + c3 * u * u * u + c1 * u * u;
    }

    function fontSpec(size) {
      return '600 ' + size + 'px "Consolas", "Cascadia Mono", "Courier New", monospace';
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
      const baseSize = Math.max(2.0, Math.min(sizeByW, sizeByH));
      fontSize = baseSize * userZoom;

      ctx.font = fontSpec(fontSize);
      charW = ctx.measureText('M').width;
      lineH = fontSize * ratioH;

      totalW = W * charW;
      totalH = H * lineH;
      originX = (vw - totalW) / 2 + panX;
      originY = (vh - totalH) / 2 + panY;
    }

    window.addEventListener('resize', resize);
    window.addEventListener('wheel', (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      userZoom = clamp(userZoom * factor, 0.75, 4.0);
      if (userZoom <= 1.02) { panX = 0; panY = 0; }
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

      ctx.fillStyle = darkTheme ? '#161616' : '#f8f8f7';
      ctx.fillRect(0, 0, vw, vh);

      ctx.font = fontSpec(fontSize);
      ctx.textBaseline = 'top';
      ctx.fillStyle = darkTheme ? '#e4e4e2' : '#141414';

      const breezeAmp = Math.max(2, totalW * 0.012);

      // Pré-calcula a brisa suave por linha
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
        // Modo contínuo otimizado (60 FPS infinitos após todas as flores crescerem)
        for (let y = 0; y < H; y++) {
          ctx.globalAlpha = clamp(rowShimmer[y], 0, 1);
          ctx.fillText(rows[y].text, originX + rowDx[y], originY + y * lineH + rowDy[y]);
        }
      } else {
        // Crescimento real flor por flor: cada flor se expande a partir do próprio cálice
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

        for (let i = 0; i < cellCount; i++) {
          const k = cOrgArr[i];
          const p = orgProg[k];
          if (p <= 0.001) continue;

          const d = cDistArr[i];
          // A frente de crescimento avança do cálice (d=0) até as pontas das pétalas (d=1)
          const localP = smoothstep(d * 0.68, d * 0.68 + 0.32, p);
          if (localP <= 0.005) continue;

          const x = cxArr[i];
          const y = cyArr[i];
          const targetX = originX + x * charW + rowDx[y];
          const targetY = originY + y * lineH + rowDy[y];

          // Expansão física a partir da base/cálice (dá sensação real de crescimento/desabrochar)
          const grow = 0.42 + 0.58 * easeOutBack(localP);
          const drawX = orgAxPx[k] + (targetX - orgAxPx[k]) * grow;
          const drawY = orgAyPx[k] + (targetY - orgAyPx[k]) * grow;

          const alpha = smoothstep(0, 0.38, localP) * rowShimmer[y];
          ctx.globalAlpha = clamp(alpha, 0, 1);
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
      } else if (e.key === 't' || e.key === 'T') {
        darkTheme = !darkTheme;
        applyThemeStyles();
      } else if (e.key === '+' || e.key === '=') {
        userZoom = clamp(userZoom * 1.15, 0.75, 4.0);
        resize();
      } else if (e.key === '-') {
        userZoom = clamp(userZoom / 1.15, 0.75, 4.0);
        if (userZoom <= 1.02) { panX = 0; panY = 0; }
        resize();
      } else if (e.key === '0') {
        userZoom = 1.0; panX = 0; panY = 0;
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

const art = loadTrimmedArt(ART_FILE);
const seg = segmentBouquet(art);
const html = buildHtml(art, seg);
const noOpen = process.argv.includes('--no-open');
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
  console.log(`Lírios em ASCII rodando em ${url}`);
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
