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
    this.autoScrollFactor = 1.0;
    this.songDurationSec = 0;
    this.playbackRate = 1.0;
    this.isPlaying = false;
    this.onAutoScrollChange = null;
    this._pauseAware = false;
    this._scrollPos = 0;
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

  setSongTiming({ durationSec, playbackRate, isPlaying } = {}) {
    if (typeof durationSec === "number" && Number.isFinite(durationSec)) {
      this.songDurationSec = Math.max(0, durationSec);
    }
    if (typeof playbackRate === "number" && Number.isFinite(playbackRate) && playbackRate > 0) {
      this.playbackRate = playbackRate;
    }
    if (typeof isPlaying === "boolean") {
      this.isPlaying = isPlaying;
      if (isPlaying && this.autoScrollActive) {
        this._pauseAware = true;
        this._lastScrollTs = performance.now();
        this._scrollPos = this.scrollContainer.scrollTop;
      }
    }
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
    const num = Number(val);
    this.autoScrollFactor = Math.max(0.4, Math.min(2.0, Number.isFinite(num) ? num : 1.0));
  }

  _computeScrollPxPerSec() {
    const maxScroll = Math.max(0, this.scrollContainer.scrollHeight - this.scrollContainer.clientHeight);
    if (maxScroll <= 0) return 0;
    if (this.songDurationSec > 0) {
      const activeSpan = Math.max(20, this.songDurationSec * 0.88);
      const basePxPerSec = maxScroll / activeSpan;
      return basePxPerSec * this.autoScrollFactor * this.playbackRate;
    }
    return 6 * this.autoScrollFactor;
  }

  setAutoScroll(enabled) {
    const next = Boolean(enabled);
    if (!next) {
      this.stopAutoScroll();
      return;
    }
    if (this.autoScrollActive) return;
    this.autoScrollActive = true;
    this._pauseAware = this.isPlaying;
    this._scrollPos = this.scrollContainer.scrollTop;
    this._lastScrollTs = performance.now();
    this.onAutoScrollChange?.(true);

    const step = (ts) => {
      if (!this.autoScrollActive) return;
      const dt = Math.min(0.1, (ts - this._lastScrollTs) / 1000);
      this._lastScrollTs = ts;

      if (!(this._pauseAware && !this.isPlaying)) {
        const currentTop = this.scrollContainer.scrollTop;
        // Respect manual user scroll adjustments
        if (Math.abs(currentTop - this._scrollPos) > 3) {
          this._scrollPos = currentTop;
        }
        const pxPerSec = this._computeScrollPxPerSec();
        if (pxPerSec > 0) {
          const maxScroll = Math.max(0, this.scrollContainer.scrollHeight - this.scrollContainer.clientHeight);
          this._scrollPos = Math.min(maxScroll, this._scrollPos + pxPerSec * dt);
          this.scrollContainer.scrollTop = this._scrollPos;
        }
      }
      this._scrollRaf = requestAnimationFrame(step);
    };
    this._scrollRaf = requestAnimationFrame(step);
  }

  stopAutoScroll() {
    const wasActive = this.autoScrollActive;
    this.autoScrollActive = false;
    this._pauseAware = false;
    if (this._scrollRaf) {
      cancelAnimationFrame(this._scrollRaf);
      this._scrollRaf = null;
    }
    if (wasActive) {
      this.onAutoScrollChange?.(false);
    }
  }
}
