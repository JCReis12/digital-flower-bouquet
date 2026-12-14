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

  // 5 corpos botânicos completos (seguindo exatamente a referência de cada elemento inteiro):
  // 1º (id 3): Corpo central (raiz -> caule central -> folha inferior esquerda -> haste superior -> flor do topo)
  // 2º (id 1): Flor inferior direita (haste própria + folha longa inferior direita + flor)
  // 3º (id 0): Flor média esquerda (haste própria + folha arqueada média esquerda + flor)
  // 4º (id 2): Broto médio direito (haste curta + folhinhas da base + botão)
  // 5º (id 4): Broto superior esquerdo (haste curta + folhinhas da base + botão)
  // Cada corpo tem:
  //   ax, ay: ponto de início do crescimento (base do caule)
  //   fx, fy: cálice da flor/botão (de onde as pétalas se abrem sem esticar desde a raiz)
  const organs = [
    { id: 0, ax: 0.40, ay: 0.66, fx: 0.35, fy: 0.47, start: 4.6, dur: 2.6 },
    { id: 1, ax: 0.44, ay: 0.88, fx: 0.64, fy: 0.68, start: 2.3, dur: 2.6 },
    { id: 2, ax: 0.65, ay: 0.48, fx: 0.71, fy: 0.43, start: 6.8, dur: 1.7 },
    { id: 3, ax: 0.37, ay: 0.96, fx: 0.60, fy: 0.25, start: 0.0, dur: 3.4 },
    { id: 4, ax: 0.41, ay: 0.28, fx: 0.38, fy: 0.21, start: 8.2, dur: 1.8 },
  ];

  // Sementes posicionadas em cada pétala, folha e caule real de cada um dos 5 corpos
  const seeds = [
    // 3 (1º): Corpo central — raiz, caule central, folha inferior esquerda e flor do topo
    { id: 3, nx: 0.37, ny: 0.92 }, // raiz / base do caule central
    { id: 3, nx: 0.39, ny: 0.80 }, // caule central inferior
    { id: 3, nx: 0.24, ny: 0.76 }, // folha inferior esquerda (pertence ao caule central)
    { id: 3, nx: 0.16, ny: 0.80 }, // ponta da folha inferior esquerda
    { id: 3, nx: 0.42, ny: 0.67 }, // caule central médio
    { id: 3, nx: 0.44, ny: 0.58 }, // saída do caule sob a flor média
    { id: 3, nx: 0.56, ny: 0.33 }, // haste entrando na flor superior
    { id: 3, nx: 0.68, ny: 0.18 }, // centro da flor superior
    { id: 3, nx: 0.58, ny: 0.10 }, // pétala superior esquerda
    { id: 3, nx: 0.49, ny: 0.14 }, // ponta da pétala superior esquerda
    { id: 3, nx: 0.47, ny: 0.21 }, // ponta da pétala média esquerda
    { id: 3, nx: 0.56, ny: 0.24 }, // base esquerda
    { id: 3, nx: 0.84, ny: 0.22 }, // pétala direita
    { id: 3, nx: 0.75, ny: 0.30 }, // pétala inferior direita

    // 1 (2º): Flor inferior direita + haste própria + folha longa inferior direita
    { id: 1, nx: 0.68, ny: 0.89 }, // folha longa inferior direita
    { id: 1, nx: 0.56, ny: 0.83 }, // haste inferior direita
    { id: 1, nx: 0.74, ny: 0.66 }, // centro do lírio inferior direito
    { id: 1, nx: 0.68, ny: 0.53 }, // pétala superior
    { id: 1, nx: 0.88, ny: 0.58 }, // pétala superior direita
    { id: 1, nx: 0.90, ny: 0.73 }, // pétala direita
    { id: 1, nx: 0.65, ny: 0.80 }, // pétala inferior
    { id: 1, nx: 0.47, ny: 0.68 }, // pétala esquerda

    // 0 (3º): Flor média esquerda + haste própria + folha arqueada média esquerda
    { id: 0, nx: 0.21, ny: 0.64 }, // folha arqueada média esquerda (sob o lírio médio)
    { id: 0, nx: 0.13, ny: 0.68 }, // ponta da folha arqueada média esquerda
    { id: 0, nx: 0.30, ny: 0.42 }, // centro do lírio médio esquerdo
    { id: 0, nx: 0.14, ny: 0.45 }, // pétala esquerda
    { id: 0, nx: 0.08, ny: 0.52 }, // ponta da pétala inferior esquerda
    { id: 0, nx: 0.30, ny: 0.29 }, // pétala superior
    { id: 0, nx: 0.47, ny: 0.34 }, // pétala superior direita
    { id: 0, nx: 0.52, ny: 0.44 }, // pétala média direita
    { id: 0, nx: 0.33, ny: 0.54 }, // pétala inferior

    // 2 (4º): Broto médio direito + haste curta + folhinhas da base
    { id: 2, nx: 0.80, ny: 0.37 },
    { id: 2, nx: 0.72, ny: 0.44 },

    // 4 (5º): Broto superior esquerdo + haste curta + folhinhas da base
    { id: 4, nx: 0.36, ny: 0.08 },
    { id: 4, nx: 0.37, ny: 0.17 },
    { id: 4, nx: 0.40, ny: 0.25 },
  ];

  // Máscara anatômica para manter cada um dos 5 corpos no seu território real
  function allowedForOrgan(orgId, nx, ny) {
    if (orgId === 4) {
      return nx <= 0.435 && ny <= 0.30;
    }
    if (orgId === 2) {
      return nx >= 0.62 && ny >= 0.31 && ny <= 0.50;
    }
    if (orgId === 3) {
      // Folha inferior esquerda + raiz/caule central na base, ou haste/flor superior no topo
      // (o trecho do caule entre 0.35 e 0.57 atrás da flor média é preenchido por underCells)
      if (ny >= 0.73) return nx <= 0.48;
      if (ny >= 0.57) return nx >= 0.34 && nx <= 0.48;
      if (ny > 0.35) return false;
      return nx >= 0.435;
    }
    if (orgId === 0) {
      // Não invade a folha inferior esquerda (que pertence ao corpo central id 3)
      if (ny >= 0.74) return false;
      return true;
    }
    return true;
  }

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
      if (!allowedForOrgan(lbl, nx / (W - 1), ny / (H - 1))) continue;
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

  // Gera preenchimento contínuo do caule central oculto atrás da flor média esquerda (ny: 0.58 -> 0.33),
  // mantendo o padrão de caracteres e cor de caule até que a flor da frente nasça e o sobreponha.
  const underCells = [];
  const yStart = Math.floor(0.32 * (H - 1));
  const yEnd = Math.ceil(0.58 * (H - 1));
  const stemPattern = '=+*#%#*+=';
  const halfWidth = Math.max(1, Math.round(W * 0.011));

  for (let y = yStart; y <= yEnd; y++) {
    const ny = y / (H - 1);
    const tStem = (0.58 - ny) / (0.58 - 0.32); // 0 na saída inferior -> 1 na entrada superior
    const centerNx = 0.44 + tStem * (0.555 - 0.44) + Math.sin(tStem * Math.PI) * 0.012;
    const cx = Math.round(centerNx * (W - 1));
    // Distância de crescimento coerente com o eixo central (entre ~0.35 e ~0.60 do percurso raiz->topo)
    const dByte = Math.round((0.34 + tStem * 0.24) * 255);

    for (let dx = -halfWidth; dx <= halfWidth; dx++) {
      const x = cx + dx;
      if (x < 0 || x >= W) continue;
      const idx = y * W + x;
      // Só precisa preencher onde ainda não é o próprio caule visível (id 3)
      if (isInk[idx] && label[idx] === 3) continue;

      const edgeDist = Math.abs(dx) / Math.max(1, halfWidth);
      const ch = edgeDist > 0.72
        ? (y % 2 === 0 ? ':' : '=')
        : stemPattern[(x + y) % stemPattern.length];
      underCells.push(x, y, 3, dByte, ch.charCodeAt(0));
    }
  }

  return { organs, cells, underCells };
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
    underCells: seg.underCells,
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
    const INTRO_END = 10.1;

    // Reconstrói lista rápida de células visíveis (100% fiéis ao ascii-art.txt)
    const raw = DATA.cells;
    const cellCount = raw.length / 5;
    const cxArr = new Uint16Array(cellCount);
    const cyArr = new Uint16Array(cellCount);
    const cOrgArr = new Uint8Array(cellCount);
    const cDistArr = new Float32Array(cellCount);
    const cCharArr = new Array(cellCount);
    const cColorArr = new Array(cellCount);
    const fgCellAt = new Int32Array(W * H).fill(-1);
    const fgAlphaArr = new Float32Array(cellCount);

    // Células de preenchimento contínuo do caule central oculto atrás de pétalas da frente
    const uRaw = DATA.underCells || [];
    const underCount = uRaw.length / 5;
    const uxArr = new Uint16Array(underCount);
    const uyArr = new Uint16Array(underCount);
    const uDistArr = new Float32Array(underCount);
    const uCharArr = new Array(underCount);

    for (let i = 0, p = 0; i < underCount; i++, p += 5) {
      uxArr[i] = uRaw[p];
      uyArr[i] = uRaw[p + 1];
      uDistArr[i] = uRaw[p + 3] / 255;
      uCharArr[i] = String.fromCharCode(uRaw[p + 4]);
    }

    // Paleta fallback baseada em img/flor_sem_fundo.png (usada antes da imagem carregar ou se ausente)
    function fallbackColorFor(orgId, dist) {
      if (orgId === 3 && dist < 0.64) {
        // Caule central (1º a crescer)
        return dist < 0.30 ? 'rgb(96,138,68)' : 'rgb(126,166,88)';
      }
      if (orgId === 0 && dist < 0.45) {
        return dist < 0.25 ? 'rgb(106,148,74)' : 'rgb(138,176,96)';
      }
      if (orgId === 2 || orgId === 4) {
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
      fgCellAt[cyArr[i] * W + cxArr[i]] = i;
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
        const orgFxPx = new Float32Array(ORGANS.length);
        const orgFyPx = new Float32Array(ORGANS.length);

        for (let k = 0; k < ORGANS.length; k++) {
          const o = ORGANS[k];
          orgProg[k] = clamp((t - o.start) / o.dur, 0, 1);
          const ayRow = clamp(Math.round(o.ay * (H - 1)), 0, H - 1);
          orgAxPx[k] = originX + o.ax * totalW + rowDx[ayRow];
          orgAyPx[k] = originY + o.ay * totalH + rowDy[ayRow];
          const fyRow = clamp(Math.round(o.fy * (H - 1)), 0, H - 1);
          orgFxPx[k] = originX + o.fx * totalW + rowDx[fyRow];
          orgFyPx[k] = originY + o.fy * totalH + rowDy[fyRow];
        }

        // 1) Calcula o alpha atual das células da frente para controlar a sobreposição
        for (let i = 0; i < cellCount; i++) {
          const k = cOrgArr[i];
          const p = orgProg[k];
          if (p <= 0.001) {
            fgAlphaArr[i] = 0;
            continue;
          }
          const d = cDistArr[i];
          const localP = smoothstep(d * 0.68, d * 0.68 + 0.32, p);
          fgAlphaArr[i] = localP <= 0.005 ? 0 : localP;
        }

        // 2) Desenha o caule central oculto atrás da flor média esquerda enquanto ela ainda não nasceu
        const stemProg = orgProg[3];
        const midLilyFade = 1 - smoothstep(0.15, 0.75, orgProg[0]);
        if (stemProg > 0.001 && midLilyFade > 0.01) {
          ctx.fillStyle = colorMode ? 'rgb(112,154,78)' : monoColor;
          for (let i = 0; i < underCount; i++) {
            const d = uDistArr[i];
            const localP = smoothstep(d * 0.68, d * 0.68 + 0.32, stemProg);
            if (localP <= 0.005) continue;

            const x = uxArr[i];
            const y = uyArr[i];
            const fgIdx = fgCellAt[y * W + x];
            const fgCover = fgIdx >= 0 ? smoothstep(0, 0.38, fgAlphaArr[fgIdx]) : 0;
            const alpha = smoothstep(0, 0.38, localP) * (1 - fgCover) * midLilyFade * rowShimmer[y];
            if (alpha <= 0.01) continue;

            const targetX = originX + x * charW + rowDx[y];
            const targetY = originY + y * lineH + rowDy[y];
            // Caule cresce suavemente para cima (sem esticar desde a base distante)
            const rise = (1 - easeOutBack(localP)) * lineH * 4.0;
            const drawX = targetX;
            const drawY = targetY + rise;

            ctx.globalAlpha = clamp(alpha, 0, 1);
            ctx.fillText(uCharArr[i], drawX, drawY);
          }
        }

        // 3) Desenha os 5 corpos reais: caules sobem suavemente e pétalas se abrem a partir do próprio cálice
        if (!colorMode) ctx.fillStyle = monoColor;

        for (let i = 0; i < cellCount; i++) {
          const localP = fgAlphaArr[i];
          if (localP <= 0.005) continue;

          const k = cOrgArr[i];
          const x = cxArr[i];
          const y = cyArr[i];
          const targetX = originX + x * charW + rowDx[y];
          const targetY = originY + y * lineH + rowDy[y];

          const isPetalRegion = (k === 3 && y < H * 0.35) || (k !== 3 && cDistArr[i] > 0.25);
          let drawX, drawY;
          if (isPetalRegion) {
            // Pétalas/botão desabrocham radialmente a partir do próprio cálice
            const grow = 0.56 + 0.44 * easeOutBack(localP);
            drawX = orgFxPx[k] + (targetX - orgFxPx[k]) * grow;
            drawY = orgFyPx[k] + (targetY - orgFyPx[k]) * grow;
          } else {
            // Caule e folhas brotam suavemente de baixo para cima a partir da sua base
            const rise = (1 - easeOutBack(localP)) * lineH * 4.5;
            const spread = 0.78 + 0.22 * easeOutBack(localP);
            drawX = orgAxPx[k] + (targetX - orgAxPx[k]) * spread;
            drawY = targetY + rise;
          }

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
