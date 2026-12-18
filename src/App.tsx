import { useState, useEffect, useRef, useMemo } from 'react';
import { DMC_COLORS } from './data/dmcColors';
import type { DmcColor } from './data/dmcColors';
import {
  COSMO_COLORS,
  OLYMPUS_COLORS,
  formatThreadCode,
} from './data/brandConversion';
import type { ThreadBrand } from './data/brandConversion';
import { loadFullDmcPalette, quantizeAndMatchDmc } from './utils/colorMatch';
import type { BackgroundMode, StitchSummary } from './utils/colorMatch';

type ResizeMode = 'smooth' | 'crisp';
type ToolMode = 'section' | 'highlight' | 'edit';

interface SectionCoord {
  sx: number;
  sy: number;
}

const SECTION_SIZE = 10;

const SYMBOLS = [
  '●', '▲', '■', '◆', '★', '✕', '＋', '○', '△', '□',
  '◇', '☆', '◎', '▽', '▼', '♠', '♣', '♥', '♦', '♪',
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K',
  'L', 'M', 'N', 'P', 'R', 'S', 'T', 'W', 'X', 'Y',
  'Z', '1', '2', '3', '4', '5', '6', '7', '8', '9',
];

function toRgb(c: DmcColor): string {
  return `rgb(${c.r}, ${c.g}, ${c.b})`;
}

function findClosestThread(r: number, g: number, b: number, palette: DmcColor[]): DmcColor | null {
  if (palette.length === 0) return null;
  let best = palette[0];
  let bestDist = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const c = palette[i];
    const rMean = (r + c.r) * 0.5;
    const dr = r - c.r;
    const dg = g - c.g;
    const db = b - c.b;
    const d =
      (2 + rMean / 256) * dr * dr +
      4 * dg * dg +
      (2 + (255 - rMean) / 256) * db * db;
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}

function applySharpen(imageData: ImageData, strength: number): ImageData {
  if (strength <= 0) return imageData;
  const { width, height, data } = imageData;
  const out = new Uint8ClampedArray(data);
  const amount = strength * 0.45;

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = (y * width + x) * 4;
      if (data[idx + 3] < 128) continue;

      const up = ((y - 1) * width + x) * 4;
      const down = ((y + 1) * width + x) * 4;
      const left = (y * width + (x - 1)) * 4;
      const right = (y * width + (x + 1)) * 4;

      if (
        data[up + 3] < 128 ||
        data[down + 3] < 128 ||
        data[left + 3] < 128 ||
        data[right + 3] < 128
      ) {
        continue;
      }

      for (let ch = 0; ch < 3; ch++) {
        const center = data[idx + ch];
        const avgNeighbors =
          (data[up + ch] + data[down + ch] + data[left + ch] + data[right + ch]) * 0.25;
        const sharpened = center + (center - avgNeighbors) * amount;
        out[idx + ch] = Math.max(0, Math.min(255, Math.round(sharpened)));
      }
    }
  }

  return new ImageData(out, width, height);
}

function recomputeSummaries(cells: (DmcColor | null)[]): StitchSummary[] {
  const counts = new Map<string, { dmc: DmcColor; count: number }>();
  for (const cell of cells) {
    if (!cell) continue;
    const prev = counts.get(cell.code);
    if (prev) {
      prev.count += 1;
    } else {
      counts.set(cell.code, { dmc: cell, count: 1 });
    }
  }
  const sorted = Array.from(counts.values()).sort((a, b) => b.count - a.count);
  return sorted.map((item, idx) => ({
    dmc: item.dmc,
    symbol: SYMBOLS[idx % SYMBOLS.length],
    count: item.count,
  }));
}

function getContrastTextColor(r: number, g: number, b: number): string {
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.55 ? '#1e293b' : '#ffffff';
}

