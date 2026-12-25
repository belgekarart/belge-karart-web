/**
 * Girişteki örnek kart: ziyaretçi kendi belgesini vermeden karartmayı dener.
 * Kart uydurmadır (resmî kimliğe benzetilmez, numara geçersizdir); çerçeveler
 * ve karartma ise gerçek motordan gelir.
 */
import { findTextBlocks, openBlocks, scaleBlockToSource } from '../../belge-temizleyici/src/core/textBlocks';
import type { PixelRect } from '../../belge-temizleyici/src/types/document';
import { karart, tuvalAc, tuvaliBirak, yaziIzgarasi } from './motor';
import { el } from './duzenleyici';

const BOYUT = { width: 1200, height: 760 };

function kartiCiz(): HTMLCanvasElement {
  const [tuval, ctx] = tuvalAc(BOYUT);
  const yaz = (metin: string, x: number, y: number, punto: number, renk: string, kalin = 500) => {
    ctx.fillStyle = renk;
    ctx.font = `${kalin} ${punto}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.fillText(metin, x, y);
  };
  ctx.fillStyle = '#eef2f0';
  ctx.fillRect(0, 0, BOYUT.width, BOYUT.height);
  ctx.fillStyle = '#d5dfda';
  ctx.fillRect(0, 0, BOYUT.width, 118);
  yaz('Örnek Üyelik Kartı', 60, 78, 44, '#17332a', 700);

  // Vesikalık yerine düz siluet.
  ctx.fillStyle = '#c3d0ca';
  ctx.fillRect(60, 176, 290, 372);
  ctx.fillStyle = '#93a69e';
  ctx.beginPath();
  ctx.arc(205, 318, 72, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(205, 548, 122, 138, 0, Math.PI, 0);
  ctx.fill();

  const satirlar: [string, string][] = [
    ['Kimlik no', '12345678901'],
    ['Adı soyadı', 'Deniz Örnek'],
    ['Doğum tarihi', '01.01.1990'],
  ];
  satirlar.forEach(([etiket, deger], i) => {
    const y = 214 + i * 128;
    yaz(etiket, 412, y, 28, '#4d6159');
    yaz(deger, 412, y + 56, 50, '#141517', 700);
  });
  yaz('Kart kodu', 900, 214, 28, '#4d6159');
  yaz('482 913', 900, 270, 50, '#141517', 700);
  yaz('Adres', 60, 632, 28, '#4d6159');
  yaz('Papatya Sokak 12, Daire 5, Bursa', 60, 688, 42, '#141517', 600);
  return tuval;
}

export function ornegiKur(): void {
  const sahne = el('ornek');
  const gorunum = el<HTMLCanvasElement>('ornek-gorunum');
  const alanlar = el('ornek-alanlar');
  const ipucu = el('ornek-ipucu');
  const kaynak = kartiCiz();
  const { gray, size } = yaziIzgarasi(kaynak);
  const bloklar = findTextBlocks(gray, size).map((b) => scaleBlockToSource(b, size, BOYUT));
  let kutular: PixelRect[] = [];

  function ciz(): void {
    const sonuc = karart(kaynak, kutular, null);
    gorunum.width = BOYUT.width;
    gorunum.height = BOYUT.height;
    gorunum.getContext('2d')?.drawImage(sonuc, 0, 0);
    tuvaliBirak(sonuc);
    alanlar.replaceChildren(
      ...openBlocks(bloklar, kutular).map((blok, i) => {
        const d = document.createElement('button');
        d.type = 'button';
        d.className = 'cerceve';
        d.setAttribute('aria-label', `Örnek karttaki yazı alanı ${i + 1}, karart`);
        d.style.left = `${(blok.x / BOYUT.width) * 100}%`;
        d.style.top = `${(blok.y / BOYUT.height) * 100}%`;
        d.style.width = `${(blok.width / BOYUT.width) * 100}%`;
        d.style.height = `${(blok.height / BOYUT.height) * 100}%`;
        d.addEventListener('click', () => {
          kutular = [...kutular, blok];
          ciz();
        });
        return d;
      })
    );
    ipucu.textContent =
      kutular.length === 0
        ? 'Kart uydurma, karartma gerçek. Kimlik numarasına dokunun.'
        : 'Altındaki rakamlar artık dosyada yok. Kendi belgenizde de böyle çalışır.';
    sifirla.hidden = kutular.length === 0;
  }

  const sifirla = el<HTMLButtonElement>('ornek-sifirla');
  sifirla.addEventListener('click', () => {
    kutular = [];
    ciz();
  });
  ciz();
  sahne.classList.add('hazir');
}
