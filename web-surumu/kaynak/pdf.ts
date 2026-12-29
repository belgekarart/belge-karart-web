/**
 * PDF'in sayfalarını tuvale çizer. Ayrı pakettir, yalnız PDF seçilince yüklenir.
 *
 * PDF.js normalde ayrı bir Worker dosyasında çalışır, ama ağdan yüklenen Worker
 * sayfanın güvenlik kuralına (CSP) bağlı değildir. Bilerek sayfanın içinde
 * çalıştırılır; böylece `connect-src 'none'` PDF'i okuyan koda da uygulanır.
 */
import './eskiTarayici';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
// Yüklenince kendini `globalThis.pdfjsWorker` olarak tanıtır; PDF.js de Worker açmaz.
import 'pdfjs-dist/legacy/build/pdf.worker.mjs';

export interface PdfBelge {
  readonly sayfaSayisi: number;
  /**
   * Sayfayı, uzun kenarı `enUzun` piksel olacak biçimde yeni bir tuvale çizer.
   * `tam` ise eksik çizilen sayfa hata verir.
   */
  ciz(no: number, enUzun: number, tam: boolean): Promise<HTMLCanvasElement>;
  kapat(): void;
}

/** PDF not bayrakları: gizli (2) ya da ekranda gösterilmeyen (32). */
const GORUNMEZ = 2 | 32;

/**
 * PDF.js çözemediği görseli (`null` kalır), açamadığı yazı tipini (yerinde hata metni
 * kalır) ve görünümü kaydedilmemiş form değerini sessizce atlar.
 * Başka programda dolu görünen belge burada eksik çıkmasın.
 */
async function eksikMi(sayfa: PDFPageProxy): Promise<boolean> {
  for (const nesneler of [sayfa.objs, sayfa.commonObjs]) {
    for (const [, veri] of nesneler) if (veri === null || typeof veri === 'string') return true;
  }
  return (await sayfa.getAnnotations()).some(
    (n) =>
      n.subtype === 'Widget' &&
      n.hasAppearance === false &&
      !n.checkBox &&
      !n.radioButton &&
      !(n.annotationFlags & GORUNMEZ) &&
      String(n.fieldValue ?? '').trim() !== ''
  );
}

export async function pdfAc(veri: Uint8Array): Promise<PdfBelge> {
  const gorev = getDocument({
    data: veri,
    // WebAssembly güvenlik kuralının gevşetilmesini ister; taranmış sayfa biçimlerini
    // (JPEG 2000, JBIG2, CCITT) `pdf-ek/` içindeki JavaScript karşılıkları çözer.
    useWasm: false,
    wasmUrl: './pdf-ek/',
    useWorkerFetch: false,
    enableHWA: false,
    verbosity: 0,
  });
  const belge = await gorev.promise;
  return {
    sayfaSayisi: belge.numPages,
    async ciz(no, enUzun, tam) {
      const sayfa = await belge.getPage(no);
      const asil = sayfa.getViewport({ scale: 1 });
      const viewport = sayfa.getViewport({ scale: enUzun / Math.max(asil.width, asil.height) });
      const tuval = document.createElement('canvas');
      tuval.width = Math.max(1, Math.round(viewport.width));
      tuval.height = Math.max(1, Math.round(viewport.height));
      await sayfa.render({ canvas: tuval, viewport }).promise;
      const eksik = tam && (await eksikMi(sayfa));
      sayfa.cleanup();
      if (eksik) throw new Error('Sayfa eksik çizildi');
      return tuval;
    },
    kapat() {
      void gorev.destroy();
    },
  };
}
