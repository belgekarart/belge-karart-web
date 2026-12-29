/**
 * Tam ekran düzenleyici: yazı çerçevesine dokunarak ya da sürükleyerek karartma,
 * yakınlaştırma, filigran, sonuç ekranı. Geri alma ve koordinat hesabı Android
 * uygulamasındaki saf modüllerden gelir.
 */
import {
  computeContainLayout,
  findBoxAtPoint,
  rectFromPoints,
  screenRectToPixelRect,
} from '../../belge-temizleyici/src/core/coordinates';
import type { ContainLayout, ScreenPoint, ScreenRect } from '../../belge-temizleyici/src/core/coordinates';
import { canUndo, createEditorState, editorReducer } from '../../belge-temizleyici/src/core/editorState';
import type { EditorAction } from '../../belge-temizleyici/src/core/editorState';
import { PREVIEW_MAX_EDGE, scaleBoxToPreview } from '../../belge-temizleyici/src/core/previewScale';
import {
  findBlockAtPoint,
  openBlocks,
  scaleBlockToSource,
  searchTextBlocks,
} from '../../belge-temizleyici/src/core/textBlocks';
import {
  buildWatermarkText,
  randomWatermarkSeed,
  sanitizeCustomText,
} from '../../belge-temizleyici/src/core/watermarkLayout';
import type { WatermarkSeed } from '../../belge-temizleyici/src/core/watermarkLayout';
import type { PixelRect, Watermark, WatermarkPreset } from '../../belge-temizleyici/src/types/document';
import { MotorHatasi, belgeyiAc, dosyayiUret, karart, kucult, tuvaliBirak, yaziIzgarasi } from './motor';
import type { HataKodu } from './motor';

const DOKUNMA_PAYI = 12;
const SURUKLEME_ESIGI = 6;
const EN_KUCUK_KENAR = 6;
/** Uzun kenarı bundan kısa çizim, kayan bir dokunuş sayılır. */
const KAYAN_DOKUNUS = 16;
const EN_COK_YAKINLIK = 6;

export const HATA_METNI: Readonly<Record<HataKodu, string>> = {
  tur: 'Bu dosya açılamıyor. JPG, PNG, WebP ya da PDF seçin.',
  pdf: 'Bu PDF burada tam olarak gösterilemiyor. Ekran görüntüsünü alıp onu seçin.',
  pdfSifreli: 'Bu PDF şifreli. Şifresiyle açın, ekran görüntüsünü alıp onu seçin.',
  pdfYuklenemedi:
    'PDF açıcı çalışmadı. PDF’in ekran görüntüsünü seçin ya da interneti açıp sayfayı yenileyin.',
  heic: 'Tarayıcınız HEIC fotoğrafını açamıyor. Fotoğrafın ekran görüntüsünü alıp onu seçin.',
  buyuk: 'Dosya çok büyük. Daha küçük bir kopyasını ya da ekran görüntüsünü seçin.',
  acilamadi: 'Fotoğraf açılamadı. Dosya bozuk olabilir; başka bir kopyasını deneyin.',
  tuval: 'Tarayıcının belleği yetmedi. Diğer sekmeleri kapatıp yeniden deneyin.',
  kutu: 'Karartma uygulanamadı ve dosya üretilmedi. Belgeyi yeniden açıp deneyin.',
  denetim:
    'Karartma doğrulanamadı, bu yüzden dosya üretilmedi. Tarayıcınızın parmak izi koruması görüntüyü bozuyor olabilir; başka bir tarayıcıda deneyin.',
  eski: 'Tarayıcınız bu sayfa için eski. Güncelleyin ya da başka bir tarayıcıda açın.',
};

export function hataMetni(hata: unknown): string {
  return hata instanceof MotorHatasi ? HATA_METNI[hata.kod] : HATA_METNI.acilamadi;
}