export default function App() {
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [gridWidth, setGridWidth] = useState<number>(50);
  const [gridHeight, setGridHeight] = useState<number>(50);
  const [maxColors, setMaxColors] = useState<number>(16);
  const [showSymbols, setShowSymbols] = useState<boolean>(true);
  const [fabricCount, setFabricCount] = useState<11 | 14 | 16 | 18>(14);
  const [strands, setStrands] = useState<2 | 3>(2);
  const [bgMode, setBgMode] = useState<BackgroundMode>('transparent');
  const [brand, setBrand] = useState<ThreadBrand>('DMC');
  const [resizeMode, setResizeMode] = useState<ResizeMode>('crisp');
  const [sharpenLevel, setSharpenLevel] = useState<number>(0);

  const [dmcPalette, setDmcPalette] = useState<DmcColor[]>(DMC_COLORS);
  const [paletteStatus, setPaletteStatus] = useState<string>('DMC標準63色');

  const [cells, setCells] = useState<(DmcColor | null)[]>([]);
  const [summaries, setSummaries] = useState<StitchSummary[]>([]);
  const [highlightedCode, setHighlightedCode] = useState<string | null>(null);

  const [toolMode, setToolMode] = useState<ToolMode>('section');
  const [pendingSection, setPendingSection] = useState<SectionCoord | null>(null);
  const [activeSection, setActiveSection] = useState<SectionCoord | null>(null);

  const [editColor, setEditColor] = useState<DmcColor | null>(DMC_COLORS[0]);
  const [eyedropperActive, setEyedropperActive] = useState<boolean>(false);
  const [pickedNote, setPickedNote] = useState<string>('');
  const [history, setHistory] = useState<(DmcColor | null)[][]>([]);
  const isDrawingRef = useRef<boolean>(false);
  const pushedStrokeHistoryRef = useRef<boolean>(false);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    loadFullDmcPalette().then((count) => {
      if (count > DMC_COLORS.length) {
        setDmcPalette([...DMC_COLORS]);
        setPaletteStatus(`DMC全${count}色`);
      }
    });
  }, []);

  const activePalette = useMemo(() => {
    if (brand === 'COSMO') return COSMO_COLORS;
    if (brand === 'OLYMPUS') return OLYMPUS_COLORS;
    return dmcPalette;
  }, [brand, dmcPalette]);

  const sortedEditPalette = useMemo(() => {
    return [...activePalette].sort((a, b) =>
      a.code.localeCompare(b.code, undefined, { numeric: true })
    );
  }, [activePalette]);

  useEffect(() => {
    setEditColor(sortedEditPalette[0] ?? null);
    setHighlightedCode(null);
    setPickedNote('');
  }, [sortedEditPalette]);

  useEffect(() => {
    if (!imageSrc) return;
    const img = new Image();
    img.onload = () => {
      const aspect = img.height / img.width;
      const w = gridWidth;
      const h = Math.max(1, Math.round(w * aspect));
      setGridHeight(h);

      const tempCanvas = document.createElement('canvas');
      tempCanvas.width = w;
      tempCanvas.height = h;
      const ctx = tempCanvas.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, w, h);
      ctx.imageSmoothingEnabled = resizeMode === 'smooth';
      if (resizeMode === 'smooth') {
        ctx.imageSmoothingQuality = 'high';
      }
      ctx.drawImage(img, 0, 0, w, h);
      const rawImageData = ctx.getImageData(0, 0, w, h);
      const processed = applySharpen(rawImageData, sharpenLevel);

      const result = quantizeAndMatchDmc(processed.data, maxColors, activePalette, bgMode);
      setCells(result.cells);
      setSummaries(result.summaries);
      setHistory([]);
      setHighlightedCode(null);
      setPendingSection(null);
      setActiveSection(null);
    };
    img.src = imageSrc;
  }, [imageSrc, gridWidth, maxColors, activePalette, bgMode, resizeMode, sharpenLevel]);

  useEffect(() => {
    if (toolMode !== 'edit' || !imageSrc) return;
    const canvas = origCanvasRef.current;
    if (!canvas) return;
    const img = new Image();
    img.onload = () => {
      const maxDim = 220;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const dw = Math.max(1, Math.round(img.width * scale));
      const dh = Math.max(1, Math.round(img.height * scale));
      canvas.width = dw;
      canvas.height = dh;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, dw, dh);
      ctx.drawImage(img, 0, 0, dw, dh);
    };
    img.src = imageSrc;
  }, [toolMode, imageSrc]);

  const symbolMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of summaries) {
      map.set(s.dmc.code, s.symbol);
    }
    return map;
  }, [summaries]);

  const viewBounds = useMemo(() => {
    if (!activeSection) {
      return { startX: 0, startY: 0, endX: gridWidth, endY: gridHeight, pad: 0 };
    }
    const startX = activeSection.sx * SECTION_SIZE;
    const startY = activeSection.sy * SECTION_SIZE;
    const endX = Math.min(gridWidth, startX + SECTION_SIZE);
    const endY = Math.min(gridHeight, startY + SECTION_SIZE);
    return { startX, startY, endX, endY, pad: 34 };
  }, [activeSection, gridWidth, gridHeight]);

  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas || cells.length === 0) return;

    const { startX, startY, endX, endY, pad } = viewBounds;
    const viewW = Math.max(1, endX - startX);
    const viewH = Math.max(1, endY - startY);

    const cellSize = activeSection
      ? Math.max(30, Math.min(48, Math.floor(480 / Math.max(viewW, viewH))))
      : Math.max(10, Math.min(20, Math.floor(720 / Math.max(viewW, viewH))));

    canvas.width = viewW * cellSize + pad;
    canvas.height = viewH * cellSize + pad;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    for (let vy = 0; vy < viewH; vy++) {
      for (let vx = 0; vx < viewW; vx++) {
        const x = startX + vx;
        const y = startY + vy;
        const idx = y * gridWidth + x;
        const cell = cells[idx];
        const px = pad + vx * cellSize;
        const py = pad + vy * cellSize;

        if (!cell) {
          const checker = (x + y) % 2 === 0 ? '#f3efe6' : '#e5dfd3';
          ctx.fillStyle = checker;
          ctx.fillRect(px, py, cellSize, cellSize);
          continue;
        }

        const isDimmed = highlightedCode !== null && cell.code !== highlightedCode;
        ctx.globalAlpha = isDimmed ? 0.2 : 1;
        ctx.fillStyle = toRgb(cell);
        ctx.fillRect(px, py, cellSize, cellSize);

        if (showSymbols) {
          const sym = symbolMap.get(cell.code) ?? '';
          ctx.fillStyle = getContrastTextColor(cell.r, cell.g, cell.b);
          ctx.font = `bold ${Math.max(8, Math.floor(cellSize * 0.56))}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(sym, px + cellSize / 2, py + cellSize / 2 + 0.5);
        }
        ctx.globalAlpha = 1;
      }
    }

    for (let vx = 0; vx <= viewW; vx++) {
      const gx = startX + vx;
      ctx.beginPath();
      ctx.moveTo(pad + vx * cellSize, pad);
      ctx.lineTo(pad + vx * cellSize, pad + viewH * cellSize);
      ctx.strokeStyle = gx % 10 === 0 ? 'rgba(44, 74, 110, 0.8)' : 'rgba(0, 0, 0, 0.18)';
      ctx.lineWidth = gx % 10 === 0 ? 2 : 0.8;
      ctx.stroke();
    }

    for (let vy = 0; vy <= viewH; vy++) {
      const gy = startY + vy;
      ctx.beginPath();
      ctx.moveTo(pad, pad + vy * cellSize);
      ctx.lineTo(pad + viewW * cellSize, pad + vy * cellSize);
      ctx.strokeStyle = gy % 10 === 0 ? 'rgba(44, 74, 110, 0.8)' : 'rgba(0, 0, 0, 0.18)';
      ctx.lineWidth = gy % 10 === 0 ? 2 : 0.8;
      ctx.stroke();
    }

    if (activeSection) {
      ctx.fillStyle = '#2c4a6e';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let vx = 0; vx < viewW; vx++) {
        ctx.fillText(String(startX + vx + 1), pad + vx * cellSize + cellSize / 2, pad / 2);
      }
      for (let vy = 0; vy < viewH; vy++) {
        ctx.fillText(String(startY + vy + 1), pad / 2, pad + vy * cellSize + cellSize / 2);
      }
    }

    if (!activeSection && pendingSection) {
      const rx = pendingSection.sx * SECTION_SIZE;
      const ry = pendingSection.sy * SECTION_SIZE;
      const rw = Math.min(SECTION_SIZE, gridWidth - rx);
      const rh = Math.min(SECTION_SIZE, gridHeight - ry);
      if (rw > 0 && rh > 0) {
        const px = pad + rx * cellSize;
        const py = pad + ry * cellSize;
        const pw = rw * cellSize;
        const ph = rh * cellSize;

        ctx.fillStyle = 'rgba(196, 91, 109, 0.14)';
        ctx.fillRect(px, py, pw, ph);

        ctx.strokeStyle = '#c45b6d';
        ctx.lineWidth = 3.5;
        ctx.strokeRect(px + 1.5, py + 1.5, pw - 3, ph - 3);
      }
    }
  }, [
    cells,
    gridWidth,
    gridHeight,
    showSymbols,
    highlightedCode,
    symbolMap,
    viewBounds,
    activeSection,
    pendingSection,
  ]);

  const handleFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImageSrc(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleOriginalImagePick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = origCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const px = Math.max(
      0,
      Math.min(canvas.width - 1, Math.floor(((e.clientX - rect.left) * canvas.width) / rect.width))
    );
    const py = Math.max(
      0,
      Math.min(canvas.height - 1, Math.floor(((e.clientY - rect.top) * canvas.height) / rect.height))
    );
    const data = ctx.getImageData(px, py, 1, 1).data;

    if (data[3] < 128) {
      setEditColor(null);
      setPickedNote('元画像から取得：透明（消しゴム）');
      setEyedropperActive(false);
      return;
    }

    const match = findClosestThread(data[0], data[1], data[2], activePalette);
    if (match) {
      setEditColor(match);
      setPickedNote(`元画像から取得：${formatThreadCode(match.code, brand)}`);
      setEyedropperActive(false);
    }
  };

  const getCellCoordsFromEvent = (
    e: React.PointerEvent<HTMLCanvasElement>
  ): { x: number; y: number; idx: number } | null => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const px = (e.clientX - rect.left) * scaleX;
    const py = (e.clientY - rect.top) * scaleY;
    const { startX, startY, endX, endY, pad } = viewBounds;
    const viewW = Math.max(1, endX - startX);
    const cellSize = (canvas.width - pad) / viewW;
    const vx = Math.floor((px - pad) / cellSize);
    const vy = Math.floor((py - pad) / cellSize);
    const x = startX + vx;
    const y = startY + vy;
    if (x < startX || x >= endX || y < startY || y >= endY) return null;
    return { x, y, idx: y * gridWidth + x };
  };

  const paintCellAt = (idx: number) => {
    setCells((prev) => {
      if (idx < 0 || idx >= prev.length) return prev;
      const current = prev[idx];
      if (
        (current === null && editColor === null) ||
        (current && editColor && current.code === editColor.code)
      ) {
        return prev;
      }
      if (!pushedStrokeHistoryRef.current) {
        pushedStrokeHistoryRef.current = true;
        setHistory((h) => [...h.slice(-29), prev]);
      }
      const next = [...prev];
      next[idx] = editColor;
      setSummaries(recomputeSummaries(next));
      return next;
    });
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pos = getCellCoordsFromEvent(e);
    if (!pos) return;

    if (toolMode === 'edit') {
      if (eyedropperActive) {
        const picked = cells[pos.idx];
        setEditColor(picked);
        setPickedNote(
          picked
            ? `図案から取得：${formatThreadCode(picked.code, brand)}`
            : '図案から取得：背景（消しゴム）'
        );
        setEyedropperActive(false);
        return;
      }
      isDrawingRef.current = true;
      pushedStrokeHistoryRef.current = false;
      e.currentTarget.setPointerCapture(e.pointerId);
      paintCellAt(pos.idx);
      return;
    }

    if (toolMode === 'section' && !activeSection) {
      const sx = Math.floor(pos.x / SECTION_SIZE);
      const sy = Math.floor(pos.y / SECTION_SIZE);
      if (pendingSection && pendingSection.sx === sx && pendingSection.sy === sy) {
        setActiveSection({ sx, sy });
        setPendingSection(null);
      } else {
        setPendingSection({ sx, sy });
      }
      return;
    }

    const clicked = cells[pos.idx];
    if (!clicked) {
      setHighlightedCode(null);
    } else {
      setHighlightedCode((prev) => (prev === clicked.code ? null : clicked.code));
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (toolMode !== 'edit' || eyedropperActive || !isDrawingRef.current) return;
    const pos = getCellCoordsFromEvent(e);
    if (pos) {
      paintCellAt(pos.idx);
    }
  };

  const handleCanvasPointerUp = () => {
    isDrawingRef.current = false;
    pushedStrokeHistoryRef.current = false;
  };

  const handleUndo = () => {
    setHistory((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setCells(last);
      setSummaries(recomputeSummaries(last));
      return prev.slice(0, -1);
    });
  };

  const calcSkeins = (stitchCount: number): number => {
    const cmPerStitch = (2.54 / fabricCount) * 3.5;
    const usableCmPerSkein = 800 * (6 / strands);
    return Math.max(1, Math.ceil((stitchCount * cmPerStitch) / usableCmPerSkein));
  };

  const stitchesPerCm = fabricCount / 2.54;
  const finishedW = (gridWidth / stitchesPerCm).toFixed(1);
  const finishedH = (gridHeight / stitchesPerCm).toFixed(1);
  const cutW = (gridWidth / stitchesPerCm + 10).toFixed(1);
  const cutH = (gridHeight / stitchesPerCm + 10).toFixed(1);
  const totalStitches = summaries.reduce((acc, s) => acc + s.count, 0);

  const handleDownloadPng = () => {
    if (cells.length === 0) return;

    const cellSize = 24;
    const margin = 44;
    const chartW = gridWidth * cellSize;
    const chartH = gridHeight * cellSize;
    const cols = 3;
    const rows = Math.ceil(summaries.length / cols);
    const legendH = Math.max(80, rows * 32 + 56);

    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = Math.max(chartW + margin * 2, 760);
    exportCanvas.height = chartH + margin * 2 + legendH;
    const ctx = exportCanvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);

    const chartX = margin;
    const chartY = margin;

    for (let y = 0; y < gridHeight; y++) {
      for (let x = 0; x < gridWidth; x++) {
        const cell = cells[y * gridWidth + x];
        if (!cell) continue;
        const px = chartX + x * cellSize;
        const py = chartY + y * cellSize;
        ctx.fillStyle = toRgb(cell);
        ctx.fillRect(px, py, cellSize, cellSize);

        const sym = symbolMap.get(cell.code) ?? '';
        ctx.fillStyle = getContrastTextColor(cell.r, cell.g, cell.b);
        ctx.font = 'bold 13px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(sym, px + cellSize / 2, py + cellSize / 2 + 0.5);
      }
    }

    for (let x = 0; x <= gridWidth; x++) {
      ctx.beginPath();
      ctx.moveTo(chartX + x * cellSize, chartY);
      ctx.lineTo(chartX + x * cellSize, chartY + chartH);
      ctx.strokeStyle = x % 10 === 0 ? 'rgba(0, 0, 0, 0.7)' : 'rgba(0, 0, 0, 0.2)';
      ctx.lineWidth = x % 10 === 0 ? 1.8 : 0.8;
      ctx.stroke();
    }

    for (let y = 0; y <= gridHeight; y++) {
      ctx.beginPath();
      ctx.moveTo(chartX, chartY + y * cellSize);
      ctx.lineTo(chartX + chartW, chartY + y * cellSize);
      ctx.strokeStyle = y % 10 === 0 ? 'rgba(0, 0, 0, 0.7)' : 'rgba(0, 0, 0, 0.2)';
      ctx.lineWidth = y % 10 === 0 ? 1.8 : 0.8;
      ctx.stroke();
    }

    ctx.fillStyle = '#333333';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (let x = 10; x <= gridWidth; x += 10) {
      ctx.fillText(String(x), chartX + x * cellSize, chartY - 6);
    }
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let y = 10; y <= gridHeight; y += 10) {
      ctx.fillText(String(y), chartX - 6, chartY + y * cellSize);
    }

    const legendY = chartY + chartH + 28;
    const colW = (exportCanvas.width - margin * 2) / cols;

    ctx.fillStyle = '#2c4a6e';
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(
      `糸リスト（${brand} / ${gridWidth}×${gridHeight}目 / ${fabricCount}ct・${strands}本取り）`,
      margin,
      legendY
    );

    summaries.forEach((item, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const lx = margin + col * colW;
      const ly = legendY + 28 + row * 30;

      ctx.fillStyle = toRgb(item.dmc);
      ctx.fillRect(lx, ly, 20, 20);
      ctx.strokeStyle = '#999999';
      ctx.lineWidth = 1;
      ctx.strokeRect(lx, ly, 20, 20);

      ctx.fillStyle = getContrastTextColor(item.dmc.r, item.dmc.g, item.dmc.b);
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(item.symbol, lx + 10, ly + 10);

      ctx.fillStyle = '#222222';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const label = `${formatThreadCode(item.dmc.code, brand)} (${item.count}目 / ${calcSkeins(item.count)}束)`;
      ctx.fillText(label, lx + 28, ly + 10);
    });

    const link = document.createElement('a');
    link.download = 'cross-stitch-pattern.png';
    link.href = exportCanvas.toDataURL('image/png');
    link.click();
  };

  const handleDownloadHtml = () => {
    if (cells.length === 0) return;

    const codeToIdx = new Map<string, number>();
    const paletteData = summaries.map((s, idx) => {
      codeToIdx.set(s.dmc.code, idx);
      return {
        code: s.dmc.code,
        label: formatThreadCode(s.dmc.code, brand),
        r: s.dmc.r,
        g: s.dmc.g,
        b: s.dmc.b,
        symbol: s.symbol,
        count: s.count,
        skeins: calcSkeins(s.count),
      };
    });

    const cellIndices = cells.map((c) => (c ? codeToIdx.get(c.code) ?? -1 : -1));
    const payload = JSON.stringify({
      w: gridWidth,
      h: gridHeight,
      brand,
      fabricCount,
      strands,
      finishedW,
      finishedH,
      cutW,
      cutH,
      totalStitches,
      palette: paletteData,
      cells: cellIndices,
    }).replace(/</g, '\\u003c');

    const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>クロスステッチ図案（${brand} ${gridWidth}×${gridHeight}目）</title>
<style>
  body { font-family: sans-serif; margin: 0; padding: 16px; background: #faf7f2; color: #2b2b2b; }
  .wrap { max-width: 960px; margin: 0 auto; }
  h1 { font-size: 20px; margin: 0 0 6px; color: #2c4a6e; }
  .meta { font-size: 13px; color: #6b655c; margin-bottom: 14px; }
  .card { background: #fff; border: 1px solid #e5ddd0; border-radius: 12px; padding: 14px; margin-bottom: 14px; }
  .bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 10px; }
  button { padding: 7px 12px; border-radius: 6px; border: 1px solid #2c4a6e; background: #fff; color: #2c4a6e; font-weight: 600; cursor: pointer; }
  button.primary { background: #2c4a6e; color: #fff; }
  .hint { font-size: 12px; color: #787167; margin: 8px 0 0; }
  .canvas-box { overflow-x: auto; text-align: center; }
  canvas { max-width: 100%; height: auto; border: 1px solid #c7beae; cursor: pointer; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 6px 4px; border-bottom: 1px solid #f0ebe1; text-align: left; }
  tr.sel { background: #fdf2f4; font-weight: 700; }
  .swatch { display: inline-block; width: 18px; height: 18px; border-radius: 4px; border: 1px solid #999; vertical-align: middle; }
</style>
</head>
<body>
<div class="wrap">
  <h1>クロスステッチ図案ビューアー</h1>
  <div class="meta" id="meta"></div>
  <div class="card">
    <div class="bar">
      <button id="backBtn" class="primary" style="display:none;">全体表示に戻る</button>
      <button id="clearHiBtn" style="display:none;">ハイライト解除</button>
      <span id="status" style="font-size:13px;font-weight:600;color:#c45b6d;"></span>
    </div>
    <div class="canvas-box"><canvas id="cv"></canvas></div>
    <p class="hint" id="hint">区画を1回タップすると赤い枠線が出ます。同じ区画をもう一度タップするとその区画だけ拡大表示します。</p>
  </div>
  <div class="card">
    <table id="tbl">
      <thead><tr><th>色</th><th>記号</th><th>糸番号</th><th style="text-align:right;">目数</th><th style="text-align:right;">必要束数</th></tr></thead>
      <tbody></tbody>
    </table>
  </div>
</div>
<script>
const D = ${payload};
const S = 10;
let pending = null;
let active = null;
let hi = null;
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
const backBtn = document.getElementById('backBtn');
const clearHiBtn = document.getElementById('clearHiBtn');
const statusEl = document.getElementById('status');
const hintEl = document.getElementById('hint');
document.getElementById('meta').textContent = D.brand + ' / ' + D.w + '×' + D.h + '目（合計' + D.totalStitches + '目）/ 仕上がり 約' + D.finishedW + '×' + D.finishedH + 'cm（余白込 約' + D.cutW + '×' + D.cutH + 'cm）';

function txtColor(r,g,b){ return (0.299*r+0.587*g+0.114*b)/255 > 0.55 ? '#1e293b' : '#ffffff'; }
function bounds(){
  if (!active) return {sx:0, sy:0, ex:D.w, ey:D.h, pad:0};
  const sx = active.sx * S, sy = active.sy * S;
  return {sx, sy, ex:Math.min(D.w, sx+S), ey:Math.min(D.h, sy+S), pad:34};
}
function render(){
  const b = bounds();
  const vw = Math.max(1, b.ex - b.sx), vh = Math.max(1, b.ey - b.sy);
  const cs = active ? Math.max(30, Math.min(48, Math.floor(480/Math.max(vw,vh)))) : Math.max(10, Math.min(20, Math.floor(720/Math.max(vw,vh))));
  cv.width = vw*cs + b.pad; cv.height = vh*cs + b.pad;
  ctx.fillStyle = '#fff'; ctx.fillRect(0,0,cv.width,cv.height);
  for(let vy=0; vy<vh; vy++){
    for(let vx=0; vx<vw; vx++){
      const x = b.sx+vx, y = b.sy+vy;
      const pIdx = D.cells[y*D.w+x];
      const px = b.pad+vx*cs, py = b.pad+vy*cs;
      if(pIdx < 0){ ctx.fillStyle = (x+y)%2===0 ? '#f3efe6' : '#e5dfd3'; ctx.fillRect(px,py,cs,cs); continue; }
      const p = D.palette[pIdx];
      ctx.globalAlpha = (hi !== null && hi !== pIdx) ? 0.2 : 1;
      ctx.fillStyle = 'rgb('+p.r+','+p.g+','+p.b+')';
      ctx.fillRect(px,py,cs,cs);
      ctx.fillStyle = txtColor(p.r,p.g,p.b);
      ctx.font = 'bold ' + Math.max(8, Math.floor(cs*0.56)) + 'px sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(p.symbol, px+cs/2, py+cs/2+0.5);
      ctx.globalAlpha = 1;
    }
  }
  for(let vx=0; vx<=vw; vx++){
    const gx = b.sx+vx;
    ctx.beginPath(); ctx.moveTo(b.pad+vx*cs, b.pad); ctx.lineTo(b.pad+vx*cs, b.pad+vh*cs);
    ctx.strokeStyle = gx%10===0 ? 'rgba(44,74,110,0.8)' : 'rgba(0,0,0,0.18)';
    ctx.lineWidth = gx%10===0 ? 2 : 0.8; ctx.stroke();
  }
  for(let vy=0; vy<=vh; vy++){
    const gy = b.sy+vy;
    ctx.beginPath(); ctx.moveTo(b.pad, b.pad+vy*cs); ctx.lineTo(b.pad+vw*cs, b.pad+vy*cs);
    ctx.strokeStyle = gy%10===0 ? 'rgba(44,74,110,0.8)' : 'rgba(0,0,0,0.18)';
    ctx.lineWidth = gy%10===0 ? 2 : 0.8; ctx.stroke();
  }
  if(active){
    ctx.fillStyle = '#2c4a6e'; ctx.font = 'bold 12px sans-serif'; ctx.textAlign='center'; ctx.textBaseline='middle';
    for(let vx=0; vx<vw; vx++) ctx.fillText(String(b.sx+vx+1), b.pad+vx*cs+cs/2, b.pad/2);
    for(let vy=0; vy<vh; vy++) ctx.fillText(String(b.sy+vy+1), b.pad/2, b.pad+vy*cs+cs/2);
    backBtn.style.display = 'inline-block';
    statusEl.textContent = '表示中: 横 ' + (b.sx+1) + '〜' + b.ex + '目 / 縦 ' + (b.sy+1) + '〜' + b.ey + '目';
    hintEl.textContent = 'マスまたは下の糸リストをタップすると、その色だけをハイライト表示します。';
  } else {
    backBtn.style.display = 'none';
    if(pending){
      const rx = pending.sx*S, ry = pending.sy*S;
      const rw = Math.min(S, D.w-rx), rh = Math.min(S, D.h-ry);
      ctx.fillStyle = 'rgba(196,91,109,0.14)'; ctx.fillRect(rx*cs, ry*cs, rw*cs, rh*cs);
      ctx.strokeStyle = '#c45b6d'; ctx.lineWidth = 3.5; ctx.strokeRect(rx*cs+1.5, ry*cs+1.5, rw*cs-3, rh*cs-3);
      statusEl.textContent = '選択中: 横 ' + (rx+1) + '〜' + (rx+rw) + '目 / 縦 ' + (ry+1) + '〜' + (ry+rh) + '目（もう一度タップで拡大）';
    } else {
      statusEl.textContent = '';
    }
    hintEl.textContent = '区画を1回タップすると赤い枠線が出ます。同じ区画をもう一度タップするとその区画だけ拡大表示します。';
  }
  clearHiBtn.style.display = hi !== null ? 'inline-block' : 'none';
  renderTable();
}
function renderTable(){
  const tb = document.querySelector('#tbl tbody');
  tb.innerHTML = '';
  D.palette.forEach((p, idx) => {
    const tr = document.createElement('tr');
    if(hi === idx) tr.className = 'sel';
    tr.style.cursor = 'pointer';
    tr.innerHTML = '<td><span class="swatch" style="background:rgb('+p.r+','+p.g+','+p.b+')"></span></td><td><b>'+p.symbol+'</b></td><td>'+p.label+'</td><td style="text-align:right;">'+p.count+'</td><td style="text-align:right;">'+p.skeins+' 束</td>';
    tr.onclick = () => { hi = (hi === idx) ? null : idx; render(); };
    tb.appendChild(tr);
  });
}
cv.addEventListener('click', (e) => {
  const r = cv.getBoundingClientRect();
  const b = bounds();
  const vw = Math.max(1, b.ex-b.sx);
  const cs = (cv.width - b.pad) / vw;
  const x = b.sx + Math.floor(((e.clientX - r.left) * (cv.width / r.width) - b.pad) / cs);
  const y = b.sy + Math.floor(((e.clientY - r.top) * (cv.height / r.height) - b.pad) / cs);
  if(x < b.sx || x >= b.ex || y < b.sy || y >= b.ey) return;
  if(!active){
    const sx = Math.floor(x/S), sy = Math.floor(y/S);
    if(pending && pending.sx===sx && pending.sy===sy){ active = {sx, sy}; pending = null; }
    else { pending = {sx, sy}; }
  } else {
    const pIdx = D.cells[y*D.w+x];
    hi = (pIdx < 0 || hi === pIdx) ? null : pIdx;
  }
  render();
});
backBtn.onclick = () => { active = null; pending = null; render(); };
clearHiBtn.onclick = () => { hi = null; render(); };
render();
</script>
</body>
</html>`;

    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.download = 'cross-stitch-interactive.html';
    link.href = url;
    link.click();
    URL.revokeObjectURL(url);
  };

  const activeBrandLabel =
    brand === 'DMC' ? paletteStatus : brand === 'COSMO' ? 'COSMO全500色' : 'OLYMPUS全434色';

  const pendingRangeText = pendingSection
    ? `横 ${pendingSection.sx * SECTION_SIZE + 1}〜${Math.min(
        gridWidth,
        (pendingSection.sx + 1) * SECTION_SIZE
      )}目 / 縦 ${pendingSection.sy * SECTION_SIZE + 1}〜${Math.min(
        gridHeight,
        (pendingSection.sy + 1) * SECTION_SIZE
      )}目`
    : null;

  const activeRangeText = activeSection
    ? `横 ${viewBounds.startX + 1}〜${viewBounds.endX}目 / 縦 ${viewBounds.startY + 1}〜${viewBounds.endY}目`
    : null;

  return (
    <div style={{ maxWidth: 1120, margin: '0 auto', padding: '24px 16px 48px', color: '#2b2b2b' }}>
      <header className="no-print" style={{ marginBottom: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ fontSize: 24, margin: 0, color: '#2c4a6e', letterSpacing: '0.03em' }}>
            クロスステッチ図案メーカー
          </h1>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: '#6b655c' }}>
            イラストや写真から、刺繍糸の番号・布サイズ・必要束数を自動計算します
          </p>
        </div>
        <span style={{ fontSize: 12, padding: '4px 10px', borderRadius: 999, backgroundColor: '#ede6da', color: '#2c4a6e', fontWeight: 600 }}>
          対応パレット: {activeBrandLabel}
        </span>
      </header>

      <section
        className="no-print"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files[0];
          if (f) handleFile(f);
        }}
        style={{
          backgroundColor: '#ffffff',
          border: '2px dashed #c7beae',
          borderRadius: 12,
          padding: 18,
          marginBottom: 18,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div>
          <strong style={{ fontSize: 14, color: '#2c4a6e' }}>画像を読み込む</strong>
          <div style={{ fontSize: 12, color: '#787167', marginTop: 2 }}>
            ファイルを選ぶか、ここに画像をドラッグ＆ドロップしてください（PNG / JPG対応）
          </div>
        </div>
        <input
          type="file"
          accept="image/*"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleFile(f);
          }}
        />
      </section>

      <section
        className="no-print"
        style={{
          backgroundColor: '#ffffff',
          border: '1px solid #e5ddd0',
          borderRadius: 12,
          padding: 18,
          marginBottom: 20,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: 16,
        }}
      >
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <span><strong>横のマス数:</strong> {gridWidth} 目</span>
          <input
            type="range"
            min={20}
            max={120}
            step={5}
            value={gridWidth}
            onChange={(e) => setGridWidth(Number(e.target.value))}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <span><strong>最大色数:</strong> {maxColors} 色</span>
          <input
            type="range"
            min={4}
            max={35}
            step={1}
            value={maxColors}
            onChange={(e) => setMaxColors(Number(e.target.value))}
          />
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <strong>縮小のしかた</strong>
          <select
            value={resizeMode}
            onChange={(e) => setResizeMode(e.target.value as ResizeMode)}
            style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #cfc6b8' }}
          >
            <option value="crisp">くっきり（アニメ・線画向け）</option>
            <option value="smooth">なめらか（写真向け）</option>
          </select>
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <strong>ぼかし除去（くっきり補正）</strong>
          <select
            value={sharpenLevel}
            onChange={(e) => setSharpenLevel(Number(e.target.value))}
            style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #cfc6b8' }}
          >
            <option value={0}>なし（そのまま）</option>
            <option value={1}>弱（自然にくっきり）</option>
            <option value={2}>中（アニメおすすめ）</option>
            <option value={3}>強（輪郭を強調）</option>
          </select>
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <strong>背景の扱い</strong>
          <select
            value={bgMode}
            onChange={(e) => setBgMode(e.target.value as BackgroundMode)}
            style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #cfc6b8' }}
          >
            <option value="transparent">透明な部分だけ刺さない</option>
            <option value="transparentAndWhite">透明と白を刺さない</option>
            <option value="stitch">背景もすべて刺す</option>
          </select>
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <strong>糸のメーカー</strong>
          <select
            value={brand}
            onChange={(e) => setBrand(e.target.value as ThreadBrand)}
            style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #cfc6b8' }}
          >
            <option value="DMC">DMC（全489色）</option>
            <option value="COSMO">COSMO / ルシアン（全500色）</option>
            <option value="OLYMPUS">OLYMPUS / オリムパス（全434色）</option>
          </select>
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <strong>布の目数（カウント）</strong>
          <select
            value={fabricCount}
            onChange={(e) => setFabricCount(Number(e.target.value) as 11 | 14 | 16 | 18)}
            style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #cfc6b8' }}
          >
            <option value={11}>11ct（大きめ・初心者向け）</option>
            <option value={14}>14ct（標準）</option>
            <option value={16}>16ct（やや細かめ）</option>
            <option value={18}>18ct（繊細）</option>
          </select>
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          <strong>糸の取り本数</strong>
          <select
            value={strands}
            onChange={(e) => setStrands(Number(e.target.value) as 2 | 3)}
            style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #cfc6b8' }}
          >
            <option value={2}>2本取り（標準）</option>
            <option value={3}>3本取り（ふっくら）</option>
          </select>
        </label>
      </section>

      {cells.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 20 }}>
          <section style={{ backgroundColor: '#ffffff', border: '1px solid #e5ddd0', borderRadius: 12, padding: 18 }}>
            <div className="no-print" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer', marginRight: 4 }}>
                  <input
                    type="checkbox"
                    checked={showSymbols}
                    onChange={(e) => setShowSymbols(e.target.checked)}
                  />
                  記号を表示
                </label>

                <button
                  type="button"
                  onClick={() => {
                    setToolMode('section');
                    setEyedropperActive(false);
                  }}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 6,
                    border: 'none',
                    cursor: 'pointer',
                    fontWeight: 600,
                    fontSize: 13,
                    backgroundColor: toolMode === 'section' ? '#2c4a6e' : '#ede6da',
                    color: toolMode === 'section' ? '#ffffff' : '#2c4a6e',
                  }}
                >
                  区画選択
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setToolMode('highlight');
                    setPendingSection(null);
                    setEyedropperActive(false);
                  }}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 6,
                    border: 'none',
                    cursor: 'pointer',
                    fontWeight: 600,
                    fontSize: 13,
                    backgroundColor: toolMode === 'highlight' ? '#2c4a6e' : '#ede6da',
                    color: toolMode === 'highlight' ? '#ffffff' : '#2c4a6e',
                  }}
                >
                  色ハイライト
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setToolMode('edit');
                    setPendingSection(null);
                  }}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 6,
                    border: 'none',
                    cursor: 'pointer',
                    fontWeight: 600,
                    fontSize: 13,
                    backgroundColor: toolMode === 'edit' ? '#c45b6d' : '#ede6da',
                    color: toolMode === 'edit' ? '#ffffff' : '#2c4a6e',
                  }}
                >
                  ペン修正
                </button>

                {highlightedCode && (
                  <button
                    type="button"
                    onClick={() => setHighlightedCode(null)}
                    style={{
                      padding: '5px 10px',
                      borderRadius: 6,
                      border: '1px solid #c45b6d',
                      backgroundColor: '#fff5f7',
                      color: '#c45b6d',
                      cursor: 'pointer',
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    ハイライト解除
                  </button>
                )}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <button
                  type="button"
                  onClick={handleDownloadHtml}
                  style={{
                    padding: '7px 14px',
                    borderRadius: 6,
                    border: 'none',
                    backgroundColor: '#c45b6d',
                    color: '#ffffff',
                    fontWeight: 600,
                    fontSize: 13,
                    cursor: 'pointer',
                  }}
                >
                  HTMLで保存（操作可）
                </button>
                <button
                  type="button"
                  onClick={handleDownloadPng}
                  style={{
                    padding: '7px 14px',
                    borderRadius: 6,
                    border: 'none',
                    backgroundColor: '#2c4a6e',
                    color: '#ffffff',
                    fontWeight: 600,
                    fontSize: 13,
                    cursor: 'pointer',
                  }}
                >
                  PNGで保存
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  style={{
                    padding: '7px 14px',
                    borderRadius: 6,
                    border: '1px solid #2c4a6e',
                    backgroundColor: '#ffffff',
                    color: '#2c4a6e',
                    fontWeight: 600,
                    fontSize: 13,
                    cursor: 'pointer',
                  }}
                >
                  印刷する
                </button>
              </div>
            </div>

            {toolMode === 'edit' && (
              <div
                className="no-print"
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: 14,
                  marginBottom: 14,
                  padding: 12,
                  borderRadius: 10,
                  backgroundColor: '#faf7f2',
                  border: '1px solid #e5ddd0',
                }}
              >
                {imageSrc && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'center' }}>
                    <span style={{ fontSize: 11, color: '#2c4a6e', fontWeight: 700 }}>
                      元のイラスト（クリックで色取得）
                    </span>
                    <canvas
                      ref={origCanvasRef}
                      onClick={handleOriginalImagePick}
                      style={{
                        border: '2px solid #2c4a6e',
                        borderRadius: 6,
                        cursor: 'crosshair',
                        backgroundColor: '#ffffff',
                        maxWidth: 200,
                        height: 'auto',
                      }}
                    />
                  </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: '1 1 260px' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    <select
                      value={editColor ? editColor.code : '__ERASE__'}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPickedNote('');
                        if (val === '__ERASE__') {
                          setEditColor(null);
                        } else {
                          const found = sortedEditPalette.find((c) => c.code === val) ?? null;
                          setEditColor(found);
                        }
                      }}
                      style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #cfc6b8', fontSize: 13, maxWidth: 210 }}
                    >
                      <option value="__ERASE__">消しゴム（背景・刺さない）</option>
                      {sortedEditPalette.map((c) => (
                        <option key={c.code} value={c.code}>
                          {formatThreadCode(c.code, brand)}
                        </option>
                      ))}
                    </select>

                    <span
                      style={{
                        width: 26,
                        height: 26,
                        borderRadius: 6,
                        backgroundColor: editColor ? toRgb(editColor) : '#f3efe6',
                        border: '1px solid #888',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 11,
                        color: '#666',
                      }}
                      title={editColor ? formatThreadCode(editColor.code, brand) : '消しゴム'}
                    >
                      {editColor ? '' : '消'}
                    </span>

                    <button
                      type="button"
                      onClick={() => setEyedropperActive((v) => !v)}
                      style={{
                        padding: '6px 12px',
                        borderRadius: 6,
                        border: '1px solid #2c4a6e',
                        backgroundColor: eyedropperActive ? '#2c4a6e' : '#ffffff',
                        color: eyedropperActive ? '#ffffff' : '#2c4a6e',
                        cursor: 'pointer',
                        fontWeight: 600,
                        fontSize: 13,
                      }}
                    >
                      {eyedropperActive ? '図案スポイト中…' : '図案スポイト'}
                    </button>

                    <button
                      type="button"
                      onClick={handleUndo}
                      disabled={history.length === 0}
                      style={{
                        padding: '6px 10px',
                        borderRadius: 6,
                        border: '1px solid #cfc6b8',
                        backgroundColor: '#ffffff',
                        cursor: history.length === 0 ? 'not-allowed' : 'pointer',
                        opacity: history.length === 0 ? 0.5 : 1,
                        fontSize: 13,
                      }}
                    >
                      1つ戻す ({history.length})
                    </button>
                  </div>

                  <div style={{ fontSize: 12, color: '#6b655c' }}>
                    {eyedropperActive
                      ? '図案のマスをタップすると、そのマスの糸色をコピーします。'
                      : '左の元イラストをクリックすると、一番近い糸番号を自動で選びます。'}
                    {pickedNote && (
                      <span style={{ marginLeft: 8, color: '#c45b6d', fontWeight: 700 }}>
                        {pickedNote}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}

            {(activeSection || pendingSection) && (
              <div
                className="no-print"
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  marginBottom: 12,
                  padding: '8px 12px',
                  borderRadius: 8,
                  backgroundColor: '#fdf2f4',
                  border: '1px solid #ecc6ce',
                  fontSize: 13,
                }}
              >
                <span style={{ color: '#9c3a4c', fontWeight: 600 }}>
                  {activeSection
                    ? `区画を拡大表示中：${activeRangeText}`
                    : `選択中の区画：${pendingRangeText}（もう一度タップすると拡大表示します）`}
                </span>
                {activeSection ? (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSection(null);
                      setPendingSection(null);
                    }}
                    style={{
                      padding: '5px 12px',
                      borderRadius: 6,
                      border: 'none',
                      backgroundColor: '#2c4a6e',
                      color: '#ffffff',
                      fontWeight: 600,
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                  >
                    全体表示に戻る
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setPendingSection(null)}
                    style={{
                      padding: '4px 10px',
                      borderRadius: 6,
                      border: '1px solid #c45b6d',
                      backgroundColor: '#ffffff',
                      color: '#c45b6d',
                      fontWeight: 600,
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                  >
                    選択を解除
                  </button>
                )}
              </div>
            )}

            <div style={{ overflowX: 'auto', textAlign: 'center' }}>
              <canvas
                ref={previewCanvasRef}
                onPointerDown={handleCanvasPointerDown}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={handleCanvasPointerUp}
                onPointerCancel={handleCanvasPointerUp}
                style={{
                  maxWidth: '100%',
                  height: 'auto',
                  border: '1px solid #c7beae',
                  cursor: toolMode === 'edit' ? (eyedropperActive ? 'copy' : 'crosshair') : 'pointer',
                  touchAction: toolMode === 'edit' && !eyedropperActive ? 'none' : 'auto',
                }}
              />
            </div>

            <p className="no-print" style={{ margin: '10px 0 0', fontSize: 12, color: '#787167' }}>
              {toolMode === 'edit'
                ? eyedropperActive
                  ? 'スポイト中です。図案のマスをタップして色を取得してください。'
                  : 'ペン修正モード中です。マスをクリックまたはドラッグして塗り替えられます。'
                : toolMode === 'section' && !activeSection
                ? '10×10マスの区画を1回タップすると赤い枠線が表示されます。同じ区画をもう一度タップすると拡大表示します。'
                : '図案のマスや下の糸リストをクリックすると、その色だけをハイライト表示します。'}
            </p>
          </section>

          <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16 }}>
            <div style={{ backgroundColor: '#ffffff', border: '1px solid #e5ddd0', borderRadius: 12, padding: 18 }}>
              <h2 style={{ fontSize: 16, margin: '0 0 12px', color: '#2c4a6e' }}>布サイズ・合計目数</h2>
              <div style={{ fontSize: 14, lineHeight: 1.9 }}>
                <div><strong>図案サイズ:</strong> {gridWidth} × {gridHeight} 目（合計 {totalStitches.toLocaleString()} 目）</div>
                <div><strong>仕上がりサイズ ({fabricCount}ct):</strong> 約 {finishedW} × {finishedH} cm</div>
                <div><strong>おすすめの布サイズ (余白+5cm):</strong> 約 {cutW} × {cutH} cm</div>
                <div><strong>使用色数:</strong> {summaries.length} 色（{brand}）</div>
              </div>
            </div>

            <div style={{ backgroundColor: '#ffffff', border: '1px solid #e5ddd0', borderRadius: 12, padding: 18 }}>
              <h2 style={{ fontSize: 16, margin: '0 0 12px', color: '#2c4a6e' }}>必要な糸リスト（クリックで強調）</h2>
              <div style={{ maxHeight: 360, overflowY: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '2px solid #e5ddd0', textAlign: 'left' }}>
                      <th style={{ padding: '6px 4px' }}>色</th>
                      <th style={{ padding: '6px 4px' }}>記号</th>
                      <th style={{ padding: '6px 4px' }}>糸番号</th>
                      <th style={{ padding: '6px 4px', textAlign: 'right' }}>目数</th>
                      <th style={{ padding: '6px 4px', textAlign: 'right' }}>必要束数</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summaries.map((item) => {
                      const isSelected = highlightedCode === item.dmc.code;
                      return (
                        <tr
                          key={item.dmc.code}
                          onClick={() =>
                            setHighlightedCode((prev) =>
                              prev === item.dmc.code ? null : item.dmc.code
                            )
                          }
                          style={{
                            borderBottom: '1px solid #f0ebe1',
                            cursor: 'pointer',
                            backgroundColor: isSelected ? '#fdf2f4' : 'transparent',
                            fontWeight: isSelected ? 700 : 400,
                          }}
                        >
                          <td style={{ padding: '6px 4px' }}>
                            <span
                              style={{
                                display: 'inline-block',
                                width: 18,
                                height: 18,
                                borderRadius: 4,
                                backgroundColor: toRgb(item.dmc),
                                border: '1px solid #999',
                                verticalAlign: 'middle',
                              }}
                            />
                          </td>
                          <td style={{ padding: '6px 4px', fontWeight: 700 }}>{item.symbol}</td>
                          <td style={{ padding: '6px 4px' }}>{formatThreadCode(item.dmc.code, brand)}</td>
                          <td style={{ padding: '6px 4px', textAlign: 'right' }}>{item.count}</td>
                          <td style={{ padding: '6px 4px', textAlign: 'right' }}>{calcSkeins(item.count)} 束</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}