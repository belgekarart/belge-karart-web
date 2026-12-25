/**
 * Yazı bloğu bulucu (saf hesap; Skia'ya ve arayüze bağımlı değil).
 *
 * Yazıyı OKUMAZ: harf ya da rakam tanımaz, hiçbir metin üretmez. Yalnız
 * zemininden ayrılan küçük şekilleri bulur ve yan yana duranları tek bir
 * dikdörtgende toplar. Sonuç yalnız ÖNERİDİR: kullanıcı dokunmadan hiçbir yer
 * karartılmaz, bulunamayan yer elle çizilir.
 *
 * Güvenlik yönü: kararsız kalınan her yerde kutu BÜYÜK tutulur (pay eklenir,
 * dışa yuvarlanır, İ/Ö noktaları kutuya katılır). Yarım kapanan numara, hiç
 * kapanmamış numara kadar tehlikelidir.
 */
import { pixelRectToScreenRect } from './coordinates';
import type { ContainLayout, ScreenPoint } from './coordinates';
import type { PixelRect, PixelSize } from '../types/document';

/** Aramanın yapıldığı küçük kopyanın uzun kenarı. A4'te 10 punto yazının harfi ~11 piksel kalır. */
export const TEXT_GRID_MAX_EDGE = 1280;

/** Yerel ortalamanın hesaplandığı kare hücrenin kenarı (piksel). */
const CELL = 16;
/** Ortalaması bundan çok farklı komşu hücre ayrı zemin sayılır (0-255). */
const NEIGHBOR_RANGE = 60;
const MIN_CONTRAST = 11;
/** Eşik = yerel sapma × bu katsayı (en az, belgenin genel kontrastına bağlı taban). */
const LOCAL_FACTOR = 0.55;
const GLOBAL_FACTOR = 0.7;
/** Düz zemindeki gürültünün kaç katı "zeminden ayrı" sayılır. */
const NOISE_FACTOR = 3;
/** Güçlü yazı kontrastının bu oranından soluk gruplar desen sayılır. */
const FAINT_FACTOR = 0.4;
/** Ters renkteki komşusunun bu oranından soluk kalan kutu yazı değil, onun satır aralığıdır. */
const GAP_FACTOR = 0.6;
/** Çok gürültülü görüntüde (çim, kumaş) boşuna uğraşma: öneri gösterilmez. */
const MAX_COMPONENTS = 30000;
const MAX_GLYPHS = 6000;
/** Bu kadar satırda bir ara verilir; arayüz donmaz. */
const ROWS_PER_STEP = 24;
/** Arama, arayüze sıra vermeden en çok bu kadar sürer (ms). */
const SLICE_MS = 8;

interface Shape {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** Mürekkep pikseli sayısı. */
  area: number;
  /** Yatay koşu sayısı; yazıda satır başına çok, düz çizgide azdır. */
  runs: number;
  /** Piksellerin yerel ortalamaya uzaklıklarının toplamı. */
  contrast: number;
}

interface Group extends Shape {
  count: number;
  /** Harf yüksekliği (gruptaki en yüksek şekil). */
  glyph: number;
  /** 1: koyu yazı, 2: açık yazı. */
  kind: number;
}

function find(parent: number[], index: number): number {
  let i = index;
  while (parent[i] !== i) {
    parent[i] = parent[parent[i]];
    i = parent[i];
  }
  return i;
}

function absorb(target: Shape, other: Shape): void {
  if (other.x0 < target.x0) target.x0 = other.x0;
  if (other.x1 > target.x1) target.x1 = other.x1;
  if (other.y0 < target.y0) target.y0 = other.y0;
  if (other.y1 > target.y1) target.y1 = other.y1;
  target.area += other.area;
  target.runs += other.runs;
  target.contrast += other.contrast;
}

