/**
 * Karartma motorunun tarayıcı karşılığı (uygulamadaki `redactionEngine.ts`).
 *
 * Kurallar aynıdır: kutunun altındaki piksel opak siyahla DEĞİŞTİRİLİR, dosya
 * sıfırdan JPEG kodlanır, kutular filigranın da üstüne en son çizilir. Hatalı
 * kutu sessizce atlanmaz. Çıktı iki denetimden geçmeden dışarı verilmez:
 * bölüm yapısı temiz mi ve dosya yeniden açıldığında kutuların içi siyah mı.
 *
 * Bu dosya ağa hiçbir istek yapmaz; sayfanın güvenlik kuralı da (CSP
 * `connect-src 'none'`) fetch, XHR, WebSocket ve beacon'ı keser.
 */
import { isExifFree } from '../../belge-temizleyici/src/core/jpegMetadata';
import { computePreviewSize } from '../../belge-temizleyici/src/core/previewScale';
import { TEXT_GRID_MAX_EDGE, rgbaToGray } from '../../belge-temizleyici/src/core/textBlocks';
import {
  WATERMARK_FILL_RGB_ARGB,
  WATERMARK_NOISE_TILE,
  WATERMARK_STROKE_RGB_ARGB,
  computeWatermarkLayout,
  deriveWatermarkRandomization,
  watermarkFontSize,
  watermarkNoiseTexelSize,
} from '../../belge-temizleyici/src/core/watermarkLayout';
import type {
  WatermarkOrigin,
  WatermarkRandomization,
  WatermarkSeed,
} from '../../belge-temizleyici/src/core/watermarkLayout';
import type { PixelRect, PixelSize } from '../../belge-temizleyici/src/types/document';
import { metaveriyiSil } from './jpegTemizle';

/** Uzun kenar sınırı; 4096×4096, iPhone Safari'nin tuval sınırıdır. */
export const EN_UZUN_KENAR = 4096;
const JPEG_KALITESI = 0.88;
/** Bundan büyük görüntü açılmaz (sekmeyi çökertmesin). */
const EN_COK_PIKSEL = 120_000_000;
export const EN_COK_BAYT = 60 * 1024 * 1024;
/** Bellek için denetim bu kadar satırlık şeritlerle yapılır. */
const SERIT = 256;
/**
 * JPEG kutunun kenarında birkaç piksel dalgalanır; denetim en çok bu kadar
 * içeriden bakar. Küçük kutuda pay küçülür, hiçbir kutu atlanmaz.
 */
const JPEG_PAYI = 16;
const JPEG_SIYAH_UST_SINIRI = 40;
/** Kısa kenarı bir JPEG bloğundan (8 px) küçük kutuda dalgalanma ortaya da ulaşır (renkli gürültüde ölçülen ~70). */
const JPEG_BLOGU = 8;
const KUCUK_KUTU_UST_SINIRI = 100;
/** Brave gibi tarayıcılar okunan pikselin son bitini oynatır. */
const TUVAL_SIYAH_UST_SINIRI = 2;

export type HataKodu =
  | 'tur'
  | 'pdf'
  | 'pdfSifreli'
  | 'pdfYuklenemedi'
  | 'heic'
  | 'buyuk'
  | 'acilamadi'
  | 'tuval'
  | 'kutu'
  | 'denetim'
  | 'eski';

export class MotorHatasi extends Error {
  readonly kod: HataKodu;
  constructor(kod: HataKodu, mesaj: string) {
    super(mesaj);
    this.name = 'MotorHatasi';
    this.kod = kod;
  }
}

export interface FiligranGirdisi {
  text: string;
  seed: WatermarkSeed;
}

export function tuvalAc(boyut: PixelSize): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const tuval = document.createElement('canvas');
  tuval.width = boyut.width;
  tuval.height = boyut.height;
  const ctx = tuval.getContext('2d', { alpha: false });
  if (!ctx) throw new MotorHatasi('tuval', 'Tuval açılamadı');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, boyut.width, boyut.height);
  return [tuval, ctx];
}

/** Tuvalin belleğini hemen bırakır (Safari çöp toplayıcıyı bekletir). */
export function tuvaliBirak(tuval: HTMLCanvasElement | null): void {
  if (!tuval) return;
  tuval.width = 0;
  tuval.height = 0;
}

function boyutu(tuval: HTMLCanvasElement): PixelSize {
  return { width: tuval.width, height: tuval.height };
}

