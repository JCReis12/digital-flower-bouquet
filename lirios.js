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
  <div class="hint" id="hint">Lírios ao vento • Scroll ou +/- para zoom • Q ou Esc para sair</div>
  <div class="stopped" id="stopped">Animação encerrada. Pode fechar esta aba.</div>

  <script>
    const ART = ${artJson};
    const canvas = document.getElementById('scene');
    const ctx = canvas.getContext('2d');
    const stoppedEl = document.getElementById('stopped');

    // Estágios de florescimento (flor por flor, em ordem natural da base até o topo)
    // Cada ponto define o centro aproximado (nx, ny), raio de influência e tempo de início (s)
    const STAGES = [
      // 1. Caules e folhas inferiores (base do buquê)
      { cx: 0.44, cy: 0.88, rx: 0.22, ry: 0.16, start: 0.0, dur: 1.5 },
      { cx: 0.72, cy: 0.89, rx: 0.18, ry: 0.14, start: 0.3, dur: 1.3 },
      { cx: 0.22, cy: 0.73, rx: 0.22, ry: 0.16, start: 0.5, dur: 1.4 },
      { cx: 0.46, cy: 0.62, rx: 0.14, ry: 0.16, start: 0.7, dur: 1.3 },
      // 2. Lírio inferior direito (1ª flor)
      { cx: 0.74, cy: 0.66, rx: 0.27, ry: 0.17, start: 1.5, dur: 1.8 },
      // 3. Lírio médio esquerdo (2ª flor)
      { cx: 0.30, cy: 0.43, rx: 0.29, ry: 0.18, start: 3.1, dur: 1.8 },
      // 4. Botão médio direito
      { cx: 0.83, cy: 0.39, rx: 0.16, ry: 0.13, start: 4.6, dur: 1.3 },
      // 5. Lírio superior direito (3ª flor)
      { cx: 0.68, cy: 0.19, rx: 0.27, ry: 0.15, start: 5.5, dur: 1.8 },
      // 6. Botão superior esquerdo
      { cx: 0.36, cy: 0.13, rx: 0.14, ry: 0.16, start: 6.9, dur: 1.4 },
    ];

    const INTRO_END = 8.6; // após este tempo, todas as flores já apareceram 100%

    function stageTimingFor(nx, ny) {
      let bestDist = Infinity;
      let chosen = STAGES[0];
      for (let i = 0; i < STAGES.length; i++) {
        const s = STAGES[i];
        const dx = (nx - s.cx) / s.rx;
        const dy = (ny - s.cy) / s.ry;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < bestDist) {
          bestDist = d;
          chosen = s;
        }
      }
      // Cada flor desabrocha do seu centro em direção às pontas das pétalas
      const radialDelay = Math.min(bestDist, 1.35) * 0.42;
      return { start: chosen.start + radialDelay, dur: chosen.dur * 0.78 };
    }

    // Pré-indexa cada linha (modo rápido após entrada) e blocos de 8 caracteres (flor por flor na entrada)
    const CHUNK = 8;
    const rows = ART.lines.map((text, y) => {
      const ny = ART.height > 1 ? y / (ART.height - 1) : 0;
      const flex = Math.pow(1 - ny, 1.45);
      const chunks = [];
      for (let x = 0; x < text.length; x += CHUNK) {
        const seg = text.slice(x, x + CHUNK);
        if (seg.trim().length === 0) continue;
        const nx = ART.width > 1 ? (x + seg.length * 0.5) / (ART.width - 1) : 0;
        const timing = stageTimingFor(nx, ny);
        chunks.push({ x, seg, start: timing.start, dur: timing.dur });
      }
      return { y, ny, text, flex, chunks };
    });

    let fontSize = 8;
    let charW = 5;
    let lineH = 8;
    let totalW = 0;
    let originX = 0;
    let originY = 0;
    let userZoom = 1.0;
    let panX = 0;
    let panY = 0;
    let dragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let running = true;
    let rafId = null;

    function clamp(v, lo, hi) {
      return v < lo ? lo : v > hi ? hi : v;
    }

    function smoothstep(e0, e1, x) {
      const t = clamp((x - e0) / (e1 - e0), 0, 1);
      return t * t * (3 - 2 * t);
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

      // Mede proporção exata da fonte monoespaçada para preencher melhor a tela com caracteres nítidos
      const testSize = 20;
      ctx.font = fontSpec(testSize);
      const ratioW = ctx.measureText('M').width / testSize;
      const ratioH = 0.96;

      const padX = Math.max(10, vw * 0.015);
      const padY = Math.max(24, vh * 0.02);
      const availW = Math.max(100, vw - padX * 2);
      const availH = Math.max(100, vh - padY * 2);

      const sizeByW = availW / (ART.width * ratioW);
      const sizeByH = availH / (ART.height * ratioH);
      const baseSize = Math.max(1.8, Math.min(sizeByW, sizeByH));
      fontSize = baseSize * userZoom;

      ctx.font = fontSpec(fontSize);
      charW = ctx.measureText('M').width;
      lineH = fontSize * ratioH;

      totalW = ART.width * charW;
      const totalH = ART.height * lineH;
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

    const startTime = performance.now();

    function draw(now) {
      if (!running) return;

      const t = (now - startTime) / 1000;
      const breezeStrength = smoothstep(0.3, 2.5, t);
      const introActive = t < INTRO_END;

      const vw = window.innerWidth;
      const vh = window.innerHeight;

      ctx.fillStyle = '#f8f8f7';
      ctx.fillRect(0, 0, vw, vh);

      ctx.font = fontSpec(fontSize);
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#141414';

      // Amplitude da brisa proporcional à largura total da arte
      const breezeAmp = Math.max(2, totalW * 0.012);

      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];

        // Onda orgânica de brisa: base firme, pétalas superiores balançando suavemente
        const primary = Math.sin(t * 1.05 + r.ny * 3.1);
        const secondary = 0.42 * Math.sin(t * 0.62 - r.ny * 1.9 + 1.3);
        const gust = 0.72 + 0.28 * Math.sin(t * 0.34);
        const dx = (primary + secondary) * gust * r.flex * breezeAmp * breezeStrength;
        const dy = Math.sin(t * 0.85 + r.ny * 2.2) * lineH * 0.18 * r.flex * breezeStrength;
        const shimmer = 1 - 0.07 * (0.5 + 0.5 * Math.sin(t * 1.2 + r.ny * 3.0)) * breezeStrength;

        if (!introActive) {
          ctx.globalAlpha = clamp(shimmer, 0, 1);
          ctx.fillText(r.text, originX + dx, originY + r.y * lineH + dy);
        } else {
          const chunks = r.chunks;
          for (let j = 0; j < chunks.length; j++) {
            const c = chunks[j];
            const reveal = smoothstep(c.start, c.start + c.dur, t);
            if (reveal <= 0.005) continue;

            const introDriftX = (1 - reveal) * breezeAmp * 0.8;
            const introDriftY = (1 - reveal) * lineH * 1.4;
            ctx.globalAlpha = clamp(reveal * shimmer, 0, 1);
            ctx.fillText(
              c.seg,
              originX + c.x * charW + dx - introDriftX,
              originY + r.y * lineH + dy + introDriftY
            );
          }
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
