/**
 * Procedural seamless equirectangular planetary texture generator.
 * Uses periodic 3D noise mapped onto a unit cylinder so textures wrap 100%
 * seamlessly around 360 degrees when scrolling horizontally inside 3D-lit spheres.
 * Runs once per browser session and caches data URLs in memory (zero network assets).
 */

export interface PlanetTextureSet {
  earthSurface: string;
  earthClouds: string;
  jupiterSurface: string;
  saturnSurface: string;
  marsSurface: string;
  moonSurface: string;
  neptuneSurface: string;
}

let cachedTextures: PlanetTextureSet | null = null;

function hash3(x: number, y: number, z: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647) + Math.imul(seed, 1274126177);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function fade(t: number): number {
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function valueNoise3(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = fade(x - xi);
  const yf = fade(y - yi);
  const zf = fade(z - zi);

  const n000 = hash3(xi, yi, zi, seed);
  const n100 = hash3(xi + 1, yi, zi, seed);
  const n010 = hash3(xi, yi + 1, zi, seed);
  const n110 = hash3(xi + 1, yi + 1, zi, seed);
  const n001 = hash3(xi, yi, zi + 1, seed);
  const n101 = hash3(xi + 1, yi, zi + 1, seed);
  const n011 = hash3(xi, yi + 1, zi + 1, seed);
  const n111 = hash3(xi + 1, yi + 1, zi + 1, seed);

  const x00 = lerp(n000, n100, xf);
  const x10 = lerp(n010, n110, xf);
  const x01 = lerp(n001, n101, xf);
  const x11 = lerp(n011, n111, xf);

  const y0 = lerp(x00, x10, yf);
  const y1 = lerp(x01, x11, yf);

  return lerp(y0, y1, zf);
}

function fbm3(x: number, y: number, z: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise3(x * freq, y * freq, z * freq, seed + i * 31);
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return sum / norm;
}

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [canvas, ctx];
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function drawSeamlessCraters(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  count: number,
  seed: number,
  darkColor: string,
  highlightColor: string
) {
  const rand = seededRand(seed);
  for (let i = 0; i < count; i++) {
    const cx = rand() * w;
    const cy = 0.12 * h + rand() * 0.76 * h;
    const r = 3 + Math.pow(rand(), 2.2) * 16;
    // Draw wrapped across horizontal seam for seamless spin
    for (const offset of [-w, 0, w]) {
      const x = cx + offset;
      if (x + r < -2 || x - r > w + 2) continue;
      ctx.beginPath();
      ctx.ellipse(x, cy, r, r * 0.85, 0, 0, Math.PI * 2);
      ctx.fillStyle = darkColor;
      ctx.fill();

      ctx.beginPath();
      ctx.ellipse(x + r * 0.18, cy + r * 0.16, r * 0.78, r * 0.66, 0, 0, Math.PI * 2);
      ctx.fillStyle = highlightColor;
      ctx.fill();
    }
  }
}

function buildEarthSurface(): string {
  const w = 384;
  const h = 192;
  const [canvas, ctx] = createCanvas(w, h);
  const img = ctx.createImageData(w, h);
  const d = img.data;

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const lat = (v - 0.5) * Math.PI;
    const absLat = Math.abs(v - 0.5) * 2;
    const polarCap = smoothstep(0.76, 0.9, absLat);
    const ringR = Math.cos(lat) * 2.4;
    const zCoord = Math.sin(lat) * 2.4;

    for (let x = 0; x < w; x++) {
      const u = x / w;
      const theta = u * Math.PI * 2;
      const nx = Math.cos(theta) * ringR;
      const ny = Math.sin(theta) * ringR;

      const elev = fbm3(nx, ny, zCoord, 101, 5);
      const moisture = fbm3(nx * 1.4, ny * 1.4, zCoord * 1.4, 211, 4);

      let r = 0;
      let g = 0;
      let b = 0;

      if (elev < 0.48) {
        // Deep sapphire ocean -> turquoise coastal shelf
        const t = smoothstep(0.26, 0.48, elev);
        r = lerp(8, 22, t);
        g = lerp(38, 118, t);
        b = lerp(110, 198, t);
      } else if (elev < 0.525) {
        // Shallow turquoise / coastal sand transition
        const t = smoothstep(0.48, 0.525, elev);
        r = lerp(28, 194, t);
        g = lerp(146, 178, t);
        b = lerp(196, 126, t);
      } else {
        // Lush emerald continents, golden arid zones, highland peaks
        const landT = smoothstep(0.525, 0.78, elev);
        const desertMix = smoothstep(0.22, 0.44, absLat) * (1 - smoothstep(0.5, 0.74, absLat)) * smoothstep(0.42, 0.65, moisture);
        const lushR = lerp(36, 98, landT);
        const lushG = lerp(128, 146, landT);
        const lushB = lerp(58, 72, landT);
        const aridR = lerp(188, 210, landT);
        const aridG = lerp(156, 172, landT);
        const aridB = lerp(96, 112, landT);
        r = lerp(lushR, aridR, desertMix * 0.72);
        g = lerp(lushG, aridG, desertMix * 0.72);
        b = lerp(lushB, aridB, desertMix * 0.72);

        if (elev > 0.69) {
          const m = smoothstep(0.69, 0.8, elev);
          r = lerp(r, 232, m);
          g = lerp(g, 236, m);
          b = lerp(b, 240, m);
        }
      }

      // Polar ice caps
      const ice = clamp(polarCap + (elev - 0.46) * polarCap * 0.6, 0, 1);
      r = lerp(r, 238, ice * 0.92);
      g = lerp(g, 246, ice * 0.94);
      b = lerp(b, 255, ice * 0.96);

      const idx = (y * w + x) * 4;
      d[idx] = clamp(Math.round(r), 0, 255);
      d[idx + 1] = clamp(Math.round(g), 0, 255);
      d[idx + 2] = clamp(Math.round(b), 0, 255);
      d[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

function buildEarthClouds(): string {
  const w = 384;
  const h = 192;
  const [canvas, ctx] = createCanvas(w, h);
  const img = ctx.createImageData(w, h);
  const d = img.data;

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const lat = (v - 0.5) * Math.PI;
    const ringR = Math.cos(lat) * 3.1;
    const zCoord = Math.sin(lat) * 3.1;
    const swirl = Math.sin(v * Math.PI * 5) * 0.35;

    for (let x = 0; x < w; x++) {
      const u = x / w;
      const theta = u * Math.PI * 2 + swirl;
      const nx = Math.cos(theta) * ringR;
      const ny = Math.sin(theta) * ringR;

      const n = fbm3(nx, ny, zCoord * 1.15, 409, 4);
      const alpha = smoothstep(0.51, 0.72, n) * 215;

      const idx = (y * w + x) * 4;
      d[idx] = 248;
      d[idx + 1] = 252;
      d[idx + 2] = 255;
      d[idx + 3] = clamp(Math.round(alpha), 0, 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

function buildJupiterSurface(): string {
  const w = 384;
  const h = 192;
  const [canvas, ctx] = createCanvas(w, h);
  const img = ctx.createImageData(w, h);
  const d = img.data;

  const palette: Array<[number, number, number]> = [
    [138, 114, 98],
    [228, 210, 184],
    [186, 112, 74],
    [238, 224, 198],
    [164, 92, 62],
    [214, 184, 148],
    [194, 134, 96],
    [236, 220, 194],
    [152, 102, 76],
    [176, 152, 128],
  ];

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const lat = (v - 0.5) * Math.PI;
    const absLat = Math.abs(v - 0.5) * 2;
    const ringR = Math.cos(lat) * 2.2;
    const zCoord = Math.sin(lat) * 2.2;

    for (let x = 0; x < w; x++) {
      const u = x / w;
      const theta = u * Math.PI * 2;
      const nx = Math.cos(theta) * ringR;
      const ny = Math.sin(theta) * ringR;

      const turb = fbm3(nx * 2.0, ny * 2.0, zCoord * 4.5, 503, 4) - 0.5;
      const bandPos = clamp(v * (palette.length - 1) + turb * 1.15, 0, palette.length - 1.001);
      const bi = Math.floor(bandPos);
      const bt = bandPos - bi;

      const c0 = palette[bi];
      const c1 = palette[bi + 1];
      let r = lerp(c0[0], c1[0], bt);
      let g = lerp(c0[1], c1[1], bt);
      let b = lerp(c0[2], c1[2], bt);

      // Subtle fine atmospheric streaks
      const streak = (fbm3(nx * 1.2, ny * 1.2, zCoord * 12, 607, 3) - 0.5) * 28;
      r += streak;
      g += streak * 0.85;
      b += streak * 0.7;

      // Iconic Great Red Spot in southern belt
      const spotDx = Math.sin(((u - 0.34) * Math.PI * 2) / 2);
      const spotDy = (v - 0.63) * 14;
      const spotDist = Math.sqrt(spotDx * spotDx * 14 + spotDy * spotDy);
      if (spotDist < 1.35) {
        const sT = smoothstep(1.35, 0.25, spotDist);
        const swirlHighlight = 0.85 + 0.15 * Math.cos(spotDist * 7);
        r = lerp(r, 198 * swirlHighlight, sT * 0.86);
        g = lerp(g, 88 * swirlHighlight, sT * 0.86);
        b = lerp(b, 56 * swirlHighlight, sT * 0.86);
      }

      // Slightly darker polar haze
      const polar = smoothstep(0.72, 1, absLat);
      r = lerp(r, 118, polar * 0.45);
      g = lerp(g, 112, polar * 0.45);
      b = lerp(b, 108, polar * 0.42);

      const idx = (y * w + x) * 4;
      d[idx] = clamp(Math.round(r), 0, 255);
      d[idx + 1] = clamp(Math.round(g), 0, 255);
      d[idx + 2] = clamp(Math.round(b), 0, 255);
      d[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

function buildSaturnSurface(): string {
  const w = 384;
  const h = 192;
  const [canvas, ctx] = createCanvas(w, h);
  const img = ctx.createImageData(w, h);
  const d = img.data;

  const palette: Array<[number, number, number]> = [
    [164, 156, 134],
    [214, 198, 162],
    [238, 224, 188],
    [206, 182, 140],
    [244, 232, 198],
    [224, 204, 164],
    [194, 174, 136],
    [232, 218, 182],
    [176, 162, 134],
  ];

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const lat = (v - 0.5) * Math.PI;
    const ringR = Math.cos(lat) * 1.8;
    const zCoord = Math.sin(lat) * 1.8;

    for (let x = 0; x < w; x++) {
      const u = x / w;
      const theta = u * Math.PI * 2;
      const nx = Math.cos(theta) * ringR;
      const ny = Math.sin(theta) * ringR;

      const gentle = (fbm3(nx, ny, zCoord * 5, 709, 3) - 0.5) * 0.45;
      const bandPos = clamp(v * (palette.length - 1) + gentle, 0, palette.length - 1.001);
      const bi = Math.floor(bandPos);
      const bt = bandPos - bi;

      const c0 = palette[bi];
      const c1 = palette[bi + 1];
      const fine = (fbm3(nx * 0.8, ny * 0.8, zCoord * 16, 733, 2) - 0.5) * 14;

      const idx = (y * w + x) * 4;
      d[idx] = clamp(Math.round(lerp(c0[0], c1[0], bt) + fine), 0, 255);
      d[idx + 1] = clamp(Math.round(lerp(c0[1], c1[1], bt) + fine * 0.9), 0, 255);
      d[idx + 2] = clamp(Math.round(lerp(c0[2], c1[2], bt) + fine * 0.75), 0, 255);
      d[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

function buildMarsSurface(): string {
  const w = 320;
  const h = 160;
  const [canvas, ctx] = createCanvas(w, h);
  const img = ctx.createImageData(w, h);
  const d = img.data;

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const lat = (v - 0.5) * Math.PI;
    const absLat = Math.abs(v - 0.5) * 2;
    const ringR = Math.cos(lat) * 2.5;
    const zCoord = Math.sin(lat) * 2.5;
    const cap = smoothstep(0.84, 0.95, absLat);

    for (let x = 0; x < w; x++) {
      const u = x / w;
      const theta = u * Math.PI * 2;
      const nx = Math.cos(theta) * ringR;
      const ny = Math.sin(theta) * ringR;

      const hVal = fbm3(nx, ny, zCoord, 811, 5);
      let r = lerp(128, 214, hVal);
      let g = lerp(64, 114, hVal);
      let b = lerp(48, 72, hVal);

      // Subtle polar frost
      r = lerp(r, 236, cap * 0.85);
      g = lerp(g, 224, cap * 0.85);
      b = lerp(b, 218, cap * 0.85);

      const idx = (y * w + x) * 4;
      d[idx] = clamp(Math.round(r), 0, 255);
      d[idx + 1] = clamp(Math.round(g), 0, 255);
      d[idx + 2] = clamp(Math.round(b), 0, 255);
      d[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  drawSeamlessCraters(ctx, w, h, 26, 829, 'rgba(72, 32, 24, 0.32)', 'rgba(226, 148, 108, 0.16)');
  return canvas.toDataURL('image/png');
}

function buildMoonSurface(): string {
  const w = 256;
  const h = 128;
  const [canvas, ctx] = createCanvas(w, h);
  const img = ctx.createImageData(w, h);
  const d = img.data;

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const lat = (v - 0.5) * Math.PI;
    const ringR = Math.cos(lat) * 2.6;
    const zCoord = Math.sin(lat) * 2.6;

    for (let x = 0; x < w; x++) {
      const u = x / w;
      const theta = u * Math.PI * 2;
      const nx = Math.cos(theta) * ringR;
      const ny = Math.sin(theta) * ringR;

      const maria = fbm3(nx, ny, zCoord, 911, 4);
      const base = lerp(128, 218, smoothstep(0.32, 0.72, maria));

      const idx = (y * w + x) * 4;
      d[idx] = clamp(Math.round(base - 2), 0, 255);
      d[idx + 1] = clamp(Math.round(base + 1), 0, 255);
      d[idx + 2] = clamp(Math.round(base + 8), 0, 255);
      d[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  drawSeamlessCraters(ctx, w, h, 38, 941, 'rgba(72, 82, 98, 0.36)', 'rgba(232, 240, 252, 0.24)');
  return canvas.toDataURL('image/png');
}

function buildNeptuneSurface(): string {
  const w = 256;
  const h = 128;
  const [canvas, ctx] = createCanvas(w, h);
  const img = ctx.createImageData(w, h);
  const d = img.data;

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const lat = (v - 0.5) * Math.PI;
    const ringR = Math.cos(lat) * 2.0;
    const zCoord = Math.sin(lat) * 2.0;

    for (let x = 0; x < w; x++) {
      const u = x / w;
      const theta = u * Math.PI * 2;
      const nx = Math.cos(theta) * ringR;
      const ny = Math.sin(theta) * ringR;

      const band = fbm3(nx * 1.1, ny * 1.1, zCoord * 7.5, 997, 4);
      const wisp = smoothstep(0.62, 0.84, fbm3(nx * 1.8, ny * 1.8, zCoord * 10, 1021, 3));

      let r = lerp(22, 48, band);
      let g = lerp(66, 152, band);
      let b = lerp(168, 242, band);

      r = lerp(r, 198, wisp * 0.65);
      g = lerp(g, 242, wisp * 0.65);
      b = lerp(b, 255, wisp * 0.7);

      const idx = (y * w + x) * 4;
      d[idx] = clamp(Math.round(r), 0, 255);
      d[idx + 1] = clamp(Math.round(g), 0, 255);
      d[idx + 2] = clamp(Math.round(b), 0, 255);
      d[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

export function getPlanetTextures(): PlanetTextureSet {
  if (cachedTextures) return cachedTextures;
  cachedTextures = {
    earthSurface: buildEarthSurface(),
    earthClouds: buildEarthClouds(),
    jupiterSurface: buildJupiterSurface(),
    saturnSurface: buildSaturnSurface(),
    marsSurface: buildMarsSurface(),
    moonSurface: buildMoonSurface(),
    neptuneSurface: buildNeptuneSurface(),
  };
  return cachedTextures;
}
