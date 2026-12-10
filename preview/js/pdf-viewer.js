import * as pdfjsLib from "../../vendor/pdf.min.mjs";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("../../vendor/pdf.worker.min.mjs", import.meta.url).href;

export class PdfStageViewer {
  constructor(scrollContainer, pagesContainer, emptyStateEl) {
    this.scrollContainer = scrollContainer;
    this.pagesContainer = pagesContainer;
    this.emptyStateEl = emptyStateEl;
    this.pdfDoc = null;
    this.fitMode = true;
    this.manualZoom = 1.0;
    this.nightMode = false;
    this.autoScrollActive = false;
    this.autoScrollSpeed = 3;
    this._scrollRaf = null;
    this._lastScrollTs = 0;
    this._renderToken = 0;

    let resizeTimer = null;
    window.addEventListener("resize", () => {
      if (!this.pdfDoc || !this.fitMode) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        this.rerender();
      }, 180);
    });
  }

  async loadPdf(arrayBuffer) {
    this._renderToken += 1;
    const token = this._renderToken;
    this.stopAutoScroll();
    this.pagesContainer.innerHTML = "";
    this.emptyStateEl.hidden = true;

    const bytes = new Uint8Array(arrayBuffer.slice(0));
    const loadingTask = pdfjsLib.getDocument({ data: bytes });
    this.pdfDoc = await loadingTask.promise;
    if (token !== this._renderToken) return;
    await this.rerender(token);
  }

  clear(message = "Geen PDF beschikbaar voor dit nummer.") {
    this._renderToken += 1;
    this.stopAutoScroll();
    this.pdfDoc = null;
    this.pagesContainer.innerHTML = "";
    this.emptyStateEl.hidden = false;
    const sub = this.emptyStateEl.querySelector(".empty-sub");
    if (sub) sub.textContent = message;
  }

  async rerender(expectedToken = null) {
    if (!this.pdfDoc) return;
    const token = expectedToken ?? ++this._renderToken;
    this.pagesContainer.innerHTML = "";

    const containerWidth = Math.max(280, this.scrollContainer.clientWidth - 36);
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    for (let pageNum = 1; pageNum <= this.pdfDoc.numPages; pageNum += 1) {
      if (token !== this._renderToken) return;
      const page = await this.pdfDoc.getPage(pageNum);
      if (token !== this._renderToken) return;

      const baseVp = page.getViewport({ scale: 1.0 });
      const fitScale = Math.min(2.2, Math.max(0.5, containerWidth / baseVp.width));
      const cssScale = this.fitMode ? fitScale : Math.max(0.5, Math.min(3.0, fitScale * this.manualZoom));
      const viewport = page.getViewport({ scale: cssScale });

      const canvas = document.createElement("canvas");
      canvas.className = "pdf-page-canvas";
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      canvas.setAttribute("aria-label", `Pagina ${pageNum}`);

      this.pagesContainer.appendChild(canvas);

      const ctx = canvas.getContext("2d", { alpha: false });
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      await page.render({ canvasContext: ctx, viewport }).promise;
    }
  }

  zoomIn() {
    this.fitMode = false;
    this.manualZoom = Math.min(2.4, Number((this.manualZoom + 0.15).toFixed(2)));
    return this.rerender();
  }

  zoomOut() {
    this.fitMode = false;
    this.manualZoom = Math.max(0.6, Number((this.manualZoom - 0.15).toFixed(2)));
    return this.rerender();
  }

  zoomFit() {
    this.fitMode = true;
    this.manualZoom = 1.0;
    return this.rerender();
  }

  setNightMode(enabled) {
    this.nightMode = Boolean(enabled);
    this.pagesContainer.classList.toggle("is-night-mode", this.nightMode);
  }

  setAutoScrollSpeed(val) {
    this.autoScrollSpeed = Math.max(1, Math.min(10, Number(val) || 3));
  }

  setAutoScroll(enabled) {
    this.autoScrollActive = Boolean(enabled);
    if (!this.autoScrollActive) {
      this.stopAutoScroll();
      return;
    }
    this._lastScrollTs = performance.now();
    const step = (ts) => {
      if (!this.autoScrollActive) return;
      const dt = Math.min(0.1, (ts - this._lastScrollTs) / 1000);
      this._lastScrollTs = ts;
      const pxPerSec = 10 + this.autoScrollSpeed * 9;
      this.scrollContainer.scrollTop += pxPerSec * dt;
      this._scrollRaf = requestAnimationFrame(step);
    };
    this._scrollRaf = requestAnimationFrame(step);
  }

  stopAutoScroll() {
    this.autoScrollActive = false;
    if (this._scrollRaf) {
      cancelAnimationFrame(this._scrollRaf);
      this._scrollRaf = null;
    }
  }
}