/** RGBA pikselleri griye çevirir (hızlı parlaklık yaklaşımı). */
export function rgbaToGray(rgba: Uint8Array, size: PixelSize): Uint8Array {
  const count = size.width * size.height;
  if (rgba.length < count * 4) {
    throw new RangeError(`Piksel verisi eksik: ${rgba.length} < ${count * 4}`);
  }
  const gray = new Uint8Array(count);
  for (let i = 0, p = 0; i < count; i += 1, p += 4) {
    gray[i] = (rgba[p] + 2 * rgba[p + 1] + rgba[p + 2]) >> 2;
  }
  return gray;
}

/** Aynı satırda yan yana duran harfleri tek grupta toplar. */
function* groupGlyphs(glyphs: Shape[], kind: number): Generator<void, Group[], void> {
  glyphs.sort((a, b) => a.x0 - b.x0);
  const parent = glyphs.map((_, i) => i);
  let tallest = 0;
  for (const g of glyphs) tallest = Math.max(tallest, g.y1 - g.y0 + 1);

  for (let i = 0; i < glyphs.length; i += 1) {
    const a = glyphs[i];
    const ha = a.y1 - a.y0 + 1;
    for (let j = i + 1; j < glyphs.length; j += 1) {
      const b = glyphs[j];
      if (b.x0 - a.x1 > tallest * 1.15) break;
      const hb = b.y1 - b.y0 + 1;
      const high = Math.max(ha, hb);
      const low = Math.min(ha, hb);
      if (b.x0 - a.x1 > high * 1.15 || high > low * 2.6) continue;
      const overlap = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + 1;
      if (overlap > low * 0.5) parent[find(parent, i)] = find(parent, j);
    }
    if (i % 64 === 0) yield;
  }

  const groups = new Map<number, Group>();
  glyphs.forEach((g, i) => {
    const root = find(parent, i);
    const height = g.y1 - g.y0 + 1;
    const group = groups.get(root);
    if (!group) {
      groups.set(root, { ...g, count: 1, glyph: height, kind });
      return;
    }
    absorb(group, g);
    group.count += 1;
    group.glyph = Math.max(group.glyph, height);
  });
  return [...groups.values()];
}

/** Tek parça şekil harf (ya da bulanıkta yapışmış sözcük) olabilir mi? Kart kenarı ve çizgiler elenir. */
function looksLikeGlyph(shape: Shape): boolean {
  const width = shape.x1 - shape.x0 + 1;
  const height = shape.y1 - shape.y0 + 1;
  if (width > height * 26 || shape.area < width * height * 0.12) return false;
  return width <= height * 2.5 || shape.runs / height > (width / height) * 0.6;
}

function looksLikeText(group: Group): boolean {
  const width = group.x1 - group.x0 + 1;
  if (width < group.glyph * 1.3) return false;
  // Harfler birbirinden ayrıysa üç şekil yeter; bulanık fotoğrafta sözcük tek
  // şekle yapışır, o zaman satır başına düşen koşu sayısına bakılır.
  const runsPerRow = group.runs / group.glyph;
  const expected = width / group.glyph;
  return group.count >= 3 ? runsPerRow > expected * 0.5 : runsPerRow > Math.max(1.8, expected * 0.7);
}

/** İ, Ö, Ü noktalarını ve sondaki noktalamayı kutuya katar; zemin desenini katmaz. */
function* attachMarks(groups: Group[], marks: Shape[]): Generator<void, void, void> {
  for (const group of groups) {
    const { x0, x1, y0, y1, glyph } = group;
    const near = glyph * 0.45;
    const minContrast = (group.contrast / group.area) * 0.5;
    for (const m of marks) {
      if (m.x1 < x0 - near || m.x0 > x1 + near || m.y1 < y0 - near || m.y0 > y1 + near) continue;
      if (m.y1 - m.y0 + 1 > glyph * 0.5 || m.x1 - m.x0 + 1 > glyph * 0.9) continue;
      if (m.contrast < m.area * minContrast) continue;
      if (m.x0 < group.x0) group.x0 = m.x0;
      if (m.x1 > group.x1) group.x1 = m.x1;
      if (m.y0 < group.y0) group.y0 = m.y0;
      if (m.y1 > group.y1) group.y1 = m.y1;
    }
    yield;
  }
}