export function el<T extends HTMLElement>(id: string): T {
  const bulunan = document.getElementById(id);
  if (!bulunan) throw new Error(`#${id} yok`);
  return bulunan as T;
}

function sonrakiKare(): Promise<void> {
  return new Promise((coz) => requestAnimationFrame(() => setTimeout(coz, 0)));
}

export function duzenleyiciKur(hataGoster: (metin: string) => void) {
  const kok = el<HTMLDialogElement>('duzenleyici');
  const sahne = el<HTMLDivElement>('sahne');
  const gorunum = el<HTMLCanvasElement>('gorunum');
  const alanlar = el<HTMLDivElement>('alanlar');
  const taslakKutu = el<HTMLDivElement>('taslak');
  const durumYazisi = el('durum');
  const geriDugmesi = el<HTMLButtonElement>('geri-al');
  const kaldirDugmesi = el<HTMLButtonElement>('kutuyu-kaldir');
  const temizleDugmesi = el<HTMLButtonElement>('temizle');
  const filigranFormu = el<HTMLFormElement>('filigranlar');
  const ozelSatiri = el('ozel-satiri');
  const ozelYazi = el<HTMLInputElement>('ozel-yazi');
  const uyari = el<HTMLDialogElement>('uyari');
  const uyariMetni = el('uyari-metni');
  const cikis = el<HTMLDialogElement>('cikis');
  const sonuc = el('sonuc');
  const sonucGorseli = el<HTMLImageElement>('sonuc-gorseli');
  const gonderDugmesi = el<HTMLButtonElement>('gonder');
  const indirBaglantisi = el<HTMLAnchorElement>('indir');
  const indirmeNotu = el('indirme-notu');
  /** Sonuç ekranının arkasında kalan bölümler. */
  const arkadakiler = [...kok.querySelectorAll<HTMLElement>('.cubuk, #sahne')];

  let durum = createEditorState();
  /** Her açılışta artar; eski belgenin geç biten işleri yok sayılır. */
  let oturum = 0;
  let kaynak: HTMLCanvasElement | null = null;
  let onizlemeKaynagi: HTMLCanvasElement | null = null;
  let onizleme: HTMLCanvasElement | null = null;
  let onizlemeTohumu: WatermarkSeed = randomWatermarkSeed();
  let bloklar: PixelRect[] = [];
  let acikBloklar: PixelRect[] = [];
  let duzen: ContainLayout | null = null;
  let yakinlik = 1;
  let kaydirma = { x: 0, y: 0 };
  let seciliKutu: string | null = null;
  let kutuNo = 1;
  let mesgul = false;
  let sonucAdresi: string | null = null;
  let sonucDosyasi: File | null = null;

  const belgeBoyutu = () => ({ width: kaynak!.width, height: kaynak!.height });

  // --- Yerleşim ve çizim -------------------------------------------------

  function duzeniHesapla(): void {
    if (!kaynak) return;
    const gorus = { width: sahne.clientWidth, height: sahne.clientHeight };
    if (!(gorus.width > 0 && gorus.height > 0)) return;
    const temel = computeContainLayout(gorus, belgeBoyutu());
    const displayWidth = temel.displayWidth * yakinlik;
    const displayHeight = temel.displayHeight * yakinlik;
    // Belge ekrandan taşmıyorsa ortala, taşıyorsa kenarından öteye kaydırma.
    const sinirla = (istenen: number, alan: number, boy: number) =>
      boy <= alan ? (alan - boy) / 2 : Math.min(0, Math.max(alan - boy, istenen));
    const offsetX = sinirla(kaydirma.x, gorus.width, displayWidth);
    const offsetY = sinirla(kaydirma.y, gorus.height, displayHeight);
    kaydirma = { x: offsetX, y: offsetY };
    duzen = {
      ...temel,
      scale: temel.scale * yakinlik,
      offsetX,
      offsetY,
      displayWidth,
      displayHeight,
    };
  }

  let kareBekliyor = false;
  function boya(): void {
    if (kareBekliyor) return;
    kareBekliyor = true;
    requestAnimationFrame(() => {
      kareBekliyor = false;
      duzeniHesapla();
      if (!duzen || !onizleme) return;
      const oran = Math.min(window.devicePixelRatio || 1, 3);
      const w = Math.round(sahne.clientWidth * oran);
      const h = Math.round(sahne.clientHeight * oran);
      if (gorunum.width !== w || gorunum.height !== h) {
        gorunum.width = w;
        gorunum.height = h;
      }
      const ctx = gorunum.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.setTransform(oran, 0, 0, oran, 0, 0);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(onizleme, duzen.offsetX, duzen.offsetY, duzen.displayWidth, duzen.displayHeight);
      alanlar.style.left = `${duzen.offsetX}px`;
      alanlar.style.top = `${duzen.offsetY}px`;
      alanlar.style.width = `${duzen.displayWidth}px`;
      alanlar.style.height = `${duzen.displayHeight}px`;
    });
  }

  /** Verilen durumun önizlemesini motorun kendisiyle çizer. */
  function onizlemeyiCiz({ present }: typeof durum): void {
    if (!onizlemeKaynagi || !kaynak) return;
    const asil = belgeBoyutu();
    const kucuk = { width: onizlemeKaynagi.width, height: onizlemeKaynagi.height };
    const metin = buildWatermarkText(present.watermark, new Date());
    const yeni = karart(
      onizlemeKaynagi,
      present.boxes.map((b) => scaleBoxToPreview(b.rect, asil, kucuk)),
      metin ? { text: metin, seed: onizlemeTohumu } : null
    );
    tuvaliBirak(onizleme);
    onizleme = yeni;
    boya();
  }

  function yuzdeYerlestir(oge: HTMLElement, r: PixelRect): void {
    const { width, height } = belgeBoyutu();
    oge.style.left = `${(r.x / width) * 100}%`;
    oge.style.top = `${(r.y / height) * 100}%`;
    oge.style.width = `${(r.width / width) * 100}%`;
    oge.style.height = `${(r.height / height) * 100}%`;
  }

  /** Çerçeveler ve kutular gerçek düğmedir; klavye ve ekran okuyucuyla da kullanılır. */
  function alanlariYenile(): void {
    acikBloklar = openBlocks(bloklar, durum.present.boxes.map((b) => b.rect));
    const ogeler: HTMLElement[] = acikBloklar.map((blok, i) => {
      const d = document.createElement('button');
      d.type = 'button';
      d.className = 'cerceve';
      d.setAttribute('aria-label', `Yazı alanı ${i + 1}, karart`);
      yuzdeYerlestir(d, blok);
      d.addEventListener('click', (olay) => {
        // Fare ve parmak sahnenin kendi dokunma hesabından geçer.
        if (olay.detail === 0) kutuEkle(blok);
      });
      return d;
    });
    durum.present.boxes.forEach((kutu, i) => {
      const d = document.createElement('button');
      d.type = 'button';
      d.className = kutu.id === seciliKutu ? 'kutu secili' : 'kutu';
      d.setAttribute('aria-label', `Karartılan alan ${i + 1}, seç`);
      d.setAttribute('aria-pressed', String(kutu.id === seciliKutu));
      yuzdeYerlestir(d, kutu.rect);
      d.addEventListener('click', (olay) => {
        if (olay.detail === 0) sec(kutu.id);
      });
      ogeler.push(d);
    });
    alanlar.replaceChildren(...ogeler);

    const adet = durum.present.boxes.length;
    durumYazisi.textContent =
      adet > 0
        ? `${adet} alan karartıldı`
        : acikBloklar.length > 0
          ? 'Çerçeveye dokunun ya da sürükleyerek çizin'
          : 'Karartmak için üzerinde sürükleyin';
    geriDugmesi.disabled = !canUndo(durum) || mesgul;
    kaldirDugmesi.hidden = seciliKutu === null;
  }

  function uygula(eylem: EditorAction): void {
    const yeni = editorReducer(durum, eylem);
    if (yeni === durum) return;
    // Önce çizim: çizilemezse durum da değişmez. Yoksa ekranda siyah görünen
    // bir kutu, üretilecek dosyada hiç olmayabilirdi.
    try {
      onizlemeyiCiz(yeni);
      durum = yeni;
    } catch (hata) {
      hataGoster(hataMetni(hata));
    }
    alanlariYenile();
  }

  function sec(id: string | null): void {
    if (seciliKutu === id) return;
    seciliKutu = id;
    alanlariYenile();
  }

  function kutuEkle(rect: PixelRect): void {
    if (mesgul) return;
    seciliKutu = null;
    uygula({ type: 'addBox', id: `kutu-${kutuNo}`, rect });
    kutuNo += 1;
  }

  // --- Parmak ve fare ----------------------------------------------------

  const parmaklar = new Map<number, ScreenPoint>();
  let baslangic: ScreenPoint | null = null;
  let taslak: ScreenRect | null = null;
  let kistirma: { uzaklik: number; orta: ScreenPoint } | null = null;

  function noktasi(olay: PointerEvent | WheelEvent): ScreenPoint {
    const r = sahne.getBoundingClientRect();
    return { x: olay.clientX - r.left, y: olay.clientY - r.top };
  }

  function taslagiGoster(rect: ScreenRect | null): void {
    taslak = rect;
    taslakKutu.hidden = !rect;
    if (!rect) return;
    taslakKutu.style.left = `${rect.x}px`;
    taslakKutu.style.top = `${rect.y}px`;
    taslakKutu.style.width = `${rect.width}px`;
    taslakKutu.style.height = `${rect.height}px`;
  }

  /** Verilen ekran noktası yerinde kalacak biçimde yakınlaştırır. */
  function yakinlastir(kat: number, nokta: ScreenPoint): void {
    const yeni = Math.min(EN_COK_YAKINLIK, Math.max(1, yakinlik * kat));
    const gercekKat = yeni / yakinlik;
    kaydirma = {
      x: nokta.x - (nokta.x - kaydirma.x) * gercekKat,
      y: nokta.y - (nokta.y - kaydirma.y) * gercekKat,
    };
    yakinlik = yeni;
    boya();
  }

  function kistirmaOlc(): { uzaklik: number; orta: ScreenPoint } {
    const [a, b] = [...parmaklar.values()];
    return {
      uzaklik: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      orta: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    };
  }

  function dokun(nokta: ScreenPoint): void {
    if (!duzen) return;
    // Önce tam altındaki, sonra yakındaki: sık satırda komşu satır seçilmesin.
    for (const pay of [0, DOKUNMA_PAYI]) {
      const kutu = findBoxAtPoint(nokta, durum.present.boxes, duzen, pay);
      if (kutu) {
        sec(kutu.id);
        return;
      }
      const blok = findBlockAtPoint(nokta, acikBloklar, duzen, pay);
      if (blok) {
        kutuEkle(blok);
        return;
      }
    }
    sec(null);
  }

  sahne.addEventListener('pointerdown', (olay) => {
    if (mesgul || !duzen || (olay.pointerType === 'mouse' && olay.button !== 0)) return;
    sahne.setPointerCapture(olay.pointerId);
    parmaklar.set(olay.pointerId, noktasi(olay));
    if (parmaklar.size === 1) {
      baslangic = noktasi(olay);
    } else {
      // İkinci parmak: çizim bırakılır, yakınlaştırma başlar.
      baslangic = null;
      taslagiGoster(null);
      if (parmaklar.size === 2) kistirma = kistirmaOlc();
    }
  });

  sahne.addEventListener('pointermove', (olay) => {
    if (!parmaklar.has(olay.pointerId)) return;
    const nokta = noktasi(olay);
    parmaklar.set(olay.pointerId, nokta);
    if (kistirma && parmaklar.size === 2) {
      const yeni = kistirmaOlc();
      kaydirma = {
        x: kaydirma.x + yeni.orta.x - kistirma.orta.x,
        y: kaydirma.y + yeni.orta.y - kistirma.orta.y,
      };
      yakinlastir(yeni.uzaklik / kistirma.uzaklik, yeni.orta);
      kistirma = yeni;
      return;
    }
    if (!baslangic) return;
    if (!taslak && Math.hypot(nokta.x - baslangic.x, nokta.y - baslangic.y) < SURUKLEME_ESIGI) return;
    taslagiGoster(rectFromPoints(baslangic, nokta));
  });

  function parmakKalkti(olay: PointerEvent, iptal: boolean): void {
    if (!parmaklar.delete(olay.pointerId)) return;
    if (parmaklar.size < 2) kistirma = null;
    const bas = baslangic;
    const cizilen = taslak;
    if (parmaklar.size === 0) {
      baslangic = null;
      taslagiGoster(null);
    }
    if (iptal || !bas || !duzen || mesgul) return;
    if (!cizilen) {
      dokun(bas);
      return;
    }
    // Kayan dokunuş ya da yazının üstünü çizme: yazıyı açık bırakan kıl payı
    // bir kutu yerine altındaki çerçeve karartılır.
    const kisa = Math.min(cizilen.width, cizilen.height);
    const uzun = Math.max(cizilen.width, cizilen.height);
    if (kisa < EN_KUCUK_KENAR || uzun < KAYAN_DOKUNUS) {
      dokun({ x: cizilen.x + cizilen.width / 2, y: cizilen.y + cizilen.height / 2 });
      return;
    }
    const rect = screenRectToPixelRect(cizilen, duzen);
    if (rect) kutuEkle(rect);
  }
  sahne.addEventListener('pointerup', (olay) => parmakKalkti(olay, false));
  sahne.addEventListener('pointercancel', (olay) => parmakKalkti(olay, true));

  sahne.addEventListener(
    'wheel',
    (olay) => {
      olay.preventDefault();
      yakinlastir(Math.exp(-olay.deltaY * 0.0015), noktasi(olay));
    },
    { passive: false }
  );

  new ResizeObserver(boya).observe(sahne);

  // --- Filigran ----------------------------------------------------------

  function seciliFiligran(): Watermark {
    const deger = new FormData(filigranFormu).get('filigran');
    if (deger === 'ozel') return { kind: 'custom', text: sanitizeCustomText(ozelYazi.value) };
    if (!deger || deger === 'yok') return { kind: 'none' };
    return { kind: 'preset', preset: deger as WatermarkPreset };
  }

  filigranFormu.addEventListener('submit', (olay) => olay.preventDefault());
  filigranFormu.addEventListener('change', (olay) => {
    const ozel = new FormData(filigranFormu).get('filigran') === 'ozel';
    ozelSatiri.hidden = !ozel;
    if (ozel && olay.target !== ozelYazi) ozelYazi.focus();
    uygula({ type: 'setWatermark', watermark: seciliFiligran() });
  });
  ozelYazi.addEventListener('input', () => {
    uygula({ type: 'setWatermark', watermark: seciliFiligran() });
  });

  // --- Sonuç -------------------------------------------------------------

  function sonucuBirak(): void {
    sonuc.hidden = true;
    indirmeNotu.hidden = true;
    for (const oge of arkadakiler) oge.inert = false;
    sonucGorseli.removeAttribute('src');
    indirBaglantisi.removeAttribute('href');
    if (sonucAdresi) URL.revokeObjectURL(sonucAdresi);
    sonucAdresi = null;
    sonucDosyasi = null;
  }

  async function temizle(): Promise<void> {
    if (!kaynak || mesgul) return;
    const buOturum = oturum;
    mesgul = true;
    sec(null);
    temizleDugmesi.disabled = true;
    temizleDugmesi.textContent = 'Hazırlanıyor…';
    alanlariYenile();
    try {
      await sonrakiKare();
      const simdi = new Date();
      const metin = buildWatermarkText(durum.present.watermark, simdi);
      const blob = await dosyayiUret(
        kaynak,
        durum.present.boxes.map((b) => b.rect),
        // Her dosya kendi tohumunu alır; iki gönderimin filigranı aynı olmaz.
        metin ? { text: metin, seed: randomWatermarkSeed() } : null
      );
      if (buOturum !== oturum) return;
      sonucuBirak();
      const ek = crypto.getRandomValues(new Uint32Array(1))[0].toString(36);
      sonucDosyasi = new File([blob], `belge-${ek}.jpg`, { type: 'image/jpeg' });
      sonucAdresi = URL.createObjectURL(sonucDosyasi);
      sonucGorseli.src = sonucAdresi;
      indirBaglantisi.href = sonucAdresi;
      indirBaglantisi.download = sonucDosyasi.name;
      const paylasir = navigator.canShare?.({ files: [sonucDosyasi] }) ?? false;
      gonderDugmesi.hidden = !paylasir;
      indirBaglantisi.classList.toggle('ana', !paylasir);
      sonuc.hidden = false;
      for (const oge of arkadakiler) oge.inert = true;
      (paylasir ? gonderDugmesi : indirBaglantisi).focus();
    } catch (hata) {
      if (buOturum === oturum) hataGoster(hataMetni(hata));
    } finally {
      if (buOturum === oturum) {
        mesgul = false;
        temizleDugmesi.disabled = false;
        temizleDugmesi.textContent = 'Temizle ve Gönder';
        alanlariYenile();
      }
    }
  }

  temizleDugmesi.addEventListener('click', () => {
    if (durum.present.boxes.length > 0) {
      void temizle();
      return;
    }
    const filigranli = buildWatermarkText(durum.present.watermark, new Date()) !== null;
    uyariMetni.textContent = filigranli
      ? 'Belgede siyah kutu yok. Filigran yarı saydamdır, altındaki bilgi okunur. Yine de hazırlansın mı?'
      : 'Belgede siyah kutu ve filigran yok. Yalnızca konum ve cihaz bilgisi silinir. Yine de hazırlansın mı?';
    uyari.showModal();
  });
  el('uyari-don').addEventListener('click', () => uyari.close());
  el('uyari-devam').addEventListener('click', () => {
    uyari.close();
    void temizle();
  });

  gonderDugmesi.addEventListener('click', () => {
    if (!sonucDosyasi) return;
    navigator.share({ files: [sonucDosyasi] }).catch((hata: unknown) => {
      if (hata instanceof DOMException && hata.name === 'AbortError') return;
      hataGoster('Paylaşım açılamadı. Dosyayı indirip oradan gönderin.');
    });
  });
  // Uygulama içi tarayıcılar indirmeyi sessizce yutabilir.
  indirBaglantisi.addEventListener('click', () => {
    indirmeNotu.hidden = false;
  });
  function duzenlemeyeDon(): void {
    sonucuBirak();
    temizleDugmesi.focus();
  }
  el('duzenlemeye-don').addEventListener('click', duzenlemeyeDon);

  geriDugmesi.addEventListener('click', () => {
    seciliKutu = null;
    uygula({ type: 'undo' });
  });
  kaldirDugmesi.addEventListener('click', () => {
    const id = seciliKutu;
    seciliKutu = null;
    if (id) uygula({ type: 'removeBox', id });
  });

  // --- Açma ve kapatma ---------------------------------------------------

  /** Belgenin bellekteki her kopyasını bırakır. */
  function bosalt(): void {
    oturum += 1;
    sonucuBirak();
    for (const t of [kaynak, onizlemeKaynagi, onizleme, gorunum]) tuvaliBirak(t);
    kaynak = null;
    onizlemeKaynagi = null;
    onizleme = null;
    duzen = null;
    bloklar = [];
    acikBloklar = [];
    seciliKutu = null;
    mesgul = false;
    yakinlik = 1;
    kaydirma = { x: 0, y: 0 };
    parmaklar.clear();
    baslangic = null;
    kistirma = null;
    taslagiGoster(null);
    durum = createEditorState();
    filigranFormu.reset();
    ozelSatiri.hidden = true;
    temizleDugmesi.disabled = false;
    temizleDugmesi.textContent = 'Temizle ve Gönder';
    alanlar.replaceChildren();
  }

  kok.addEventListener('close', bosalt);
  el('kapat').addEventListener('click', () => kok.close());
  el('bitir').addEventListener('click', () => kok.close());
  // Esc ve Android'in geri hareketi: önce sonuç ekranı kapanır, düzenleme
  // varsa sorulur. Belge yanlışlıkla kaybolmasın.
  function geriCik(olay: Event): void {
    if (!sonuc.hidden) {
      olay.preventDefault();
      duzenlemeyeDon();
    } else if (canUndo(durum)) {
      olay.preventDefault();
      cikis.showModal();
    }
  }
  kok.addEventListener('cancel', geriCik);
  // Chrome, Esc'le açılan soruyu alttaki düzenleyiciyle gruplar ve sonraki Esc'te
  // ikisini birlikte kapatır; bu yüzden tuş burada yönetilir. Belgeye dokununca
  // odak <body>'ye düştüğünden bütün sayfa dinlenir.
  document.addEventListener('keydown', (olay) => {
    if (olay.key !== 'Escape' || !kok.open) return;
    const soru = [uyari, cikis].find((d) => d.open);
    if (soru) {
      olay.preventDefault();
      soru.close();
    } else {
      geriCik(olay);
    }
  });
  el('cikis-don').addEventListener('click', () => cikis.close());
  el('cikis-kapat').addEventListener('click', () => {
    cikis.close();
    kok.close();
  });

  /** Fotoğraf dosyasını ya da PDF'ten çizilmiş sayfayı açar; tuvali kendisi bırakır. */
  async function ac(belge: (Blob & { name?: string }) | HTMLCanvasElement): Promise<void> {
    if (!('showModal' in kok)) throw new MotorHatasi('eski', 'dialog desteklenmiyor');
    bosalt();
    const buOturum = oturum;
    const pdf = belge instanceof HTMLCanvasElement;
    const acilan = pdf ? belge : await belgeyiAc(belge);
    if (buOturum !== oturum) {
      tuvaliBirak(acilan);
      return;
    }
    kaynak = acilan;
    onizlemeTohumu = randomWatermarkSeed();
    try {
      onizlemeKaynagi = kucult(acilan, PREVIEW_MAX_EDGE);
      onizlemeyiCiz(durum);
    } catch (hata) {
      bosalt();
      throw hata;
    }
    if (!kok.open) kok.showModal();
    alanlariYenile();

    // Çerçeveler belge göründükten sonra aranır; elle çizim beklemez.
    await sonrakiKare();
    if (buOturum !== oturum) return;
    try {
      const { gray, size } = yaziIzgarasi(acilan, pdf);
      const bulunan = await searchTextBlocks(gray, size, () => buOturum !== oturum);
      if (!bulunan || buOturum !== oturum) return;
      bloklar = bulunan.map((b) => scaleBlockToSource(b, size, belgeBoyutu()));
      alanlariYenile();
    } catch {
      // Arama başarısızsa yalnız çerçeveler çıkmaz; elle çizim çalışır.
    }
  }

  return { ac, acikMi: () => kok.open };
}
