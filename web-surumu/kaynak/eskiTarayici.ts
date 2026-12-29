/** Safari 17.4'ten eski tarayıcılarda olmayan, PDF.js'in kullandığı tek parça. PDF.js'ten önce yüklenmeli. */
Promise.withResolvers ??= function <T>() {
  let resolve!: (deger: T | PromiseLike<T>) => void;
  let reject!: (neden?: unknown) => void;
  const promise = new Promise<T>((coz, reddet) => {
    resolve = coz;
    reject = reddet;
  });
  return { promise, resolve, reject };
};
