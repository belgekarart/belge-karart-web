/**
 * Bağlam filigranının metni ve yerleşimi (saf hesap, Skia'ya bağımlı değil).
 *
 * Filigran tüm görüntüye çapraz ve tekrarlı döşenir; böylece belgenin bir
 * parçası kırpılıp başka amaçla kullanılsa da metin üzerinde kalır.
 *
 * Çizim (redactionEngine): tuval görüntü merkezine taşınır, `angleDeg` kadar
 * döndürülür ve metin her `origins` noktasına (taban çizgisinin sol başı)
 * yazılır. Döndürülmüş çerçevede görüntünün köşegeni kadar bir kare
 * döşendiği için açı ne olursa olsun görüntünün her yeri kaplanır.
 *
 * Rastgelelik: her belge için gizli bir tohumdan (`WatermarkSeed`) açıya ±5°
 * oynama, ızgaraya kayma ve piksel başına saydamlık gürültüsü türetilir;
 * gürültünün bir kısmı tam opaktır (altındaki piksel hiç kalmaz). Filigran
 * yine de yarı saydamdır: silinmesi zorlaşır ve iz bırakır, imkânsız olmaz.
 */
import type { PixelSize, Watermark, WatermarkPreset } from '../types/document';

export const WATERMARK_PRESET_LABELS: Readonly<Record<WatermarkPreset, string>> = {
  'real-estate': 'Kira / Emlak',
  'car-rental': 'Araç Kiralama',
  'payment-proof': 'Ödeme Kanıtı',
  verification: 'Doğrulama',
};

export const CUSTOM_TEXT_MAX_LENGTH = 40;
export const WATERMARK_ANGLE_DEG = -30;
/** Belge başına açı oynaması: -30° ± bu değer. */
export const WATERMARK_ANGLE_JITTER_DEG = 5;
/**
 * Renkler opak verilir; saydamlığı piksel başına gürültü dokusu belirler.
 * Karbon siyah dolgu açık belgelerde, beyaz ters kontur koyu mod dekont ve
 * gri hologramda okunurluk sağlar.
 */
export const WATERMARK_FILL_RGB_ARGB = 0xff141517;
export const WATERMARK_STROKE_RGB_ARGB = 0xffffffff;
/** Gürültü dokusunun kenarı (texel); doku döşenerek tekrarlanır. */
export const WATERMARK_NOISE_TILE = 1024;
/** Texel'lerin bu oranı tam opaktır (altındaki piksel çıktıda hiç kalmaz). */
export const WATERMARK_NOISE_OPAQUE_SHARE = 0.12;
/** Kalan texel'lerin saydamlığı bu aralıkta düzgün dağılır (ortalama ~%35). */
export const WATERMARK_NOISE_ALPHA_MIN = 0.08;
export const WATERMARK_NOISE_ALPHA_MAX = 0.44;

/** Belge başına gizli tohum: dört adet 32 bit işaretsiz tamsayı. */
export type WatermarkSeed = readonly [number, number, number, number];

/** Döşemeye uygulanan belge başına oynama. Kaymalar adımın kesri: [-0.5, 0.5]. */
export interface WatermarkJitter {
  angleOffsetDeg: number;
  phaseX: number;
  phaseY: number;
}

export const NO_WATERMARK_JITTER: WatermarkJitter = { angleOffsetDeg: 0, phaseX: 0, phaseY: 0 };

/** Tohumdan türeyen her şey: yerleşim oynaması ve iki gürültü dokusu (A8, satır satır). */
export interface WatermarkRandomization {
  jitter: WatermarkJitter;
  fillNoise: Uint8Array;
  strokeNoise: Uint8Array;
  /** Dokuların döşemedeki başlangıç kayması (texel). */
  fillNoiseOffset: WatermarkOrigin;
  strokeNoiseOffset: WatermarkOrigin;
}

export interface WatermarkOrigin {
  x: number;
  y: number;
}

export interface WatermarkLayout {
  text: string;
  fontSize: number;
  angleDeg: number;
  /** Döndürme merkezi: görüntü merkezi (ham piksel). */
  centerX: number;
  centerY: number;
  /** Döndürülmüş çerçevede, merkeze göre metin taban çizgisi başlangıçları. */
  origins: WatermarkOrigin[];
  rowStep: number;
  colStep: number;
}

