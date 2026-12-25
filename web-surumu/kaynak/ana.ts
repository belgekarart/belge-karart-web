import { duzenleyiciKur, el, hataMetni } from './duzenleyici';
import { ornegiKur } from './ornek';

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
const secici = el<HTMLInputElement>('secici');

async function ac(dosya: File | null | undefined): Promise<void> {
  if (!dosya) return;
  bildirim.hidden = true;
  document.body.classList.add('aciliyor');
  try {
    await duzenleyici.ac(dosya);
  } catch (hata) {
    hataGoster(hataMetni(hata));
  } finally {
    document.body.classList.remove('aciliyor');
  }
}

for (const dugme of document.querySelectorAll<HTMLButtonElement>('[data-belge-ac]')) {
  dugme.addEventListener('click', () => secici.click());
}
secici.addEventListener('change', () => {
  const dosya = secici.files?.[0];
  // Aynı dosya ikinci kez seçilince de olay gelsin.
  secici.value = '';
  void ac(dosya);
});

document.addEventListener('paste', (olay) => {
  if (duzenleyici.acikMi()) return;
  const dosya = [...(olay.clipboardData?.files ?? [])][0];
  if (dosya) void ac(dosya);
});
// Yanlış yere bırakılan belge, tarayıcının onu sekmede açmasına yol açmasın.
document.addEventListener('dragover', (olay) => olay.preventDefault());
document.addEventListener('drop', (olay) => {
  olay.preventDefault();
  if (!duzenleyici.acikMi()) void ac(olay.dataTransfer?.files[0]);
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
