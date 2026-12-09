import { DMC_COLORS, type DmcColor } from '../data/dmcColors';

export type BackgroundMode = 'stitch' | 'transparent' | 'transparentAndWhite';

export interface StitchSummary {
  dmc: DmcColor;
  symbol: string;
  count: number;
}

export interface StitchPatternResult {
  cells: (DmcColor | null)[];
  summaries: StitchSummary[];
}

const SYMBOLS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdefghijklmnopqrstuvwxyz★▲●■◆▼';
const FULL_DMC_URL =
  'https://cdn.jsdelivr.net/gh/makebead/craft-color-codes@main/data/json/dmc-floss.json';

let activePalette: DmcColor[] = DMC_COLORS;
let activeLabs: { dmc: DmcColor; lab: [number, number, number] }[] = [];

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
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

function rebuildLabCache(palette: DmcColor[]) {
  activePalette = palette;
  activeLabs = palette.map((c) => ({
    dmc: c,
    lab: rgbToLab(c.r, c.g, c.b),
  }));
}

rebuildLabCache(DMC_COLORS);

export async function loadFullDmcPalette(): Promise<number> {
  try {
    const res = await fetch(FULL_DMC_URL);
    if (!res.ok) return activePalette.length;
    const data = (await res.json()) as {
      colors?: { code: string; name: string; rgb: [number, number, number] }[];
    };
    if (Array.isArray(data.colors) && data.colors.length > 0) {
      const fullColors: DmcColor[] = data.colors.map((c) => ({
        code: c.code,
        name: c.name,
        r: c.rgb[0],
        g: c.rgb[1],
        b: c.rgb[2],
      }));
      rebuildLabCache(fullColors);
    }
  } catch {
    // オフライン時は内蔵63色を使用
  }
  return activePalette.length;
}

export function getActiveDmcPalette(): DmcColor[] {
  return activePalette;
}

function findNearestDmc(r: number, g: number, b: number): DmcColor {
  const [l1, a1, b1] = rgbToLab(r, g, b);
  let best = activeLabs[0].dmc;
  let minDist = Infinity;

  for (const item of activeLabs) {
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
  maxColors: number,
  bgMode: BackgroundMode
): StitchPatternResult {
  const activeIndices: number[] = [];
  const activePixels: [number, number, number][] = [];
  const cells: (DmcColor | null)[] = new Array(pixelCount).fill(null);

  for (let i = 0; i < pixelCount; i++) {
    const idx = i * 4;
    const r = imageData[idx];
    const g = imageData[idx + 1];
    const b = imageData[idx + 2];
    const a = imageData[idx + 3];

    const isTransparent = a < 128;
    const isNearWhite = r >= 245 && g >= 245 && b >= 245;

    if (bgMode === 'transparent' && isTransparent) continue;
    if (bgMode === 'transparentAndWhite' && (isTransparent || isNearWhite)) continue;

    activeIndices.push(i);
    activePixels.push(isTransparent ? [255, 255, 255] : [r, g, b]);
  }

  if (activePixels.length === 0) {
    return { cells, summaries: [] };
  }

  const k = Math.min(maxColors, activePixels.length);
  const step = Math.max(1, Math.floor(activePixels.length / k));
  const centroids: [number, number, number][] = [];
  for (let i = 0; i < k; i++) {
    centroids.push([...activePixels[(i * step) % activePixels.length]]);
  }

  const assignments = new Int32Array(activePixels.length);

  for (let iter = 0; iter < 8; iter++) {
    const sums = Array.from({ length: k }, () => [0, 0, 0, 0]);

    for (let i = 0; i < activePixels.length; i++) {
      const [pr, pg, pb] = activePixels[i];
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

  const centroidDmc = centroids.map(([r, g, b]) => findNearestDmc(r, g, b));
  const countMap = new Map<string, { dmc: DmcColor; count: number }>();

  for (let i = 0; i < activePixels.length; i++) {
    const dmc = centroidDmc[assignments[i]];
    cells[activeIndices[i]] = dmc;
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