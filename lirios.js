#!/usr/bin/env node
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const { exec } = require('child_process');

const ART_FILE = path.join(__dirname, 'ascii-art.txt');

// ============================================================================
// Carrega ascii-art.txt preservando 100% dos caracteres originais
// (remove apenas margens completamente vazias ao redor)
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
// Gera a página HTML/Canvas que exibe todos os caracteres originais com nitidez
// ============================================================================
function buildHtml(art) {
  const artJson = JSON.stringify(art);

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
      background: #f8f8f7;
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
      bottom: 14px;
      left: 50%;
      transform: translateX(-50%);
      font-size: 12px;
      letter-spacing: 0.03em;
      color: rgba(40, 40, 40, 0.42);
      transition: opacity 0.6s ease;
      pointer-events: none;
      white-space: nowrap;
    }
    .stopped {
      position: fixed;
      inset: 0;
      background: rgba(248, 248, 247, 0.92);
      display: none;
      align-items: center;
      justify-content: center;
      font-size: 15px;
      color: #444;
    }
  </style>
</head>
<body>
  <canvas id="scene"></canvas>
  <div class="hint" id="hint">Lírios ao vento • Pressione Q ou Esc (ou feche a aba) para sair</div>
  <div class="stopped" id="stopped">Animação encerrada. Pode fechar esta aba.</div>

  <script>
    const ART = ${artJson};
    const canvas = document.getElementById('scene');
    const ctx = canvas.getContext('2d');
    const stoppedEl = document.getElementById('stopped');

    // Pré-indexa apenas os caracteres visíveis (100% fiéis ao ascii-art.txt)
    const cells = [];
    for (let y = 0; y < ART.height; y++) {
      const line = ART.lines[y];
      const ny = ART.height > 1 ? y / (ART.height - 1) : 0;
      for (let x = 0; x < ART.width; x++) {
        const ch = line[x];
        if (ch && ch !== ' ') {
          const nx = ART.width > 1 ? x / (ART.width - 1) : 0;
          const distCenter = Math.abs(nx - 0.5) * 2;
          // Atraso suave para desabrochar da base para o topo e do centro para as pétalas
          const delay = (1 - ny) * 0.55 + distCenter * 0.20;
          cells.push({ x, y, nx, ny, ch, delay });
        }
      }
    }

    let fontSize = 8;
    let charW = 5;
    let lineH = 8;
    let originX = 0;
    let originY = 0;
    let running = true;
    let rafId = null;

    function clamp(v, lo, hi) {
      return v < lo ? lo : v > hi ? hi : v;
    }

    function smoothstep(e0, e1, x) {
      const t = clamp((x - e0) / (e1 - e0), 0, 1);
      return t * t * (3 - 2 * t);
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

      // Mede proporção exata da fonte monoespaçada para preservar a silhueta original
      const testSize = 20;
      ctx.font = testSize + 'px "Consolas", "Cascadia Mono", "Courier New", monospace';
      const ratioW = ctx.measureText('M').width / testSize;
      const ratioH = 1.05;

      const padX = Math.max(36, vw * 0.08);
      const padY = Math.max(44, vh * 0.07);
      const availW = Math.max(100, vw - padX * 2);
      const availH = Math.max(100, vh - padY * 2);

      const sizeByW = availW / (ART.width * ratioW);
      const sizeByH = availH / (ART.height * ratioH);
      fontSize = Math.max(4, Math.min(sizeByW, sizeByH));

      ctx.font = fontSize + 'px "Consolas", "Cascadia Mono", "Courier New", monospace';
      charW = ctx.measureText('M').width;
      lineH = fontSize * ratioH;

      const totalW = ART.width * charW;
      const totalH = ART.height * lineH;
      originX = (vw - totalW) / 2;
      originY = (vh - totalH) / 2;
    }

    window.addEventListener('resize', resize);
    resize();

    const INTRO_DURATION = 3.6; // segundos de transição suave de entrada
    const startTime = performance.now();

    function draw(now) {
      if (!running) return;

      const t = (now - startTime) / 1000;
      const introGlobal = clamp(t / INTRO_DURATION, 0, 1);
      const breezeStrength = smoothstep(0.10, 1.0, introGlobal);

      const vw = window.innerWidth;
      const vh = window.innerHeight;

      ctx.fillStyle = '#f8f8f7';
      ctx.fillRect(0, 0, vw, vh);

      ctx.font = fontSize + 'px "Consolas", "Cascadia Mono", "Courier New", monospace';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#202020';

      // Pré-calcula o balanço orgânico da brisa por linha (base firme, pétalas suaves)
      const rowDx = new Float32Array(ART.height);
      const breezeAmp = charW * 1.45;

      for (let y = 0; y < ART.height; y++) {
        const ny = ART.height > 1 ? y / (ART.height - 1) : 0;
        const flex = Math.pow(1 - ny, 1.45);
        const primary = Math.sin(t * 1.05 + ny * 3.1);
        const secondary = 0.42 * Math.sin(t * 0.62 - ny * 1.9 + 1.3);
        const gust = 0.72 + 0.28 * Math.sin(t * 0.34);
        rowDx[y] = (primary + secondary) * gust * flex * breezeAmp * breezeStrength;
      }

      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        const reveal = smoothstep(c.delay, c.delay + 0.35, introGlobal * 1.10);
        if (reveal <= 0.005) continue;

        const flex = Math.pow(1 - c.ny, 1.45);

        // Micro-ondulação sub-pixel (sempre < 0.2 caractere, nunca sobrepõe vizinhos)
        const rippleX = Math.sin(t * 1.4 + c.nx * 3.8 + c.ny * 2.2) * charW * 0.16 * flex * breezeStrength;
        const rippleY = Math.sin(t * 0.9 + c.nx * 2.6 + c.ny * 1.6) * lineH * 0.14 * flex * breezeStrength;

        // Leve assentamento durante a transição de entrada
        const introDriftX = (1 - reveal) * charW * 1.2;
        const introDriftY = (1 - reveal) * lineH * 0.6;

        // Suave variação de luz/opacidade simulando a brisa nas pétalas
        const shimmer = 1 - 0.08 * (0.5 + 0.5 * Math.sin(t * 1.2 - c.nx * 3.5 + c.ny * 2.0)) * breezeStrength;

        ctx.globalAlpha = clamp(reveal * shimmer, 0, 1);
        ctx.fillText(
          c.ch,
          originX + c.x * charW + rowDx[c.y] + rippleX - introDriftX,
          originY + c.y * lineH + rippleY + introDriftY
        );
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
const html = buildHtml(art);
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
