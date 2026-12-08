import { DMC_COLORS, type DmcColor } from '../data/dmcColors';

export interface StitchSummary {
  dmc: DmcColor;
  symbol: string;
  count: number;
}

export interface StitchPatternResult {
  cells: DmcColor[];
  summaries: StitchSummary[];
}

const SYMBOLS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyz★▲●■◆▼';

// RGB を人間の視覚に近い CIELAB (L*a*b*) 色空間へ変換
function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  let sr = r / 255;
  let sg = g / 255;
  let sb = b / 255;

  sr = sr > 0.04045 ? Math.pow((sr + 0.055) / 1.055, 2.4) : sr / 12.92;
  sg = sg > 0.04045 ? Math.pow((sg + 0.055) / 1.055, 2.4) : sg / 12.92;
  sb = sb > 0.04045 ? Math.pow((sb + 0.055) / 1.055, 2.4) : sb / 12.92;

  const x = (sr * 0.4124 + sg * 0.3576 + sb * 0.1805) / 0.95047;
  const y = (sr * 0.2126 + sg * 0.7152 + sb * 0.0722) / 1.0;
  const z = (sr * 0.0193 + sg * 0.1192 + sb * 0.9505) / 1.08883;

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);

  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const DMC_LABS = DMC_COLORS.map((c) => ({
  dmc: c,
  lab: rgbToLab(c.r, c.g, c.b),
}));

function findNearestDmc(r: number, g: number, b: number): DmcColor {
  const [l1, a1, b1] = rgbToLab(r, g, b);
  let best = DMC_LABS[0].dmc;
  let minDist = Infinity;

  for (const item of DMC_LABS) {
    const [l2, a2, b2] = item.lab;
    const dist = (l1 - l2) ** 2 + (a1 - a2) ** 2 + (b1 - b2) ** 2;
    if (dist < minDist) {
      minDist = dist;
      best = item.dmc;
    }
  }
  return best;
}

export function quantizeAndMatchDmc(
  imageData: Uint8ClampedArray,
  pixelCount: number,
  maxColors: number
): StitchPatternResult {
  const pixels: [number, number, number][] = [];
  for (let i = 0; i < pixelCount; i++) {
    const idx = i * 4;
    const a = imageData[idx + 3];
    if (a < 128) {
      pixels.push([255, 255, 255]);
    } else {
      pixels.push([imageData[idx], imageData[idx + 1], imageData[idx + 2]]);
    }
  }

  // k-means法で色数を maxColors 色以内に減色
  const k = Math.min(maxColors, pixels.length);
  const step = Math.max(1, Math.floor(pixels.length / k));
  const centroids: [number, number, number][] = [];
  for (let i = 0; i < k; i++) {
    centroids.push([...pixels[(i * step) % pixels.length]]);
  }

  const assignments = new Int32Array(pixels.length);

  for (let iter = 0; iter < 8; iter++) {
    const sums = Array.from({ length: k }, () => [0, 0, 0, 0]);

    for (let i = 0; i < pixels.length; i++) {
      const [pr, pg, pb] = pixels[i];
      let bestC = 0;
      let bestDist = Infinity;

      for (let c = 0; c < k; c++) {
        const [cr, cg, cb] = centroids[c];
        const d = (pr - cr) ** 2 + (pg - cg) ** 2 + (pb - cb) ** 2;
        if (d < bestDist) {
          bestDist = d;
          bestC = c;
        }
      }
      assignments[i] = bestC;
      sums[bestC][0] += pr;
      sums[bestC][1] += pg;
      sums[bestC][2] += pb;
      sums[bestC][3] += 1;
    }

    for (let c = 0; c < k; c++) {
      const count = sums[c][3];
      if (count > 0) {
        centroids[c] = [
          Math.round(sums[c][0] / count),
          Math.round(sums[c][1] / count),
          Math.round(sums[c][2] / count),
        ];
      }
    }
  }

  // 各グループを代表色から最も近いDMC刺繍糸へ変換
  const centroidDmc = centroids.map(([r, g, b]) => findNearestDmc(r, g, b));
  const cells: DmcColor[] = new Array(pixels.length);
  const countMap = new Map<string, { dmc: DmcColor; count: number }>();

  for (let i = 0; i < pixels.length; i++) {
    const dmc = centroidDmc[assignments[i]];
    cells[i] = dmc;
    const existing = countMap.get(dmc.code);
    if (existing) {
      existing.count += 1;
    } else {
      countMap.set(dmc.code, { dmc, count: 1 });
    }
  }

  const sorted = Array.from(countMap.values()).sort((a, b) => b.count - a.count);
  const summaries: StitchSummary[] = sorted.map((item, index) => ({
    dmc: item.dmc,
    symbol: SYMBOLS[index % SYMBOLS.length],
    count: item.count,
  }));

  return { cells, summaries };
}