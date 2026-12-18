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

  const [editMode, setEditMode] = useState<boolean>(false);
  const [editColor, setEditColor] = useState<DmcColor | null>(DMC_COLORS[0]);
  const [history, setHistory] = useState<(DmcColor | null)[][]>([]);
  const isDrawingRef = useRef<boolean>(false);
  const pushedStrokeHistoryRef = useRef<boolean>(false);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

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
    };
    img.src = imageSrc;
  }, [imageSrc, gridWidth, maxColors, activePalette, bgMode, resizeMode, sharpenLevel]);

  const symbolMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of summaries) {
      map.set(s.dmc.code, s.symbol);
    }
    return map;
  }, [summaries]);

  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas || cells.length === 0) return;

    const cellSize = Math.max(10, Math.min(20, Math.floor(720 / Math.max(gridWidth, gridHeight))));
    canvas.width = gridWidth * cellSize;
    canvas.height = gridHeight * cellSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    for (let y = 0; y < gridHeight; y++) {
      for (let x = 0; x < gridWidth; x++) {
        const idx = y * gridWidth + x;
        const cell = cells[idx];
        const px = x * cellSize;
        const py = y * cellSize;

        if (!cell) {
          const checker = (x + y) % 2 === 0 ? '#f3efe6' : '#e5dfd3';
          ctx.fillStyle = checker;
          ctx.fillRect(px, py, cellSize, cellSize);
          continue;
        }

        const isDimmed = highlightedCode !== null && cell.code !== highlightedCode;
        ctx.globalAlpha = isDimmed ? 0.22 : 1;
        ctx.fillStyle = toRgb(cell);
        ctx.fillRect(px, py, cellSize, cellSize);

        if (showSymbols) {
          const sym = symbolMap.get(cell.code) ?? '';
          ctx.fillStyle = getContrastTextColor(cell.r, cell.g, cell.b);
          ctx.font = `bold ${Math.max(8, Math.floor(cellSize * 0.62))}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(sym, px + cellSize / 2, py + cellSize / 2 + 0.5);
        }
        ctx.globalAlpha = 1;
      }
    }

    for (let x = 0; x <= gridWidth; x++) {
      ctx.beginPath();
      ctx.moveTo(x * cellSize, 0);
      ctx.lineTo(x * cellSize, gridHeight * cellSize);
      ctx.strokeStyle = x % 10 === 0 ? 'rgba(44, 74, 110, 0.7)' : 'rgba(0, 0, 0, 0.16)';
      ctx.lineWidth = x % 10 === 0 ? 1.8 : 0.7;
      ctx.stroke();
    }

    for (let y = 0; y <= gridHeight; y++) {
      ctx.beginPath();
      ctx.moveTo(0, y * cellSize);
      ctx.lineTo(gridWidth * cellSize, y * cellSize);
      ctx.strokeStyle = y % 10 === 0 ? 'rgba(44, 74, 110, 0.7)' : 'rgba(0, 0, 0, 0.16)';
      ctx.lineWidth = y % 10 === 0 ? 1.8 : 0.7;
      ctx.stroke();
    }
  }, [cells, gridWidth, gridHeight, showSymbols, highlightedCode, symbolMap]);

  const handleFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImageSrc(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const getCellIndexFromEvent = (e: React.PointerEvent<HTMLCanvasElement>): number | null => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const px = (e.clientX - rect.left) * scaleX;
    const py = (e.clientY - rect.top) * scaleY;
    const cellSize = canvas.width / gridWidth;
    const x = Math.floor(px / cellSize);
    const y = Math.floor(py / cellSize);
    if (x < 0 || x >= gridWidth || y < 0 || y >= gridHeight) return null;
    return y * gridWidth + x;
  };

  const paintCellAt = (idx: number) => {
    setCells((prev) => {
      if (idx < 0 || idx >= prev.length) return prev;
      const current = prev[idx];
      if ((current === null && editColor === null) || (current && editColor && current.code === editColor.code)) {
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
    const idx = getCellIndexFromEvent(e);
    if (idx === null) return;

    if (!editMode) {
      const clicked = cells[idx];
      if (!clicked) {
        setHighlightedCode(null);
      } else {
        setHighlightedCode((prev) => (prev === clicked.code ? null : clicked.code));
      }
      return;
    }

    isDrawingRef.current = true;
    pushedStrokeHistoryRef.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
    paintCellAt(idx);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!editMode || !isDrawingRef.current) return;
    const idx = getCellIndexFromEvent(e);
    if (idx !== null) {
      paintCellAt(idx);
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

  const activeBrandLabel =
    brand === 'DMC' ? paletteStatus : brand === 'COSMO' ? 'COSMO全500色' : 'OLYMPUS全434色';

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
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={showSymbols}
                    onChange={(e) => setShowSymbols(e.target.checked)}
                  />
                  記号を表示
                </label>

                <button
                  type="button"
                  onClick={() => setEditMode((v) => !v)}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 6,
                    border: 'none',
                    cursor: 'pointer',
                    fontWeight: 600,
                    fontSize: 13,
                    backgroundColor: editMode ? '#c45b6d' : '#ede6da',
                    color: editMode ? '#ffffff' : '#2c4a6e',
                  }}
                >
                  {editMode ? 'ペン修正 ON（ドラッグで塗る）' : 'ペン修正 OFF'}
                </button>

                {editMode && (
                  <>
                    <select
                      value={editColor ? editColor.code : '__ERASE__'}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === '__ERASE__') {
                          setEditColor(null);
                        } else {
                          const found = sortedEditPalette.find((c) => c.code === val) ?? null;
                          setEditColor(found);
                        }
                      }}
                      style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid #cfc6b8', fontSize: 13, maxWidth: 220 }}
                    >
                      <option value="__ERASE__">消しゴム（背景・刺さない）</option>
                      {sortedEditPalette.map((c) => (
                        <option key={c.code} value={c.code}>
                          {formatThreadCode(c.code, brand)}
                        </option>
                      ))}
                    </select>

                    {editColor && (
                      <span
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: 4,
                          backgroundColor: toRgb(editColor),
                          border: '1px solid #888',
                          display: 'inline-block',
                        }}
                      />
                    )}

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
                  </>
                )}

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

              <div style={{ display: 'flex', gap: 8 }}>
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
                  cursor: editMode ? 'crosshair' : 'pointer',
                  touchAction: editMode ? 'none' : 'auto',
                }}
              />
            </div>

            <p className="no-print" style={{ margin: '10px 0 0', fontSize: 12, color: '#787167' }}>
              {editMode
                ? 'ペン修正モード中です。マスをクリックまたはドラッグして塗り替えられます。'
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