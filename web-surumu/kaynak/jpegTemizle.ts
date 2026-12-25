/**
 * Tarayıcının ürettiği JPEG'den görüntü dışı her şeyi atar.
 *
 * Neden gerekli: Chrome ve Firefox temiz JPEG üretir, ama Safari'nin
 * `canvas.toBlob` çıktısına kendi APP1 (Exif) bölümünü eklediği biliniyor.
 * Uygulamadaki `isExifFree` denetimi böyle bir dosyayı reddeder; o yüzden önce
 * burada temizlenir, sonra yine o denetimden geçirilir.
 *
 * Kalanlar: çözmek için gereken bölümler, APP0 (JFIF) ve APP14 (Adobe; renk
 * dönüşümünü söyler, atılırsa renkler bozulabilir). Diğer APPn, yorumlar (COM)
 * ve EOI sonrası baytlar atılır.
 */
import { JpegParseError } from '../../belge-temizleyici/src/core/jpegMetadata';

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
const APP0 = 0xe0;
const APP14 = 0xee;
const APP15 = 0xef;
const COM = 0xfe;

function atilir(isaretci: number): boolean {
  if (isaretci === COM) return true;
  return isaretci > APP0 && isaretci <= APP15 && isaretci !== APP14;
}

export function metaveriyiSil(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== SOI) {
    throw new JpegParseError('JPEG başlangıcı (SOI) yok');
  }
  const parcalar: Uint8Array[] = [bytes.subarray(0, 2)];
  let i = 2;

  while (i < bytes.length) {
    if (bytes[i] !== 0xff) throw new JpegParseError(`${i}. baytta işaretçi bekleniyordu`);
    while (i < bytes.length && bytes[i] === 0xff) i += 1;
    if (i >= bytes.length) break;
    const isaretci = bytes[i];
    const basi = i - 1;
    i += 1;

    if (isaretci === EOI) {
      parcalar.push(bytes.subarray(basi, i));
      const toplam = parcalar.reduce((n, p) => n + p.length, 0);
      const sonuc = new Uint8Array(toplam);
      let konum = 0;
      for (const p of parcalar) {
        sonuc.set(p, konum);
        konum += p.length;
      }
      return sonuc;
    }

    if (i + 2 > bytes.length) throw new JpegParseError('Bölüm uzunluğu eksik');
    const son = i + ((bytes[i] << 8) | bytes[i + 1]);
    if (son < i + 2 || son > bytes.length) throw new JpegParseError('Bölüm dosya sonunu aşıyor');
    i = son;

    if (isaretci === SOS) {
      // Sıkıştırılmış tarama verisi: 0xFF 0x00 dolgu, RSTn veri içindedir.
      while (i < bytes.length - 1) {
        if (bytes[i] !== 0xff) i += 1;
        else if (bytes[i + 1] === 0x00 || (bytes[i + 1] >= 0xd0 && bytes[i + 1] <= 0xd7)) i += 2;
        else if (bytes[i + 1] === 0xff) i += 1;
        else break;
      }
    }
    if (!atilir(isaretci)) parcalar.push(bytes.subarray(basi, i));
  }
  throw new JpegParseError('JPEG bitişi (EOI) yok');
}
