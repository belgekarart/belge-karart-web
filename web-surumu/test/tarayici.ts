/**
 * Motorun gerçek tarayıcıdaki sınaması: `node build.mjs --tarayici`, sonra
 * `node sunucu.mjs .tarayici`. Sonuçlar sayfaya ve `window.sonuclar`a yazılır.
 */
import { readJpegStructure } from '../../belge-temizleyici/src/core/jpegMetadata';
import { randomWatermarkSeed } from '../../belge-temizleyici/src/core/watermarkLayout';
import { MotorHatasi, belgeyiAc, dosyayiUret, enParlak, karart, tuvalAc } from '../kaynak/motor';

const sonuclar: { ad: string; gecti: boolean; ayrinti: string }[] = [];
async function sina(ad: string, is: () => Promise<string | void> | string | void): Promise<void> {
  try {
    sonuclar.push({ ad, gecti: true, ayrinti: (await is()) ?? '' });
  } catch (hata) {
    sonuclar.push({ ad, gecti: false, ayrinti: String(hata) });
  }
}
function dogru(kosul: boolean, mesaj: string): void {
  if (!kosul) throw new Error(mesaj);
}

/** Beyaz ağırlıklı, sert gürültü: karartılmamış tek piksel bile göze batar. */
function gurultu(width: number, height: number, renkli = false): HTMLCanvasElement {
  const [t, ctx] = tuvalAc({ width, height });
  const v = ctx.createImageData(width, height);
  for (let i = 0; i < v.data.length; i += 4) {
    const p = () => (Math.random() < 0.5 ? 255 : 120);
    const gri = p();
    v.data.set(renkli ? [p(), p(), p(), 255] : [gri, gri, gri, 255], i);
  }
  ctx.putImageData(v, 0, 0);
  return t;
}
const pikseller = (t: HTMLCanvasElement) =>
  t.getContext('2d', { alpha: false })!.getImageData(0, 0, t.width, t.height).data;
const filigran = () => ({ text: 'Ahmet Bey’e kira için · 25.12.2026', seed: randomWatermarkSeed() });

