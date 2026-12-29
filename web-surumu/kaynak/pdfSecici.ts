/** Seçilen PDF'i açar, çok sayfalıysa hangi sayfanın karartılacağını sorar. */
import { el } from './duzenleyici';
import { EN_COK_BAYT, MotorHatasi, tuvaliBirak } from './motor';
import type { PdfBelge } from './pdf';

/** `build.mjs` yazar: PDF paketinin dosya adı. */
declare const __PDF_PAKETI__: string;

/** A4'te yaklaşık 250 dpi: küçük yazı okunur, dosya mesajla gönderilebilir boyda kalır. */
const SAYFA_KENARI = 3000;
/** Bundan dar çıkan sayfanın (çok uzun fiş) yazısı okunmaz. */
const EN_AZ_KISA_KENAR = 400;
const KUCUK_RESIM_KENARI = 320;
/** Yüzlerce taranmış sayfanın küçük resmi telefonun belleğini zorlar; kalanı numarayla seçilir. */
const EN_COK_KUCUK_RESIM = 30;

/** Dosya seçilirken çağrılır; yavaş bağlantıda bekleme kısalır. */
export function pdfPaketiniYukle(): Promise<typeof import('./pdf')> {
  return import(__PDF_PAKETI__);
}

/** Çizilemeyen sayfa hata vermeden bembeyaz gelebilir. */
function bosMu(tuval: HTMLCanvasElement): boolean {
  const ctx = tuval.getContext('2d', { alpha: false });
  if (!ctx) throw new MotorHatasi('tuval', 'Tuval okunamadı');
  const { data } = ctx.getImageData(0, 0, tuval.width, tuval.height);
  return data.every((v) => v > 250);
}

async function sayfayiCiz(belge: PdfBelge, no: number): Promise<HTMLCanvasElement> {
  const tuval = await belge.ciz(no, SAYFA_KENARI, true);
  if (Math.min(tuval.width, tuval.height) < EN_AZ_KISA_KENAR || bosMu(tuval)) {
    tuvaliBirak(tuval);
    throw new MotorHatasi('pdf', 'Sayfa boş ya da okunmayacak kadar dar');
  }
  return tuval;
}

function sayfaSor(belge: PdfBelge): Promise<number | null> {
  const pencere = el<HTMLDialogElement>('sayfa-secimi');
  const liste = el('sayfalar');
  return new Promise((coz) => {
    let secilen: number | null = null;
    const dugmeler = Array.from({ length: belge.sayfaSayisi }, (_, i) => {
      const d = document.createElement('button');
      d.type = 'button';
      d.textContent = `${i + 1}. sayfa`;
      d.addEventListener('click', () => {
        secilen = i + 1;
        pencere.close();
      });
      return d;
    });
    liste.replaceChildren(...dugmeler);
    pencere.addEventListener(
      'close',
      () => {
        for (const t of liste.querySelectorAll('canvas')) tuvaliBirak(t);
        liste.replaceChildren();
        coz(secilen);
      },
      { once: true }
    );
    pencere.showModal();
    void (async () => {
      for (const [i, d] of dugmeler.slice(0, EN_COK_KUCUK_RESIM).entries()) {
        const kucuk = await belge.ciz(i + 1, KUCUK_RESIM_KENARI, false);
        if (!d.isConnected) return tuvaliBirak(kucuk);
        kucuk.setAttribute('aria-hidden', 'true');
        d.prepend(kucuk);
      }
      // Küçük resim çizilemezse sayfa numarasıyla seçilir.
    })().catch(() => {});
  });
}

/** Seçilen sayfayı verir; kullanıcı vazgeçerse ya da bu arada başka belge açarsa `null`. */
export async function pdfSayfasiAc(
  dosya: Blob,
  guncelMi: () => boolean
): Promise<HTMLCanvasElement | null> {
  if (dosya.size > EN_COK_BAYT) throw new MotorHatasi('buyuk', 'Dosya çok büyük');
  let paket: typeof import('./pdf');
  try {
    paket = await pdfPaketiniYukle();
  } catch {
    throw new MotorHatasi('pdfYuklenemedi', 'PDF paketi yüklenemedi');
  }
  let belge: PdfBelge | null = null;
  try {
    belge = await paket.pdfAc(new Uint8Array(await dosya.arrayBuffer()));
    if (!guncelMi()) return null;
    const no = belge.sayfaSayisi > 1 ? await sayfaSor(belge) : 1;
    return no === null ? null : await sayfayiCiz(belge, no);
  } catch (hata) {
    if (hata instanceof MotorHatasi) throw hata;
    const sifreli = hata instanceof Error && hata.name === 'PasswordException';
    throw new MotorHatasi(sifreli ? 'pdfSifreli' : 'pdf', 'PDF açılamadı');
  } finally {
    belge?.kapat();
  }
}
