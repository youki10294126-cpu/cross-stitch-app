import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { type DmcColor } from './data/dmcColors';
import { loadFullDmcPalette, quantizeAndMatchDmc, type StitchSummary } from './utils/colorMatch';

const CM_PER_STITCH_BY_COUNT: Record<number, number> = {
  11: 1.7,
  14: 1.4,
  16: 1.2,
  18: 1.1,
};

function calcSkeins(stitchCount: number, fabricCount: number, strands: number): number {
  const cmPerStitch = CM_PER_STITCH_BY_COUNT[fabricCount] ?? 1.4;
  // DMC 1束 = 8m(800cm) × 6本どり → strands本どりでの使用可能長さ(cm)
  const usableCmPerSkein = (800 * 6) / strands;
  // 糸始末などの余裕として1.2倍を見積もる
  return Math.max(1, Math.ceil((stitchCount * cmPerStitch * 1.2) / usableCmPerSkein));
}

export default function App() {
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [gridWidth, setGridWidth] = useState<number>(50);
  const [maxColors, setMaxColors] = useState<number>(16);
  const [fabricCount, setFabricCount] = useState<number>(14);
  const [strands, setStrands] = useState<number>(2);
  const [paletteCount, setPaletteCount] = useState<number>(63);
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [showSymbols, setShowSymbols] = useState<boolean>(true);
  const [gridSizeInfo, setGridSizeInfo] = useState<{ w: number; h: number } | null>(null);
  const [patternCells, setPatternCells] = useState<DmcColor[]>([]);
  const [summaries, setSummaries] = useState<StitchSummary[]>([]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    loadFullDmcPalette().then((count) => {
      setPaletteCount(count);
    });
  }, []);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImageSrc(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  useEffect(() => {
    if (!imageSrc) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = new Image();
    img.onload = () => {
      const gridHeight = Math.max(1, Math.round((img.height / img.width) * gridWidth));
      setGridSizeInfo({ w: gridWidth, h: gridHeight });

      const offscreen = document.createElement('canvas');
      offscreen.width = gridWidth;
      offscreen.height = gridHeight;
      const offCtx = offscreen.getContext('2d');
      if (!offCtx) return;

      offCtx.drawImage(img, 0, 0, gridWidth, gridHeight);
      const imageData = offCtx.getImageData(0, 0, gridWidth, gridHeight).data;

      const { cells, summaries: nextSummaries } = quantizeAndMatchDmc(
        imageData,
        gridWidth * gridHeight,
        maxColors
      );
      setPatternCells(cells);
      setSummaries(nextSummaries);

      const symbolMap = new Map(nextSummaries.map((s) => [s.dmc.code, s.symbol]));

      const cellSize = Math.max(12, Math.floor(640 / Math.max(gridWidth, gridHeight)));
      canvas.width = gridWidth * cellSize;
      canvas.height = gridHeight * cellSize;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `bold ${Math.max(8, Math.floor(cellSize * 0.65))}px sans-serif`;

      for (let y = 0; y < gridHeight; y++) {
        for (let x = 0; x < gridWidth; x++) {
          const dmc = cells[y * gridWidth + x];
          ctx.fillStyle = `rgb(${dmc.r}, ${dmc.g}, ${dmc.b})`;
          ctx.fillRect(x * cellSize, y * cellSize, cellSize, cellSize);

          if (showSymbols) {
            const brightness = 0.299 * dmc.r + 0.587 * dmc.g + 0.114 * dmc.b;
            ctx.fillStyle = brightness > 140 ? 'rgba(0,0,0,0.78)' : 'rgba(255,255,255,0.88)';
            ctx.fillText(
              symbolMap.get(dmc.code) ?? '',
              x * cellSize + cellSize / 2,
              y * cellSize + cellSize / 2
            );
          }
        }
      }

      if (showGrid) {
        for (let x = 0; x <= gridWidth; x++) {
          ctx.beginPath();
          ctx.moveTo(x * cellSize, 0);
          ctx.lineTo(x * cellSize, canvas.height);
          ctx.strokeStyle = x % 10 === 0 ? 'rgba(0, 0, 0, 0.7)' : 'rgba(0, 0, 0, 0.2)';
          ctx.lineWidth = x % 10 === 0 ? 1.5 : 0.7;
          ctx.stroke();
        }
        for (let y = 0; y <= gridHeight; y++) {
          ctx.beginPath();
          ctx.moveTo(0, y * cellSize);
          ctx.lineTo(canvas.width, y * cellSize);
          ctx.strokeStyle = y % 10 === 0 ? 'rgba(0, 0, 0, 0.7)' : 'rgba(0, 0, 0, 0.2)';
          ctx.lineWidth = y % 10 === 0 ? 1.5 : 0.7;
          ctx.stroke();
        }
      }
    };
    img.src = imageSrc;
  }, [imageSrc, gridWidth, maxColors, paletteCount, showGrid, showSymbols]);

  const widthCm = gridSizeInfo ? ((gridSizeInfo.w / fabricCount) * 2.54).toFixed(1) : '0';
  const heightCm = gridSizeInfo ? ((gridSizeInfo.h / fabricCount) * 2.54).toFixed(1) : '0';
  const fabricWithMarginW = gridSizeInfo ? (Number(widthCm) + 10).toFixed(1) : '0';
  const fabricWithMarginH = gridSizeInfo ? (Number(heightCm) + 10).toFixed(1) : '0';
  const totalSkeins = summaries.reduce(
    (sum, item) => sum + calcSkeins(item.count, fabricCount, strands),
    0
  );

  const handleDownloadPng = () => {
    if (!gridSizeInfo || patternCells.length === 0) return;

    const { w, h } = gridSizeInfo;
    const cellSize = Math.max(18, Math.floor(960 / Math.max(w, h)));
    const chartW = w * cellSize;
    const chartH = h * cellSize;

    const pad = 36;
    const headerH = 74;
    const rulerPad = 28;
    const legendCols = chartW >= 720 ? 3 : 2;
    const legendRows = Math.ceil(summaries.length / legendCols);
    const rowH = 28;
    const legendHeaderH = 40;
    const legendH = legendHeaderH + legendRows * rowH + 24;

    const totalW = Math.max(chartW + rulerPad + pad * 2, 680);
    const totalH = pad + headerH + rulerPad + chartH + 24 + legendH + pad;

    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = totalW;
    exportCanvas.height = totalH;
    const ctx = exportCanvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, totalW, totalH);

    ctx.fillStyle = '#111111';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText('クロスステッチ図案', pad, pad + 20);

    ctx.fillStyle = '#555555';
    ctx.font = '13px sans-serif';
    ctx.fillText(
      `目数: 横${w} × 縦${h}（計${w * h}目 / ${summaries.length}色 / 計${totalSkeins}束）`,
      pad,
      pad + 44
    );
    ctx.fillText(
      `布(${fabricCount}ct / ${strands}本どり): 仕上がり約 ${widthCm} × ${heightCm} cm（余白+5cm推奨: ${fabricWithMarginW} × ${fabricWithMarginH} cm）`,
      pad,
      pad + 64
    );

    const chartX = pad + rulerPad;
    const chartY = pad + headerH + rulerPad;
    const symbolMap = new Map(summaries.map((s) => [s.dmc.code, s.symbol]));

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${Math.max(10, Math.floor(cellSize * 0.62))}px sans-serif`;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dmc = patternCells[y * w + x];
        ctx.fillStyle = `rgb(${dmc.r}, ${dmc.g}, ${dmc.b})`;
        ctx.fillRect(chartX + x * cellSize, chartY + y * cellSize, cellSize, cellSize);

        if (showSymbols) {
          const brightness = 0.299 * dmc.r + 0.587 * dmc.g + 0.114 * dmc.b;
          ctx.fillStyle = brightness > 140 ? 'rgba(0,0,0,0.82)' : 'rgba(255,255,255,0.92)';
          ctx.fillText(
            symbolMap.get(dmc.code) ?? '',
            chartX + x * cellSize + cellSize / 2,
            chartY + y * cellSize + cellSize / 2
          );
        }
      }
    }

    for (let x = 0; x <= w; x++) {
      ctx.beginPath();
      ctx.moveTo(chartX + x * cellSize, chartY);
      ctx.lineTo(chartX + x * cellSize, chartY + chartH);
      ctx.strokeStyle = x % 10 === 0 ? 'rgba(0, 0, 0, 0.8)' : 'rgba(0, 0, 0, 0.22)';
      ctx.lineWidth = x % 10 === 0 ? 1.8 : 0.8;
      ctx.stroke();
    }
    for (let y = 0; y <= h; y++) {
      ctx.beginPath();
      ctx.moveTo(chartX, chartY + y * cellSize);
      ctx.lineTo(chartX + chartW, chartY + y * cellSize);
      ctx.strokeStyle = y % 10 === 0 ? 'rgba(0, 0, 0, 0.8)' : 'rgba(0, 0, 0, 0.22)';
      ctx.lineWidth = y % 10 === 0 ? 1.8 : 0.8;
      ctx.stroke();
    }

    ctx.fillStyle = '#333333';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (let x = 10; x <= w; x += 10) {
      ctx.fillText(String(x), chartX + x * cellSize, chartY - 6);
    }
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let y = 10; y <= h; y += 10) {
      ctx.fillText(String(y), chartX - 6, chartY + y * cellSize);
    }

    const legendY = chartY + chartH + 28;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#111111';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText('使用するDMC刺繍糸リスト', pad, legendY);

    const colW = Math.floor((totalW - pad * 2) / legendCols);
    summaries.forEach((item, idx) => {
      const col = idx % legendCols;
      const row = Math.floor(idx / legendCols);
      const x = pad + col * colW;
      const y = legendY + legendHeaderH + row * rowH;
      const skeins = calcSkeins(item.count, fabricCount, strands);

      ctx.fillStyle = '#111111';
      ctx.font = 'bold 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(item.symbol, x + 10, y + 10);

      ctx.fillStyle = `rgb(${item.dmc.r}, ${item.dmc.g}, ${item.dmc.b})`;
      ctx.fillRect(x + 24, y + 1, 18, 18);
      ctx.strokeStyle = '#666666';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 24, y + 1, 18, 18);

      ctx.fillStyle = '#111111';
      ctx.font = 'bold 13px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(item.dmc.code, x + 50, y + 10);

      ctx.fillStyle = '#555555';
      ctx.font = '12px sans-serif';
      ctx.fillText(`${item.count}目 / ${skeins}束`, x + 102, y + 10);
    });

    const link = document.createElement('a');
    link.download = 'cross-stitch-pattern.png';
    link.href = exportCanvas.toDataURL('image/png');
    link.click();
  };

  return (
    <div style={{ maxWidth: 1120, margin: '0 auto', padding: 24, fontFamily: 'sans-serif' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <h1 style={{ fontSize: 22, margin: 0 }}>クロスステッチ図案メーカー</h1>
        <span style={{ fontSize: 12, padding: '3px 8px', background: '#1e3a8a', color: '#bfdbfe', borderRadius: 12 }}>
          DMC {paletteCount}色対応
        </span>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center', marginBottom: 16 }}>
        <input type="file" accept="image/*" onChange={handleFileChange} />

        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          横の目数: <strong>{gridWidth}</strong>
          <input
            type="range"
            min={20}
            max={120}
            step={5}
            value={gridWidth}
            onChange={(e) => setGridWidth(Number(e.target.value))}
          />
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          最大色数: <strong>{maxColors}色</strong>
          <input
            type="range"
            min={4}
            max={35}
            step={1}
            value={maxColors}
            onChange={(e) => setMaxColors(Number(e.target.value))}
          />
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          布:
          <select value={fabricCount} onChange={(e) => setFabricCount(Number(e.target.value))}>
            <option value={11}>11ct（大きめ）</option>
            <option value={14}>14ct（標準）</option>
            <option value={16}>16ct（やや細かめ）</option>
            <option value={18}>18ct（細かめ）</option>
          </select>
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          糸:
          <select value={strands} onChange={(e) => setStrands(Number(e.target.value))}>
            <option value={2}>2本どり</option>
            <option value={3}>3本どり</option>
          </select>
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} />
          グリッド線
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={showSymbols} onChange={(e) => setShowSymbols(e.target.checked)} />
          記号を表示
        </label>

        {imageSrc && (
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              onClick={handleDownloadPng}
              style={{
                padding: '8px 14px',
                backgroundColor: '#2563eb',
                color: '#fff',
                border: 'none',
                borderRadius: 6,
                cursor: 'pointer',
                fontWeight: 'bold',
              }}
            >
              図案＋糸リストをPNG保存
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              style={{
                padding: '8px 14px',
                backgroundColor: '#4b5563',
                color: '#fff',
                border: 'none',
                borderRadius: 6,
                cursor: 'pointer',
              }}
            >
              印刷する
            </button>
          </div>
        )}
      </div>

      {gridSizeInfo && (
        <div style={{ fontSize: 14, color: '#ddd', marginBottom: 16, lineHeight: 1.7 }}>
          <div>
            目数: 横 <strong>{gridSizeInfo.w}</strong> 目 × 縦 <strong>{gridSizeInfo.h}</strong> 目
            （計 {gridSizeInfo.w * gridSizeInfo.h} ステッチ / 使用 {summaries.length} 色 / 合計 <strong>{totalSkeins}束</strong>）
          </div>
          <div>
            仕上がりサイズ（{fabricCount}ct）: 約 <strong>{widthCm} × {heightCm} cm</strong>
            <span style={{ color: '#aaa', marginLeft: 10 }}>
              （周囲+5cm余白込みの推奨布サイズ: {fabricWithMarginW} × {fabricWithMarginH} cm）
            </span>
          </div>
        </div>
      )}

      {imageSrc ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
          <div style={{ overflow: 'auto', maxWidth: '100%', border: '1px solid #555', background: '#fff' }}>
            <canvas ref={canvasRef} style={{ display: 'block' }} />
          </div>

          <div style={{ minWidth: 300, flex: '1 1 300px' }}>
            <h2 style={{ fontSize: 16, marginBottom: 8 }}>使用するDMC刺繍糸リスト</h2>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: '1px solid #555', textAlign: 'left' }}>
                  <th style={{ padding: '6px 4px' }}>記号</th>
                  <th style={{ padding: '6px 4px' }}>色</th>
                  <th style={{ padding: '6px 4px' }}>DMC番号</th>
                  <th style={{ padding: '6px 4px', textAlign: 'right' }}>目数</th>
                  <th style={{ padding: '6px 4px', textAlign: 'right' }}>必要束数</th>
                </tr>
              </thead>
              <tbody>
                {summaries.map((item) => {
                  const skeins = calcSkeins(item.count, fabricCount, strands);
                  return (
                    <tr key={item.dmc.code} style={{ borderBottom: '1px solid #333' }}>
                      <td style={{ padding: '6px 4px', fontWeight: 'bold' }}>{item.symbol}</td>
                      <td style={{ padding: '6px 4px' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            width: 18,
                            height: 18,
                            backgroundColor: `rgb(${item.dmc.r}, ${item.dmc.g}, ${item.dmc.b})`,
                            border: '1px solid #888',
                            verticalAlign: 'middle',
                          }}
                        />
                      </td>
                      <td style={{ padding: '6px 4px' }}>
                        <strong>{item.dmc.code}</strong>{' '}
                        <span style={{ color: '#aaa', fontSize: 12 }}>{item.dmc.name}</span>
                      </td>
                      <td style={{ padding: '6px 4px', textAlign: 'right' }}>{item.count}</td>
                      <td style={{ padding: '6px 4px', textAlign: 'right', fontWeight: 'bold' }}>{skeins}束</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <p style={{ color: '#888' }}>イラスト画像（PNG / JPG）を選ぶと、DMC全489色から最適な色番号へ自動変換された図案が表示されます。</p>
      )}
    </div>
  );
}