/**
 * Aynı yeri gösteren kutuları teke indirir. Koyu yazıda harf ve satır araları da
 * "açık yazı" gibi görünür; zeminden daha çok ayrılan (gerçek yazı) kutu kalır.
 * Tam iki satırın arasına düşen kutu yazıyla kesişmez; o da komşusuna göre soluksa elenir,
 * yoksa satırı az ıskalayan dokunuş numara yerine boşluğu kapatır.
 * Belgedeki yazıya göre çok soluk kalan desen parçaları da elenir.
 */
function dropDuplicates(groups: Group[]): Group[] {
  const strength = (g: Group) => g.contrast / g.area;
  const ranked = [...groups].sort((a, b) => strength(b) - strength(a));
  if (ranked.length === 0) return [];
  const faint = strength(ranked[Math.floor(ranked.length * 0.25)]) * FAINT_FACTOR;
  const kept: Group[] = [];
  for (const g of ranked) {
    if (strength(g) < faint) break;
    const area = (g.x1 - g.x0 + 1) * (g.y1 - g.y0 + 1);
    const duplicate = kept.some((k) => {
      const w = Math.min(g.x1, k.x1) - Math.max(g.x0, k.x0) + 1;
      const h = Math.min(g.y1, k.y1) - Math.max(g.y0, k.y0) + 1;
      if (w <= 0) return false;
      if (g.kind !== k.kind && h > -k.glyph && strength(g) < strength(k) * GAP_FACTOR) return true;
      if (h <= 0) return false;
      if (g.kind !== k.kind) return w * h > area * 0.05;
      return w * h > Math.min(area, (k.x1 - k.x0 + 1) * (k.y1 - k.y0 + 1)) * 0.5;
    });
    if (!duplicate) kept.push(g);
  }
  return kept;
}

/**
 * Gri görüntüdeki yazı bloklarını adım adım arar. Her `yield` bir ara verme
 * noktasıdır. Dönen dikdörtgenler gri görüntünün piksel uzayındadır (paylı).
 * Girdi hafif yumuşatılmış olmalıdır (`redactionEngine.readTextGrid`).
 */
