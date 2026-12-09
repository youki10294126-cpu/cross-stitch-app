import { DMC_COLORS } from '../data/dmcColors';
import type { DmcColor } from '../data/dmcColors';

export type BackgroundMode = 'transparent' | 'transparentAndWhite' | 'stitch';

export interface StitchSummary {
  dmc: DmcColor;
  symbol: string;
  count: number;
}

const SYMBOLS = [
  '●', '▲', '■', '◆', '★', '✕', '＋', '○', '△', '□',
  '◇', '☆', '◎', '▽', '▼', '♠', '♣', '♥', '♦', '♪',
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K',
  'L', 'M', 'N', 'P', 'R', 'S', 'T', 'W', 'X', 'Y',
  'Z', '1', '2', '3', '4', '5', '6', '7', '8', '9',
];

export async function loadFullDmcPalette(): Promise<number> {
  try {
    const res = await fetch(
      'https://cdn.jsdelivr.net/gh/makebead/craft-color-codes@main/data/json/dmc-floss.json'
    );
    if (!res.ok) return DMC_COLORS.length;
    const json = (await res.json()) as {
      colors?: Array<{ code: string; name: string; rgb: [number, number, number] }>;
    };
    if (!json.colors || json.colors.length === 0) return DMC_COLORS.length;
    const loaded: DmcColor[] = json.colors.map((c) => ({
      code: String(c.code),
      name: c.name,
      r: c.rgb[0],
      g: c.rgb[1],
      b: c.rgb[2],
    }));
    DMC_COLORS.splice(0, DMC_COLORS.length, ...loaded);
    return DMC_COLORS.length;
  } catch {
    return DMC_COLORS.length;
  }
}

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

function labDistSq(a: [number, number, number], b: [number, number, number]): number {
  const dl = a[0] - b[0];
  const da = a[1] - b[1];
  const db = a[2] - b[2];
  return dl * dl + da * da + db * db;
}

function findClosestInPalette(
  r: number,
  g: number,
  b: number,
  palette: DmcColor[],
  paletteLabs: [number, number, number][]
): DmcColor {
  const target = rgbToLab(r, g, b);
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const d = labDistSq(target, paletteLabs[i]);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return palette[bestIdx];
}

export function quantizeAndMatchDmc(
  pixels: Uint8ClampedArray,
  maxColors: number,
  palette: DmcColor[],
  bgMode: BackgroundMode
): { cells: (DmcColor | null)[]; summaries: StitchSummary[] } {
  const totalPixels = Math.floor(pixels.length / 4);
  const isExcluded: boolean[] = new Array(totalPixels).fill(false);
  const activeIndices: number[] = [];

  for (let i = 0; i < totalPixels; i++) {
    const r = pixels[i * 4];
    const g = pixels[i * 4 + 1];
    const b = pixels[i * 4 + 2];
    const a = pixels[i * 4 + 3];

    if (bgMode === 'transparent' && a < 128) {
      isExcluded[i] = true;
    } else if (
      bgMode === 'transparentAndWhite' &&
      (a < 128 || (r >= 242 && g >= 242 && b >= 242))
    ) {
      isExcluded[i] = true;
    } else {
      activeIndices.push(i);
    }
  }

  if (activeIndices.length === 0 || palette.length === 0) {
    return {
      cells: new Array(totalPixels).fill(null),
      summaries: [],
    };
  }

  const k = Math.min(maxColors, activeIndices.length);
  const centroids: [number, number, number][] = [];
  const step = Math.max(1, Math.floor(activeIndices.length / k));
  for (let i = 0; i < k; i++) {
    const idx = activeIndices[Math.min(i * step, activeIndices.length - 1)];
    centroids.push([pixels[idx * 4], pixels[idx * 4 + 1], pixels[idx * 4 + 2]]);
  }

  const assignments = new Int32Array(activeIndices.length);
  for (let iter = 0; iter < 8; iter++) {
    const sums = Array.from({ length: k }, () => [0, 0, 0, 0]);
    for (let j = 0; j < activeIndices.length; j++) {
      const idx = activeIndices[j];
      const r = pixels[idx * 4];
      const g = pixels[idx * 4 + 1];
      const b = pixels[idx * 4 + 2];

      let best = 0;
      let bestDist = Infinity;
      for (let c = 0; c < k; c++) {
        const dr = r - centroids[c][0];
        const dg = g - centroids[c][1];
        const db = b - centroids[c][2];
        const d = dr * dr + dg * dg + db * db;
        if (d < bestDist) {
          bestDist = d;
          best = c;
        }
      }
      assignments[j] = best;
      sums[best][0] += r;
      sums[best][1] += g;
      sums[best][2] += b;
      sums[best][3] += 1;
    }

    for (let c = 0; c < k; c++) {
      if (sums[c][3] > 0) {
        centroids[c][0] = sums[c][0] / sums[c][3];
        centroids[c][1] = sums[c][1] / sums[c][3];
        centroids[c][2] = sums[c][2] / sums[c][3];
      }
    }
  }

  const paletteLabs = palette.map((p) => rgbToLab(p.r, p.g, p.b));
  const centroidThreads = centroids.map((c) =>
    findClosestInPalette(c[0], c[1], c[2], palette, paletteLabs)
  );

  const cells: (DmcColor | null)[] = new Array(totalPixels).fill(null);
  for (let j = 0; j < activeIndices.length; j++) {
    cells[activeIndices[j]] = centroidThreads[assignments[j]];
  }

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
  const summaries: StitchSummary[] = sorted.map((item, idx) => ({
    dmc: item.dmc,
    symbol: SYMBOLS[idx % SYMBOLS.length],
    count: item.count,
  }));

  return { cells, summaries };
}