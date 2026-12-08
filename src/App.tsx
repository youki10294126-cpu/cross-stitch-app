import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { quantizeAndMatchDmc, type StitchSummary } from './utils/colorMatch';

export default function App() {
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [gridWidth, setGridWidth] = useState<number>(50);
  const [maxColors, setMaxColors] = useState<number>(16);
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [showSymbols, setShowSymbols] = useState<boolean>(true);
  const [gridSizeInfo, setGridSizeInfo] = useState<{ w: number; h: number } | null>(null);
  const [summaries, setSummaries] = useState<StitchSummary[]>([]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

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
  }, [imageSrc, gridWidth, maxColors, showGrid, showSymbols]);

  return (
    <div style={{ maxWidth: 1100, margin: '0 auto', padding: 24, fontFamily: 'sans-serif' }}>
      <h1 style={{ fontSize: 22, marginBottom: 16 }}>クロスステッチ図案メーカー</h1>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center', marginBottom: 20 }}>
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
          <input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} />
          グリッド線
        </label>

        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={showSymbols} onChange={(e) => setShowSymbols(e.target.checked)} />
          記号を表示
        </label>
      </div>

      {gridSizeInfo && (
        <p style={{ fontSize: 14, color: '#ccc', marginBottom: 12 }}>
          サイズ: 横 {gridSizeInfo.w} 目 × 縦 {gridSizeInfo.h} 目（計 {gridSizeInfo.w * gridSizeInfo.h} ステッチ / 使用 {summaries.length} 色）
        </p>
      )}

      {imageSrc ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
          <div style={{ overflow: 'auto', maxWidth: '100%', border: '1px solid #555', background: '#fff' }}>
            <canvas ref={canvasRef} style={{ display: 'block' }} />
          </div>

          <div style={{ minWidth: 260, flex: '1 1 260px' }}>
            <h2 style={{ fontSize: 16, marginBottom: 8 }}>使用するDMC刺繍糸リスト</h2>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: '1px solid #555', textAlign: 'left' }}>
                  <th style={{ padding: '6px 4px' }}>記号</th>
                  <th style={{ padding: '6px 4px' }}>色</th>
                  <th style={{ padding: '6px 4px' }}>DMC番号</th>
                  <th style={{ padding: '6px 4px', textAlign: 'right' }}>目数</th>
                </tr>
              </thead>
              <tbody>
                {summaries.map((item) => (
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
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <p style={{ color: '#888' }}>イラスト画像（PNG / JPG）を選ぶと、DMC刺繍糸の色番号に自動変換された図案が表示されます。</p>
      )}
    </div>
  );
}