function kopyala(kaynak: CanvasImageSource, asil: PixelSize, hedef: PixelSize): HTMLCanvasElement {
  const [tuval, ctx] = tuvalAc(hedef);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(kaynak, 0, 0, asil.width, asil.height, 0, 0, hedef.width, hedef.height);
  return tuval;
}

export function kucult(tuval: HTMLCanvasElement, enUzun: number): HTMLCanvasElement {
  const asil = boyutu(tuval);
  return kopyala(tuval, asil, computePreviewSize(asil, enUzun));
}

/** Blob'u çözer; çekim yönü (EXIF) uygulanmış gelir. */
async function gorseliCoz(blob: Blob): Promise<HTMLImageElement> {
  const adres = URL.createObjectURL(blob);
  try {
    const gorsel = new Image();
    gorsel.decoding = 'async';
    gorsel.src = adres;
    await gorsel.decode();
    return gorsel;
  } finally {
    URL.revokeObjectURL(adres);
  }
}

export function pdfMi(dosya: Blob & { name?: string }): boolean {
  return dosya.type === 'application/pdf' || (dosya.name ?? '').toLowerCase().endsWith('.pdf');
}

/** Kullanıcının seçtiği dosyayı en çok 4096 piksellik, düz bir tuvale açar. */
export async function belgeyiAc(dosya: Blob & { name?: string }): Promise<HTMLCanvasElement> {
  const ad = (dosya.name ?? '').toLowerCase();
  // PDF buraya gelmez, `pdfSecici.ts` açar; gelirse görüntü sanılmasın.
  if (pdfMi(dosya)) throw new MotorHatasi('pdf', 'PDF görüntü olarak açılamaz');
  // SVG bilerek dışarıda: görüntü değil, içinde başka içerik taşıyabilen belgedir.
  const turuVar = dosya.type !== '';
  if (turuVar && (!dosya.type.startsWith('image/') || dosya.type.startsWith('image/svg'))) {
    throw new MotorHatasi('tur', `Desteklenmeyen tür: ${dosya.type}`);
  }
  if (dosya.size > EN_COK_BAYT) throw new MotorHatasi('buyuk', 'Dosya çok büyük');

  let gorsel: HTMLImageElement;
  try {
    gorsel = await gorseliCoz(dosya);
  } catch {
    const heic = /hei[cf]/.test(dosya.type) || /\.hei[cf]$/.test(ad);
    throw new MotorHatasi(heic ? 'heic' : 'acilamadi', 'Görüntü çözülemedi');
  }
  const asil = { width: gorsel.naturalWidth, height: gorsel.naturalHeight };
  if (!(asil.width > 0 && asil.height > 0)) throw new MotorHatasi('acilamadi', 'Boyutu yok');
  if (asil.width * asil.height > EN_COK_PIKSEL) throw new MotorHatasi('buyuk', 'Çok fazla piksel');
  return kopyala(gorsel, asil, computePreviewSize(asil, EN_UZUN_KENAR));
}

function kutuyuDogrula(kutu: PixelRect, { width, height }: PixelSize): void {
  const { x, y, width: w, height: h } = kutu;
  const tam = [x, y, w, h].every((v) => Number.isInteger(v));
  const icinde = x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= width && y + h <= height;
  if (!tam || !icinde) {
    throw new MotorHatasi('kutu', `Geçersiz kutu: ${JSON.stringify(kutu)} (${width}x${height})`);
  }
}

let sonRastgelelik: { seed: WatermarkSeed; deger: WatermarkRandomization } | null = null;

function rastgelelik(seed: WatermarkSeed): WatermarkRandomization {
  if (sonRastgelelik && sonRastgelelik.seed.every((v, i) => v === seed[i])) {
    return sonRastgelelik.deger;
  }
  const deger = deriveWatermarkRandomization(seed);
  sonRastgelelik = { seed, deger };
  return deger;
}

/** Tek renkli, saydamlığı dokudan gelen ve döşenen boya. */
function dokuluBoya(
  ctx: CanvasRenderingContext2D,
  doku: Uint8Array,
  kayma: WatermarkOrigin,
  tane: number,
  renk: number
): CanvasPattern {
  const karo = document.createElement('canvas');
  karo.width = WATERMARK_NOISE_TILE;
  karo.height = WATERMARK_NOISE_TILE;
  const karoCtx = karo.getContext('2d');
  if (!karoCtx) throw new MotorHatasi('tuval', 'Doku tuvali açılamadı');
  const veri = karoCtx.createImageData(WATERMARK_NOISE_TILE, WATERMARK_NOISE_TILE);
  for (let i = 0, p = 0; i < doku.length; i += 1, p += 4) {
    veri.data[p] = (renk >>> 16) & 0xff;
    veri.data[p + 1] = (renk >>> 8) & 0xff;
    veri.data[p + 2] = renk & 0xff;
    veri.data[p + 3] = doku[i];
  }
  karoCtx.putImageData(veri, 0, 0);
  const boya = ctx.createPattern(karo, 'repeat');
  tuvaliBirak(karo);
  if (!boya) throw new MotorHatasi('tuval', 'Doku boyası oluşturulamadı');
  boya.setTransform(new DOMMatrix([tane, 0, 0, tane, -kayma.x * tane, -kayma.y * tane]));
  return boya;
}

