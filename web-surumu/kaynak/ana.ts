import { duzenleyiciKur, el, hataMetni } from './duzenleyici';
import { pdfMi, tuvaliBirak } from './motor';
import { ornegiKur } from './ornek';
import { pdfPaketiniYukle, pdfSayfasiAc } from './pdfSecici';

const bildirim = el('bildirim');
let bildirimSayaci: ReturnType<typeof setTimeout> | undefined;

function hataGoster(metin: string): void {
  bildirim.textContent = metin;
  // Açık bir <dialog> üst katmandadır; bildirim onun içine taşınmazsa görünmez.
  const acik = document.querySelector<HTMLDialogElement>('dialog[open]');
  (acik ?? document.body).append(bildirim);
  bildirim.hidden = false;
  clearTimeout(bildirimSayaci);
  bildirimSayaci = setTimeout(() => {
    bildirim.hidden = true;
  }, 9000);
}

const duzenleyici = duzenleyiciKur(hataGoster);
const pdfDugmesi = document.querySelector<HTMLButtonElement>('[data-belge-ac="pdf-secici"]')!;
const sayfaSecimi = el<HTMLDialogElement>('sayfa-secimi');
const mesgulMu = () => duzenleyici.acikMi() || sayfaSecimi.open;
/** PDF açılırken başka dosya seçilirse yalnız sonuncusu gösterilir. */
let acmaNo = 0;

async function ac(dosya: File | null | undefined): Promise<void> {
  if (!dosya) return;
  acmaNo += 1;
  const no = acmaNo;
  bildirim.hidden = true;
  document.body.classList.add('aciliyor');
  const pdf = pdfMi(dosya);
  pdfDugmesi.textContent = pdf ? 'Açılıyor…' : 'PDF seç';
  try {
    const belge = pdf ? await pdfSayfasiAc(dosya, () => no === acmaNo) : dosya;
    if (no === acmaNo && belge) await duzenleyici.ac(belge);
    else if (belge instanceof HTMLCanvasElement) tuvaliBirak(belge);
  } catch (hata) {
    if (no === acmaNo) hataGoster(hataMetni(hata));
  } finally {
    if (no === acmaNo) {
      document.body.classList.remove('aciliyor');
      pdfDugmesi.textContent = 'PDF seç';
    }
  }
}

// Fotoğraf ve PDF ayrı seçilir: birleşik seçici Android'de galeri yerine dosya listesini açabiliyor.
for (const dugme of document.querySelectorAll<HTMLButtonElement>('[data-belge-ac]')) {
  const secici = el<HTMLInputElement>(dugme.dataset.belgeAc!);
  dugme.addEventListener('click', () => secici.click());
  secici.addEventListener('change', () => {
    const dosya = secici.files?.[0];
    // Aynı dosya ikinci kez seçilince de olay gelsin.
    secici.value = '';
    void ac(dosya);
  });
}
pdfDugmesi.addEventListener('click', () => void pdfPaketiniYukle().catch(() => {}));
el('sayfa-vazgec').addEventListener('click', () => sayfaSecimi.close());

document.addEventListener('paste', (olay) => {
  if (mesgulMu()) return;
  const dosya = [...(olay.clipboardData?.files ?? [])][0];
  if (dosya) void ac(dosya);
});
// Yanlış yere bırakılan belge, tarayıcının onu sekmede açmasına yol açmasın.
document.addEventListener('dragover', (olay) => olay.preventDefault());
document.addEventListener('drop', (olay) => {
  olay.preventDefault();
  if (!mesgulMu()) void ac(olay.dataTransfer?.files[0]);
});

// Örnek kart marka yazı tipiyle çizilsin; gelmezse sistem yazı tipi yeter.
Promise.race([
  document.fonts.load('700 40px "Plus Jakarta Sans"'),
  new Promise((coz) => setTimeout(coz, 1500)),
])
  .catch(() => {})
  .then(ornegiKur);

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
