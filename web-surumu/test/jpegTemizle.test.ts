import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isExifFree, readJpegStructure } from '../../belge-temizleyici/src/core/jpegMetadata';
import { metaveriyiSil } from '../kaynak/jpegTemizle';

const ornek = (ad: string) =>
  new Uint8Array(readFileSync(`../belge-temizleyici/src/core/__tests__/fixtures/${ad}.jpg`));
const bolum = (isaretci: number, veri: number[]) => [0xff, isaretci, 0, veri.length + 2, ...veri];
const arayaKoy = (jpeg: Uint8Array, ...ekler: number[][]) =>
  Uint8Array.from([...jpeg.slice(0, 2), ...ekler.flat(), ...jpeg.slice(2)]);

test('EXIF taşıyan dosyadan EXIF gider, görüntü bölümleri kalır', () => {
  const girdi = ornek('with-exif');
  assert.equal(isExifFree(girdi), false);
  const cikti = metaveriyiSil(girdi);
  assert.equal(isExifFree(cikti), true);
  const kalan = readJpegStructure(girdi).markers.filter((m) => m !== 0xe1);
  assert.deepEqual(readJpegStructure(cikti).markers, kalan);
});

test('temiz dosyalar bayt bayt aynı kalır', () => {
  for (const ad of ['baseline', 'progressive', 'restart-markers']) {
    const girdi = ornek(ad);
    assert.deepEqual([...metaveriyiSil(girdi)], [...girdi], ad);
  }
});

test('yorum, APP2, APP13 atılır; APP14 (renk) kalır', () => {
  const kirli = arayaKoy(
    ornek('baseline'),
    bolum(0xfe, [1, 2, 3]),
    bolum(0xe2, [4]),
    bolum(0xed, [5]),
    bolum(0xee, [6, 7])
  );
  const { markers } = readJpegStructure(metaveriyiSil(kirli));
  for (const m of [0xfe, 0xe2, 0xed]) assert.equal(markers.includes(m), false);
  assert.equal(markers.includes(0xee), true);
});

test('dosya sonuna eklenen veri atılır', () => {
  const kirli = Uint8Array.from([...ornek('baseline'), 1, 2, 3, 4]);
  assert.equal(readJpegStructure(kirli).trailingBytes, 4);
  assert.equal(readJpegStructure(metaveriyiSil(kirli)).trailingBytes, 0);
});

test('JPEG olmayan ya da yarım dosya reddedilir', () => {
  assert.throws(() => metaveriyiSil(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0])));
  const tam = ornek('baseline');
  assert.throws(() => metaveriyiSil(tam.slice(0, tam.length - 2)));
});