function filigranCiz(
  ctx: CanvasRenderingContext2D,
  girdi: FiligranGirdisi,
  boyut: PixelSize
): void {
  const punto = watermarkFontSize(boyut);
  ctx.save();
  try {
    ctx.font = `700 ${punto}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.textBaseline = 'alphabetic';
    const genislik = ctx.measureText(girdi.text).width;
    if (!(genislik > 0)) throw new MotorHatasi('tuval', 'Filigran yazısı ölçülemedi');
    const r = rastgelelik(girdi.seed);
    const duzen = computeWatermarkLayout(boyut, girdi.text, punto, genislik, r.jitter);
    const tane = watermarkNoiseTexelSize(punto);

    ctx.imageSmoothingEnabled = false;
    ctx.lineWidth = Math.max(1.5, Math.round(punto * 0.085));
    ctx.lineJoin = 'round';
    ctx.strokeStyle = dokuluBoya(ctx, r.strokeNoise, r.strokeNoiseOffset, tane, WATERMARK_STROKE_RGB_ARGB);
    ctx.fillStyle = dokuluBoya(ctx, r.fillNoise, r.fillNoiseOffset, tane, WATERMARK_FILL_RGB_ARGB);
    ctx.translate(duzen.centerX, duzen.centerY);
    ctx.rotate((duzen.angleDeg * Math.PI) / 180);
    for (const { x, y } of duzen.origins) {
      ctx.strokeText(girdi.text, x, y);
      ctx.fillText(girdi.text, x, y);
    }
  } finally {
    ctx.restore();
  }
}

/** Kaynağı değiştirmez; kutuları ezilmiş ve (varsa) filigranlı yeni bir tuval verir. */
export function karart(
  kaynak: HTMLCanvasElement,
  kutular: readonly PixelRect[],
  filigran: FiligranGirdisi | null
): HTMLCanvasElement {
  const boyut = boyutu(kaynak);
  for (const kutu of kutular) kutuyuDogrula(kutu, boyut);
  const [tuval, ctx] = tuvalAc(boyut);
  ctx.drawImage(kaynak, 0, 0);
  if (filigran) filigranCiz(ctx, filigran, boyut);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#000';
  for (const k of kutular) ctx.fillRect(k.x, k.y, k.width, k.height);
  return tuval;
}

/** Kutuların içindeki en parlak kanal değeri; her kutunun en az ortasına bakar. */
export function enParlak(
  tuval: HTMLCanvasElement,
  kutular: readonly PixelRect[],
  enCokPay: number
): number {
  const ctx = tuval.getContext('2d', { alpha: false });
  if (!ctx) throw new MotorHatasi('tuval', 'Tuval okunamadı');
  let enYuksek = 0;
  for (const k of kutular) {
    const pay = Math.min(enCokPay, Math.floor((Math.min(k.width, k.height) - 1) / 2));
    const x = k.x + pay;
    const genislik = k.width - pay * 2;
    const alt = k.y + k.height - pay;
    for (let y = k.y + pay; y < alt; y += SERIT) {
      const { data } = ctx.getImageData(x, y, genislik, Math.min(SERIT, alt - y));
      for (let p = 0; p < data.length; p += 4) {
        const v = Math.max(data[p], data[p + 1], data[p + 2]);
        if (v > enYuksek) enYuksek = v;
      }
    }
  }
  return enYuksek;
}

/**
 * Gönderilecek dosyayı üretir. Kapalı başarısızlık: kutulardan birinin içi
 * siyah değilse (ör. tarayıcının parmak izi koruması tuvali bozuyorsa) dosya
 * verilmez.
 */
export async function dosyayiUret(
  kaynak: HTMLCanvasElement,
  kutular: readonly PixelRect[],
  filigran: FiligranGirdisi | null
): Promise<Blob> {
  const boyut = boyutu(kaynak);
  const tuval = karart(kaynak, kutular, filigran);
  try {
    if (enParlak(tuval, kutular, 0) > TUVAL_SIYAH_UST_SINIRI) {
      throw new MotorHatasi('denetim', 'Tuvalde karartılmamış piksel var');
    }
    const ham = await new Promise<Blob | null>((coz) => tuval.toBlob(coz, 'image/jpeg', JPEG_KALITESI));
    if (!ham) throw new MotorHatasi('tuval', 'JPEG kodlanamadı');
    let temiz: Uint8Array<ArrayBuffer>;
    try {
      temiz = metaveriyiSil(new Uint8Array(await ham.arrayBuffer()));
    } catch {
      throw new MotorHatasi('denetim', 'Tarayıcı geçerli bir JPEG üretmedi');
    }
    if (!isExifFree(temiz)) throw new MotorHatasi('denetim', 'Dosyada ek bilgi kaldı');
    const cikti = new Blob([temiz], { type: 'image/jpeg' });

    // Son denetim: gönderilecek dosyanın kendisi yeniden açılıp bakılır.
    const gorsel = await gorseliCoz(cikti);
    if (gorsel.naturalWidth !== boyut.width || gorsel.naturalHeight !== boyut.height) {
      throw new MotorHatasi('denetim', 'Çıktının boyutu değişti');
    }
    const kontrol = kopyala(gorsel, boyut, boyut);
    try {
      const kucukMu = (k: PixelRect) => Math.min(k.width, k.height) < JPEG_BLOGU;
      const buyukler = kutular.filter((k) => !kucukMu(k));
      const kucukler = kutular.filter(kucukMu);
      if (
        enParlak(kontrol, buyukler, JPEG_PAYI) > JPEG_SIYAH_UST_SINIRI ||
        enParlak(kontrol, kucukler, JPEG_PAYI) > KUCUK_KUTU_UST_SINIRI
      ) {
        throw new MotorHatasi('denetim', 'Dosyada karartılmamış alan var');
      }
    } finally {
      tuvaliBirak(kontrol);
    }
    return cikti;
  } finally {
    tuvaliBirak(tuval);
  }
}

/** 5 örnekli Gauss (σ ≈ 0,8): fotoğraf kumu harf sanılmasın. Yerinde değiştirir. */
function yumusat(gri: Uint8Array, { width, height }: PixelSize): void {
  const [a, b, c] = [0.4991, 0.2285, 0.0219];
  const ara = new Float32Array(gri.length);
  for (let y = 0; y < height; y += 1) {
    const s = y * width;
    for (let x = 0; x < width; x += 1) {
      const l1 = s + Math.max(0, x - 1);
      const l2 = s + Math.max(0, x - 2);
      const r1 = s + Math.min(width - 1, x + 1);
      const r2 = s + Math.min(width - 1, x + 2);
      ara[s + x] = gri[s + x] * a + (gri[l1] + gri[r1]) * b + (gri[l2] + gri[r2]) * c;
    }
  }
  for (let y = 0; y < height; y += 1) {
    const s = y * width;
    const u1 = Math.max(0, y - 1) * width;
    const u2 = Math.max(0, y - 2) * width;
    const d1 = Math.min(height - 1, y + 1) * width;
    const d2 = Math.min(height - 1, y + 2) * width;
    for (let x = 0; x < width; x += 1) {
      gri[s + x] = Math.round(
        ara[s + x] * a + (ara[u1 + x] + ara[d1 + x]) * b + (ara[u2 + x] + ara[d2 + x]) * c
      );
    }
  }
}

/** PDF net çizilir ve yazısı küçüktür (6 punto); 1280'lik ızgara satırı yarım bulabiliyor. */
const PDF_IZGARASI = 2000;

/** Yalnız yazı bloğu araması için küçük gri kopya; çıktıya girmez. */
export function yaziIzgarasi(
  kaynak: HTMLCanvasElement,
  pdf = false
): { gray: Uint8Array; size: PixelSize } {
  const kucuk = kucult(kaynak, pdf ? PDF_IZGARASI : TEXT_GRID_MAX_EDGE);
  try {
    const size = boyutu(kucuk);
    const ctx = kucuk.getContext('2d', { alpha: false });
    if (!ctx) throw new MotorHatasi('tuval', 'Tuval okunamadı');
    const { data } = ctx.getImageData(0, 0, size.width, size.height);
    const gray = rgbaToGray(new Uint8Array(data.buffer), size);
    yumusat(gray, size);
    return { gray, size };
  } finally {
    tuvaliBirak(kucuk);
  }
}