export function* textBlockSteps(
  gray: Uint8Array,
  size: PixelSize
): Generator<void, PixelRect[], void> {
  const { width, height } = size;
  if (gray.length < width * height) {
    throw new RangeError(`Gri veri eksik: ${gray.length} < ${width * height}`);
  }
  if (width < CELL * 2 || height < CELL * 2) return [];

  // 1) Hücre başına ortalama ve sapma.
  const cols = Math.ceil(width / CELL);
  const rows = Math.ceil(height / CELL);
  const sum = new Float64Array(cols * rows);
  const square = new Float64Array(cols * rows);
  const count = new Float64Array(cols * rows);
  for (let y = 0; y < height; y += 1) {
    const base = Math.floor(y / CELL) * cols;
    // Her ikinci piksel ortalama için yeter; süre yarıya iner.
    for (let x = y & 1, i = y * width + x; x < width; x += 2, i += 2) {
      const v = gray[i];
      const c = base + ((x / CELL) | 0);
      sum[c] += v;
      square[c] += v * v;
      count[c] += 1;
    }
    if (y % (ROWS_PER_STEP * 2) === 0) yield;
  }

  // 2) 3x3 komşuluktan yerel eşikler. Parlaklığı çok farklı komşu (koyu bant,
  //    kart kenarı) katılmaz; yoksa yanındaki yazı yarım çerçevelenir.
  const mean = new Float64Array(cols * rows);
  const deviation = new Float64Array(cols * rows);
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const own = r * cols + c;
      const level = sum[own] / count[own];
      let s = 0;
      let q = 0;
      let n = 0;
      for (let dr = Math.max(0, r - 1); dr <= Math.min(rows - 1, r + 1); dr += 1) {
        for (let dc = Math.max(0, c - 1); dc <= Math.min(cols - 1, c + 1); dc += 1) {
          const k = dr * cols + dc;
          if (Math.abs(sum[k] / count[k] - level) > NEIGHBOR_RANGE) continue;
          s += sum[k];
          q += square[k];
          n += count[k];
        }
      }
      mean[own] = s / n;
      deviation[own] = Math.sqrt(Math.max(0, q / n - mean[own] * mean[own]));
    }
  }
  const ranked = Float64Array.from(deviation).sort();
  const typical = ranked[Math.floor(ranked.length * 0.9)];
  const noise = ranked[Math.floor(ranked.length * 0.2)] * NOISE_FACTOR;
  const floor = Math.max(MIN_CONTRAST, typical * GLOBAL_FACTOR, Math.min(noise, typical * 0.8));
  const darkBelow = new Float64Array(cols * rows);
  const lightAbove = new Float64Array(cols * rows);
  for (let k = 0; k < mean.length; k += 1) {
    const t = Math.max(floor, deviation[k] * LOCAL_FACTOR);
    darkBelow[k] = mean[k] - t;
    lightAbove[k] = mean[k] + t;
  }
  yield;

  // 3) Zeminden ayrılan pikselleri satır koşuları halinde birleştir.
  //    Koyu yazı (1) ve açık yazı (2) ayrı şekillerdir.
  const shapes: Shape[] = [];
  const polarity: number[] = [];
  const parent: number[] = [];
  let previous: number[] = [];
  let current: number[] = [];
  for (let y = 0; y < height; y += 1) {
    const base = Math.floor(y / CELL) * cols;
    let cursor = 0;
    let state = 0;
    let start = 0;
    let distance = 0;
    current = [];
    for (let x = 0, i = y * width; x <= width; x += 1, i += 1) {
      let next = 0;
      let away = 0;
      if (x < width) {
        const c = base + ((x / CELL) | 0);
        const v = gray[i];
        if (v < darkBelow[c]) {
          next = 1;
          away = mean[c] - v;
        } else if (v > lightAbove[c]) {
          next = 2;
          away = v - mean[c];
        }
      }
      if (next === state) {
        distance += away;
        continue;
      }
      if (state !== 0) {
        const id = shapes.length;
        const end = x - 1;
        shapes.push({ x0: start, x1: end, y0: y, y1: y, area: end - start + 1, runs: 1, contrast: distance });
        polarity.push(state);
        parent.push(id);
        // Üst satırdaki değen (çapraz dahil) aynı türden koşularla birleş.
        while (cursor < previous.length && previous[cursor + 1] < start - 1) cursor += 3;
        for (let p = cursor; p < previous.length && previous[p] <= end + 1; p += 3) {
          const other = previous[p + 2];
          if (polarity[other] === state) parent[find(parent, id)] = find(parent, other);
        }
        current.push(start, end, id);
      }
      state = next;
      start = x;
      distance = away;
    }
    previous = current;
    if (shapes.length > MAX_COMPONENTS * 8) return [];
    if (y % ROWS_PER_STEP === 0) yield;
  }

  const merged = new Map<number, number>();
  const byPolarity: { glyphs: Shape[]; marks: Shape[] }[] = [
    { glyphs: [], marks: [] },
    { glyphs: [], marks: [] },
  ];
  for (let i = 0; i < shapes.length; i += 1) {
    const root = find(parent, i);
    if (root !== i) absorb(shapes[root], shapes[i]);
    else merged.set(i, polarity[i]);
    if (i % 8192 === 0) yield;
  }
  if (merged.size > MAX_COMPONENTS) return [];

  // 4) Harf boyutundaki şekilleri ayır.
  const longest = Math.max(width, height);
  const minGlyph = Math.max(6, longest * 0.0045);
  const maxGlyph = longest * 0.075;
  for (const [i, kind] of merged) {
    const s = shapes[i];
    if (s.area < 3) continue;
    const h = s.y1 - s.y0 + 1;
    const bucket = byPolarity[kind - 1];
    if (h >= minGlyph && h <= maxGlyph && looksLikeGlyph(s)) bucket.glyphs.push(s);
    else if (h < maxGlyph / 2 && s.x1 - s.x0 < maxGlyph) bucket.marks.push(s);
  }
  yield;

  // 5) Grupla, yazıya benzemeyeni ele, küçük parçaları kat, çakışanı teke indir.
  let groups: Group[] = [];
  for (let k = 0; k < byPolarity.length; k += 1) {
    const { glyphs, marks } = byPolarity[k];
    if (glyphs.length > MAX_GLYPHS) continue;
    const found = (yield* groupGlyphs(glyphs, k + 1)).filter(looksLikeText);
    yield* attachMarks(found, marks);
    groups = groups.concat(found);
    yield;
  }

  return dropDuplicates(groups)
    .map((g) => {
      const pad = Math.max(2, Math.round(g.glyph * 0.22));
      const x = Math.max(0, g.x0 - pad);
      const y = Math.max(0, g.y0 - pad);
      return {
        x,
        y,
        width: Math.min(width, g.x1 + 1 + pad) - x,
        height: Math.min(height, g.y1 + 1 + pad) - y,
      };
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

/**
 * Arayüzü dondurmadan arar: kısa dilimler halinde çalışır, aralarda sıra verir.
 * `isCancelled` doğru dönerse bırakır ve `null` verir.
 */
export async function searchTextBlocks(
  gray: Uint8Array,
  size: PixelSize,
  isCancelled: () => boolean
): Promise<PixelRect[] | null> {
  const steps = textBlockSteps(gray, size);
  let sliceStart = Date.now();
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    if (Date.now() - sliceStart < SLICE_MS) continue;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    if (isCancelled()) return null;
    sliceStart = Date.now();
  }
}

/** Tek seferde (ara vermeden) arar. */
export function findTextBlocks(gray: Uint8Array, size: PixelSize): PixelRect[] {
  const steps = textBlockSteps(gray, size);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/**
 * Küçük kopyada bulunan bloğu tam çözünürlük pikseline çevirir. DIŞA yuvarlar
 * ve görüntü sınırına kırpar: ekranda çerçevelenen her piksel çıktıda da kapanır.
 */
export function scaleBlockToSource(block: PixelRect, grid: PixelSize, source: PixelSize): PixelRect {
  const sx = source.width / grid.width;
  const sy = source.height / grid.height;
  const x = Math.max(0, Math.floor(block.x * sx));
  const y = Math.max(0, Math.floor(block.y * sy));
  return {
    x,
    y,
    width: Math.min(source.width, Math.ceil((block.x + block.width) * sx)) - x,
    height: Math.min(source.height, Math.ceil((block.y + block.height) * sy)) - y,
  };
}

function contains(outer: PixelRect, inner: PixelRect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

/** Tamamı zaten karartılmış blokları listeden düşer (Geri Al'dan sonra yeniden görünürler). */
export function openBlocks(blocks: readonly PixelRect[], boxes: readonly PixelRect[]): PixelRect[] {
  return blocks.filter((block) => !boxes.some((box) => contains(box, block)));
}

/**
 * Dokunulan bloğu bulur: noktayı içeren en küçük blok, yoksa `hitSlopDp`
 * içindeki en yakın blok. Sık satırlı belgede komşu satır seçilmesin diye
 * uzaklığa bakılır.
 */
export function findBlockAtPoint(
  point: ScreenPoint,
  blocks: readonly PixelRect[],
  layout: ContainLayout,
  hitSlopDp: number = 12
): PixelRect | null {
  let best: PixelRect | null = null;
  let bestDistance = Infinity;
  let bestArea = Infinity;
  for (const block of blocks) {
    const r = pixelRectToScreenRect(block, layout);
    const dx = Math.max(r.x - point.x, 0, point.x - (r.x + r.width));
    const dy = Math.max(r.y - point.y, 0, point.y - (r.y + r.height));
    const distance = Math.hypot(dx, dy);
    const area = r.width * r.height;
    if (distance > hitSlopDp) continue;
    if (distance < bestDistance || (distance === bestDistance && area < bestArea)) {
      best = block;
      bestDistance = distance;
      bestArea = area;
    }
  }
  return best;
}
