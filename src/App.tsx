import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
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
  const usableCmPerSkein = (800 * 6) / strands;
  return Math.max(1, Math.ceil((stitchCount * cmPerStitch * 1.2) / usableCmPerSkein));
}

export default function App() {
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [isDragging, setIsDragging] = useState<boolean>(false);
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
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    loadFullDmcPalette().then((count) => {
      setPaletteCount(count);
    });
  }, []);

  const loadImageFile = (file: File) => {
    if (!file.type.startsWith('image/')) return;
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImageSrc(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) loadImageFile(file);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) loadImageFile(file);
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

  const cardStyle = {
    backgroundColor: '#ffffff',
    border: '1px solid #e6dfd5',
    borderRadius: 12,
    padding: 18,
    boxShadow: '0 2px 8px rgba(44, 40, 37, 0.04)',
  };

  return (
    <div style={{ maxWidth: 1180, margin: '0 auto', padding: '20px 24px 48px' }}>
      {/* ヘッダー */}
      <header
        className="no-print"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          marginBottom: 20,
          paddingBottom: 14,
          borderBottom: '2px solid #e6dfd5',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <h1 style={{ fontSize: 22, margin: 0, color: '#2c4a6e', letterSpacing: '0.02em' }}>
            クロスステッチ図案メーカー
          </h1>
          <span
            style={{
              fontSize: 12,
              fontWeight: 'bold',
              padding: '4px 10px',
              backgroundColor: '#eef2f6',
              color: '#2c4a6e',
              borderRadius: 999,
              border: '1px solid #d0dbe8',
            }}
          >
            DMC {paletteCount}色対応
          </span>
        </div>

        {imageSrc && (
          <div style={{ display: 'flex', gap: 10 }}>
            <button
              type="button"
              onClick={handleDownloadPng}
              style={{
                padding: '9px 16px',
                backgroundColor: '#2c4a6e',
                color: '#ffffff',
                border: 'none',
                borderRadius: 8,
                cursor: 'pointer',
                fontWeight: 'bold',
                fontSize: 13,
              }}
            >
              PNG画像で保存
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              style={{
                padding: '9px 16px',
                backgroundColor: '#ffffff',
                color: '#2c4a6e',
                border: '1px solid #c5cfd9',
                borderRadius: 8,
                cursor: 'pointer',
                fontWeight: 'bold',
                fontSize: 13,
              }}
            >
              印刷する
            </button>
          </div>
        )}
      </header>

      {/* コントロールパネル */}
      <section className="no-print" style={{ ...cardStyle, marginBottom: 20 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, alignItems: 'center' }}>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            style={{
              padding: '10px 16px',
              borderRadius: 8,
              border: `2px dashed ${isDragging ? '#c45b6d' : '#c9bfb2'}`,
              backgroundColor: isDragging ? '#fdf2f4' : '#faf7f2',
              cursor: 'pointer',
              fontSize: 13,
              color: '#4a433d',
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              style={{ display: 'none' }}
            />
            {fileName ? `画像: ${fileName}（クリックで変更）` : 'イラストを選択 または ここにドロップ'}
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            横の目数: <strong style={{ color: '#2c4a6e', minWidth: 28 }}>{gridWidth}</strong>
            <input
              type="range"
              min={20}
              max={120}
              step={5}
              value={gridWidth}
              onChange={(e) => setGridWidth(Number(e.target.value))}
              style={{ accentColor: '#2c4a6e' }}
            />
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            最大色数: <strong style={{ color: '#2c4a6e', minWidth: 36 }}>{maxColors}色</strong>
            <input
              type="range"
              min={4}
              max={35}
              step={1}
              value={maxColors}
              onChange={(e) => setMaxColors(Number(e.target.value))}
              style={{ accentColor: '#2c4a6e' }}
            />
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            布:
            <select
              value={fabricCount}
              onChange={(e) => setFabricCount(Number(e.target.value))}
              style={{ padding: '5px 8px', borderRadius: 6, border: '1px solid #d5cdc2' }}
            >
              <option value={11}>11ct（大きめ）</option>
              <option value={14}>14ct（標準）</option>
              <option value={16}>16ct（やや細かめ）</option>
              <option value={18}>18ct（細かめ）</option>
            </select>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
            糸:
            <select
              value={strands}
              onChange={(e) => setStrands(Number(e.target.value))}
              style={{ padding: '5px 8px', borderRadius: 6, border: '1px solid #d5cdc2' }}
            >
              <option value={2}>2本どり</option>
              <option value={3}>3本どり</option>
            </select>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 13, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={showGrid}
              onChange={(e) => setShowGrid(e.target.checked)}
              style={{ accentColor: '#2c4a6e' }}
            />
            グリッド線
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 13, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={showSymbols}
              onChange={(e) => setShowSymbols(e.target.checked)}
              style={{ accentColor: '#2c4a6e' }}
            />
            記号を表示
          </label>
        </div>
      </section>

      {/* サマリー情報 */}
      {gridSizeInfo && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 12,
            marginBottom: 20,
          }}
        >
          <div style={{ ...cardStyle, padding: '10px 16px', flex: '1 1 220px' }}>
            <div style={{ fontSize: 11, color: '#7a7167' }}>ステッチ数・色数</div>
            <div style={{ fontSize: 15, fontWeight: 'bold', marginTop: 2 }}>
              横 {gridSizeInfo.w} × 縦 {gridSizeInfo.h} 目（{summaries.length}色 / 計 {totalSkeins}束）
            </div>
          </div>
          <div style={{ ...cardStyle, padding: '10px 16px', flex: '1 1 280px' }}>
            <div style={{ fontSize: 11, color: '#7a7167' }}>仕上がりサイズ（{fabricCount}ct / {strands}本どり）</div>
            <div style={{ fontSize: 15, fontWeight: 'bold', marginTop: 2 }}>
              約 {widthCm} × {heightCm} cm{' '}
              <span style={{ fontSize: 12, fontWeight: 'normal', color: '#7a7167' }}>
                （余白+5cm布: {fabricWithMarginW} × {fabricWithMarginH} cm）
              </span>
            </div>
          </div>
        </div>
      )}

      {/* メインエリア */}
      {imageSrc ? (
        <div className="print-area" style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
          <div style={{ ...cardStyle, padding: 14, overflow: 'auto', maxWidth: '100%' }}>
            <canvas ref={canvasRef} style={{ display: 'block' }} />
          </div>

          <div style={{ ...cardStyle, minWidth: 310, flex: '1 1 310px' }}>
            <h2 style={{ fontSize: 16, margin: '0 0 12px', color: '#2c4a6e' }}>使用するDMC刺繍糸リスト</h2>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: '2px solid #e6dfd5', textAlign: 'left', color: '#6b6259' }}>
                  <th style={{ padding: '6px 4px' }}>記号</th>
                  <th style={{ padding: '6px 4px' }}>色</th>
                  <th style={{ padding: '6px 4px' }}>DMC番号</th>
                  <th style={{ padding: '6px 4px', textAlign: 'right' }}>目数</th>
                  <th style={{ padding: '6px 4px', textAlign: 'right' }}>束数</th>
                </tr>
              </thead>
              <tbody>
                {summaries.map((item) => {
                  const skeins = calcSkeins(item.count, fabricCount, strands);
                  return (
                    <tr key={item.dmc.code} style={{ borderBottom: '1px solid #f0ebe3' }}>
                      <td style={{ padding: '7px 4px', fontWeight: 'bold', color: '#2c4a6e' }}>{item.symbol}</td>
                      <td style={{ padding: '7px 4px' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            width: 18,
                            height: 18,
                            borderRadius: 4,
                            backgroundColor: `rgb(${item.dmc.r}, ${item.dmc.g}, ${item.dmc.b})`,
                            border: '1px solid #c9bfb2',
                            verticalAlign: 'middle',
                          }}
                        />
                      </td>
                      <td style={{ padding: '7px 4px' }}>
                        <strong>{item.dmc.code}</strong>{' '}
                        <span style={{ color: '#7a7167', fontSize: 12 }}>{item.dmc.name}</span>
                      </td>
                      <td style={{ padding: '7px 4px', textAlign: 'right' }}>{item.count}</td>
                      <td style={{ padding: '7px 4px', textAlign: 'right', fontWeight: 'bold', color: '#c45b6d' }}>
                        {skeins}束
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div
          style={{
            ...cardStyle,
            textAlign: 'center',
            padding: '56px 24px',
            color: '#7a7167',
          }}
        >
          <p style={{ fontSize: 16, margin: '0 0 8px', color: '#4a433d', fontWeight: 'bold' }}>
            イラスト画像を読み込んでスタート
          </p>
          <p style={{ fontSize: 13, margin: 0 }}>
            上の枠にPNG / JPG画像をドラッグ＆ドロップすると、DMC全489色から最適な図案と糸リストを自動生成します。
          </p>
        </div>
      )}
    </div>
  );
}