async function hepsi(): Promise<void> {
  await sina('Kutunun içi tam siyah, dışındaki tek piksel değişmez', () => {
    const kaynak = gurultu(400, 300);
    const kutu = { x: 37, y: 41, width: 101, height: 53 };
    const once = pikseller(kaynak);
    const sonra = pikseller(karart(kaynak, [kutu], null));
    let siyah = 0;
    for (let y = 0; y < 300; y += 1) {
      for (let x = 0; x < 400; x += 1) {
        const p = (y * 400 + x) * 4;
        const icinde = x >= 37 && x < 138 && y >= 41 && y < 94;
        const beklenen = icinde ? 0 : once[p];
        dogru(sonra[p] === beklenen, `${x},${y}: ${sonra[p]} ≠ ${beklenen}`);
        if (icinde) siyah += 1;
      }
    }
    return `${siyah} piksel`;
  });

  await sina('Filigran kutunun üstüne binmez', () => {
    const kutu = { x: 100, y: 100, width: 500, height: 300 };
    dogru(enParlak(karart(gurultu(900, 700), [kutu], filigran()), [kutu], 0) === 0, 'kutuda iz var');
  });

  await sina('Filigran belgeyi değiştirir, iki tohum aynı sonucu vermez', () => {
    const [kaynak] = tuvalAc({ width: 900, height: 700 });
    const a = pikseller(karart(kaynak, [], filigran()));
    const b = pikseller(karart(kaynak, [], filigran()));
    let koyu = 0;
    let fark = 0;
    for (let p = 0; p < a.length; p += 4) {
      if (a[p] < 250) koyu += 1;
      if (a[p] !== b[p]) fark += 1;
    }
    const oran = koyu / (a.length / 4);
    dogru(oran > 0.02 && oran < 0.4, `kaplama ${oran}`);
    dogru(fark > koyu / 2, `fark ${fark}`);
    return `kaplama %${(oran * 100).toFixed(1)}`;
  });

  await sina('Üretilen dosya: ek bilgi yok, kutular dosyada da siyah', async () => {
    const kaynak = gurultu(1600, 1100);
    const kutular = [
      { x: 80, y: 90, width: 700, height: 60 },
      { x: 901, y: 503, width: 333, height: 217 },
    ];
    const blob = await dosyayiUret(kaynak, kutular, filigran());
    const { markers } = readJpegStructure(new Uint8Array(await blob.arrayBuffer()));
    const ekler = markers.filter((m) => m >= 0xe1 && m <= 0xef && m !== 0xee);
    dogru(ekler.length === 0 && !markers.includes(0xfe), `ek bölüm: ${ekler}`);
    const geri = await belgeyiAc(blob);
    dogru(geri.width === 1600 && geri.height === 1100, 'boyut değişti');
    return `en parlak piksel (1 px içeriden): ${enParlak(geri, kutular, 1)}, ${blob.size} bayt`;
  });

  await sina('12 MP belge süresi', async () => {
    const kaynak = gurultu(4096, 3072);
    const t = performance.now();
    await dosyayiUret(kaynak, [{ x: 0, y: 0, width: 4096, height: 1500 }], filigran());
    return `${Math.round(performance.now() - t)} ms`;
  });

  for (const [ad, kutu] of [
    ['taşan', { x: 90, y: 0, width: 20, height: 10 }],
    ['ondalıklı', { x: 1.5, y: 0, width: 20, height: 10 }],
    ['boş', { x: 1, y: 1, width: 0, height: 10 }],
  ] as const) {
    await sina(`Hatalı kutu (${ad}) dosya ürettirmez`, async () => {
      try {
        await dosyayiUret(gurultu(100, 100), [kutu], null);
      } catch (hata) {
        dogru(hata instanceof MotorHatasi && hata.kod === 'kutu', String(hata));
        return;
      }
      throw new Error('dosya üretildi');
    });
  }

  await sina('Tarayıcı tuvali bozarsa dosya verilmez', async () => {
    const asil = CanvasRenderingContext2D.prototype.getImageData;
    CanvasRenderingContext2D.prototype.getImageData = function (this: CanvasRenderingContext2D, ...a: Parameters<typeof asil>) {
      const v = asil.apply(this, a);
      v.data[4] = 200;
      return v;
    } as typeof asil;
    try {
      await dosyayiUret(gurultu(200, 200), [{ x: 10, y: 10, width: 100, height: 100 }], null);
    } catch (hata) {
      dogru(hata instanceof MotorHatasi && hata.kod === 'denetim', String(hata));
      return;
    } finally {
      CanvasRenderingContext2D.prototype.getImageData = asil;
    }
    throw new Error('dosya üretildi');
  });

  await sina('Küçük kutular da son dosyada denetlenir', async () => {
    // Kodlayıcı bozuk çalışıp belgeyi karartılmamış verirse dosya çıkmamalı.
    const asil = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (this: HTMLCanvasElement, ...a: Parameters<typeof asil>) {
      const [beyaz] = tuvalAc({ width: this.width, height: this.height });
      asil.apply(beyaz, a);
    };
    try {
      for (const boy of [1, 4, 8, 15, 30, 32, 33, 60]) {
        const kutu = { x: 21, y: 35, width: 120, height: boy };
        const hata = await dosyayiUret(gurultu(200, 200), [kutu], null).then(() => null, (h: unknown) => h);
        dogru(hata instanceof MotorHatasi && hata.kod === 'denetim', `${boy} px: ${String(hata ?? 'dosya üretildi')}`);
      }
    } finally {
      HTMLCanvasElement.prototype.toBlob = asil;
    }
  });

  await sina('Renkli zeminde küçük kutu boş yere reddedilmez', async () => {
    const olcum: string[] = [];
    for (const boy of [1, 2, 3, 4, 6, 8, 11, 16, 24, 31]) {
      const kaynak = gurultu(640, 480, true);
      const kutular = Array.from({ length: 24 }, (_, i) => ({
        x: 7 + (i % 4) * 155,
        y: 5 + Math.floor(i / 4) * 78,
        width: 90 + i,
        height: boy,
      }));
      const geri = await belgeyiAc(await dosyayiUret(kaynak, kutular, null));
      olcum.push(`${boy}:${enParlak(geri, kutular, 16)}`);
    }
    return olcum.join(' ');
  });

  for (const [ad, blob, kod] of [
    ['PDF', new File(['%PDF-1.7'], 'a.pdf', { type: 'application/pdf' }), 'pdf'],
    ['SVG', new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], 'a.svg', { type: 'image/svg+xml' }), 'tur'],
    ['bozuk JPEG', new File(['bozuk'], 'a.jpg', { type: 'image/jpeg' }), 'acilamadi'],
    ['HEIC', new File(['bozuk'], 'a.heic', { type: 'image/heic' }), 'heic'],
  ] as const) {
    await sina(`${ad} anlaşılır hatayla reddedilir`, async () => {
      try {
        await belgeyiAc(blob);
      } catch (hata) {
        dogru(hata instanceof MotorHatasi && hata.kod === kod, String(hata));
        return;
      }
      throw new Error('açıldı');
    });
  }

  await sina('Sayfa ağa istek atamaz (connect-src none)', async () => {
    try {
      await fetch('/index.html');
    } catch {
      return;
    }
    throw new Error('istek gitti');
  });
}

void hepsi().then(() => {
  (window as unknown as { sonuclar: unknown }).sonuclar = sonuclar;
  document.body.textContent = sonuclar
    .map((s) => `${s.gecti ? 'GEÇTİ' : 'KALDI'}  ${s.ad}  ${s.ayrinti}`)
    .join('\n');
  document.title = sonuclar.every((s) => s.gecti) ? 'GEÇTİ' : 'KALDI';
});