/** Satır sonu ve kontrol karakterlerini atar, boşlukları sadeleştirir, uzunluğu sınırlar. */
export function sanitizeCustomText(raw: string): string {
  // Satır ayırıcıları (U+2028/U+2029) bir sonraki \s+ adımı boşluğa çevirir.
  const flattened = raw.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
  const collapsed = flattened.replace(/\s+/g, ' ').trim();
  // Array.from: emoji gibi iki parçalı karakterler ortadan bölünmesin.
  return Array.from(collapsed).slice(0, CUSTOM_TEXT_MAX_LENGTH).join('').trim();
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Örnek: 02.12.2026 (yerel saat; Intl'e bağımlı değil). */
export function formatWatermarkDate(date: Date): string {
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
}

/** Filigran metni; filigran yoksa ya da özel metin boşsa `null`. */
export function buildWatermarkText(watermark: Watermark, date: Date): string | null {
  const stamp = formatWatermarkDate(date);
  switch (watermark.kind) {
    case 'none':
      return null;
    case 'preset':
      return `${WATERMARK_PRESET_LABELS[watermark.preset]} için · ${stamp}`;
    case 'custom': {
      const text = sanitizeCustomText(watermark.text);
      return text ? `${text} · ${stamp}` : null;
    }
  }
}

/** Yazı boyutu (ham piksel): kısa kenarın %4'ü, 12–144 aralığında. */
export function watermarkFontSize(image: PixelSize): number {
  const size = Math.min(image.width, image.height) * 0.04;
  return Math.round(Math.min(Math.max(size, 12), 144));
}

function assertPositive(value: number, label: string): void {
  if (!(Number.isFinite(value) && value > 0)) {
    throw new RangeError(`${label} geçersiz: ${value}`);
  }
}

/**
 * Döşeme yerleşimini hesaplar. `textWidth`, metnin `fontSize` boyutundaki
 * genişliğidir (çizimi yapan taraf yazı tipiyle ölçer).
 */
export function computeWatermarkLayout(
  image: PixelSize,
  text: string,
  fontSize: number,
  textWidth: number,
  jitter: WatermarkJitter = NO_WATERMARK_JITTER
): WatermarkLayout {
  assertPositive(image.width, 'Görüntü genişliği');
  assertPositive(image.height, 'Görüntü yüksekliği');
  assertPositive(fontSize, 'Yazı boyutu');
  assertPositive(textWidth, 'Metin genişliği');
  const { angleOffsetDeg, phaseX, phaseY } = jitter;
  if (
    !(Math.abs(angleOffsetDeg) <= WATERMARK_ANGLE_JITTER_DEG) ||
    !(Math.abs(phaseX) <= 0.5) ||
    !(Math.abs(phaseY) <= 0.5)
  ) {
    throw new RangeError(`Filigran oynaması geçersiz: ${JSON.stringify(jitter)}`);
  }

  const half = Math.hypot(image.width, image.height) / 2;
  const rowStep = fontSize * 4.4;
  const colStep = textWidth + fontSize * 3.4;
  // +1 adım pay: yarım adıma kadar kayma da kaplamayı bozmaz.
  const rowCount = Math.ceil(half / rowStep) + 1;
  const colCount = Math.ceil(half / colStep) + 1;
  const offsetX = phaseX * colStep;
  const offsetY = phaseY * rowStep;

  const origins: WatermarkOrigin[] = [];
  for (let row = -rowCount; row <= rowCount; row += 1) {
    // Tuğla düzeni: tek satırlar yarım adım kayar.
    const shift = Math.abs(row) % 2 === 1 ? colStep / 2 : 0;
    // Metin ortası ızgara noktasına gelsin; taban çizgisi satırın yarım yazı altında.
    const y = row * rowStep + fontSize / 2 + offsetY;
    for (let col = -colCount; col <= colCount; col += 1) {
      origins.push({ x: col * colStep + shift - textWidth / 2 + offsetX, y });
    }
  }

  return {
    text,
    fontSize,
    angleDeg: WATERMARK_ANGLE_DEG + angleOffsetDeg,
    centerX: image.width / 2,
    centerY: image.height / 2,
    origins,
    rowStep,
    colStep,
  };
}

/** Gürültü texel'inin kenarı (ham piksel): yazı büyüdükçe tane de büyür, JPEG'de kaybolmaz. */
export function watermarkNoiseTexelSize(fontSize: number): number {
  return Math.max(1, Math.round(fontSize / 64));
}

/**
 * Yeni bir gizli tohum. Varsa işletim sisteminin rastgele kaynağını, yoksa
 * Math.random'u kullanır; tohum hiçbir yere yazılmaz.
 */
export function randomWatermarkSeed(): WatermarkSeed {
  const words = new Uint32Array(4);
  const cryptoApi = (globalThis as { crypto?: { getRandomValues?: (array: Uint32Array) => unknown } })
    .crypto;
  if (typeof cryptoApi?.getRandomValues === 'function') {
    cryptoApi.getRandomValues(words);
  } else {
    for (let i = 0; i < words.length; i += 1) words[i] = Math.floor(Math.random() * 0x100000000);
  }
  return [words[0], words[1], words[2], words[3]];
}

/** 16 bitlik rastgele değer → texel saydamlığı (0–255). Bir kez hesaplanır. */
let noiseAlphaTable: Uint8Array | null = null;

function getNoiseAlphaTable(): Uint8Array {
  if (noiseAlphaTable) return noiseAlphaTable;
  const table = new Uint8Array(0x10000);
  const span = WATERMARK_NOISE_ALPHA_MAX - WATERMARK_NOISE_ALPHA_MIN;
  for (let v = 0; v < table.length; v += 1) {
    const u = v / 0x10000;
    table[v] =
      u < WATERMARK_NOISE_OPAQUE_SHARE
        ? 255
        : Math.round(
            255 *
              (WATERMARK_NOISE_ALPHA_MIN +
                (span * (u - WATERMARK_NOISE_OPAQUE_SHARE)) / (1 - WATERMARK_NOISE_OPAQUE_SHARE))
          );
  }
  noiseAlphaTable = table;
  return table;
}

/**
 * sfc32 sözde rastgele üreteci (128 bit durum; kriptografik değil, tohum
 * gizli kaldığı sürece yeterli). Durum `state` içinde yerinde ilerler.
 */
function sfc32Next(state: Uint32Array): number {
  const a = state[0] | 0;
  const b = state[1] | 0;
  const c = state[2] | 0;
  const d = state[3] | 0;
  const t = (((a + b) | 0) + d) | 0;
  state[3] = (d + 1) | 0;
  state[0] = b ^ (b >>> 9);
  state[1] = (c + (c << 3)) | 0;
  state[2] = (((c << 21) | (c >>> 11)) + t) | 0;
  return t >>> 0;
}

function fillNoiseTile(state: Uint32Array, out: Uint8Array): void {
  const table = getNoiseAlphaTable();
  // Sıcak döngü: her 32 bit iki texel verir.
  for (let i = 0; i < out.length; i += 2) {
    const r = sfc32Next(state);
    out[i] = table[r & 0xffff];
    if (i + 1 < out.length) out[i + 1] = table[r >>> 16];
  }
}

function assertSeed(seed: WatermarkSeed): void {
  const valid =
    seed.length === 4 && seed.every((v) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff);
  if (!valid) throw new RangeError('Filigran tohumu geçersiz');
}

/** Tohumdan yerleşim oynamasını ve gürültü dokularını türetir (aynı tohum → aynı sonuç). */
export function deriveWatermarkRandomization(
  seed: WatermarkSeed,
  tileSize: number = WATERMARK_NOISE_TILE
): WatermarkRandomization {
  assertSeed(seed);
  if (!(Number.isInteger(tileSize) && tileSize > 0)) {
    throw new RangeError(`Gürültü dokusu boyutu geçersiz: ${tileSize}`);
  }
  const state = Uint32Array.from(seed);
  // Birbirine yakın tohumların ilk çıktıları benzeşmesin.
  for (let i = 0; i < 15; i += 1) sfc32Next(state);
  const unit = (): number => sfc32Next(state) / 0x100000000;

  const jitter: WatermarkJitter = {
    angleOffsetDeg: (unit() * 2 - 1) * WATERMARK_ANGLE_JITTER_DEG,
    phaseX: unit() - 0.5,
    phaseY: unit() - 0.5,
  };
  const fillNoiseOffset = { x: Math.floor(unit() * tileSize), y: Math.floor(unit() * tileSize) };
  const strokeNoiseOffset = { x: Math.floor(unit() * tileSize), y: Math.floor(unit() * tileSize) };
  const fillNoise = new Uint8Array(tileSize * tileSize);
  const strokeNoise = new Uint8Array(tileSize * tileSize);
  fillNoiseTile(state, fillNoise);
  fillNoiseTile(state, strokeNoise);
  return { jitter, fillNoise, strokeNoise, fillNoiseOffset, strokeNoiseOffset };
}
