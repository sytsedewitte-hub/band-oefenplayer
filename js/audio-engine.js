function createSilentWavUrl(seconds = 4) {
  const sampleRate = 8000;
  const numSamples = Math.max(8000, Math.floor(sampleRate * seconds));
  const dataBytes = numSamples * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const writeStr = (off, s) => {
    for (let i = 0; i < s.length; i += 1) v.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  v.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  v.setUint32(16, 16, true); // PCM chunk size
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  writeStr(36, "data");
  v.setUint32(40, dataBytes, true);
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}

export class DualStemEngine extends EventTarget {
  constructor() {
    super();
    this.ctx = null;
    this.instBuffer = null;
    this.vocBuffer = null;
    this.instSource = null;
    this.vocSource = null;
    this.instGainNode = null;
    this.vocGainNode = null;

    this.duration = 0;
    this.offset = 0;
    this.isPlaying = false;
    this.playbackRate = 1.0;
    this.instGainPct = 100;
    this.vocGainPct = 0;

    this.loopA = null;
    this.loopB = null;
    this.loopEnabled = false;

    this._lastAnchorCtxTime = 0;
    this._rafId = null;
    this._wakeLock = null;
    this._suppressEnded = false;
    this._mediaAudio = null;
    this._mediaUrl = null;
    this._expectedMediaPlaying = false;

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && this.isPlaying) {
          this._acquireWakeLock();
        }
      });
    }
  }

  _ensureMediaBridge() {
    if (this._mediaAudio || typeof Audio === "undefined") return this._mediaAudio;
    this._mediaUrl = createSilentWavUrl(4);
    const audio = new Audio(this._mediaUrl);
    audio.loop = true;
    audio.preload = "auto";
    audio.playsInline = true;
    audio.volume = 1.0;
    audio.muted = false;
    audio.addEventListener("pause", () => {
      if (this._expectedMediaPlaying && this.isPlaying) {
        this.pause();
      }
    });
    audio.addEventListener("play", () => {
      if (!this._expectedMediaPlaying && !this.isPlaying && this.instBuffer) {
        this.play();
      }
    });
    this._mediaAudio = audio;
    return audio;
  }

  _startMediaBridge() {
    const audio = this._ensureMediaBridge();
    if (!audio) return;
    this._expectedMediaPlaying = true;
    if (audio.paused) {
      const p = audio.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {});
      }
    }
  }

  _pauseMediaBridge() {
    this._expectedMediaPlaying = false;
    if (this._mediaAudio && !this._mediaAudio.paused) {
      try {
        this._mediaAudio.pause();
      } catch {
        // Ignore
      }
    }
  }

  _ensureContext() {
    if (!this.ctx) {
      if ("audioSession" in navigator) {
        try {
          navigator.audioSession.type = "playback";
        } catch {
          // Ignore unsupported iOS AudioSession error
        }
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.instGainNode = this.ctx.createGain();
      this.vocGainNode = this.ctx.createGain();
      this.instGainNode.gain.value = this.instGainPct / 100;
      this.vocGainNode.gain.value = this.vocGainPct / 100;
      this.instGainNode.connect(this.ctx.destination);
      this.vocGainNode.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  async _acquireWakeLock() {
    if (!("wakeLock" in navigator) || this._wakeLock) return;
    try {
      this._wakeLock = await navigator.wakeLock.request("screen");
      this._wakeLock.addEventListener("release", () => {
        this._wakeLock = null;
      });
    } catch {
      // Ignore wake lock refusal (battery saver, etc.)
    }
  }

  async _releaseWakeLock() {
    if (this._wakeLock) {
      try {
        await this._wakeLock.release();
      } catch {
        // Ignore
      }
      this._wakeLock = null;
    }
  }

  async loadStems(instArrayBuffer, vocArrayBuffer, { keepMediaSession = false } = {}) {
    this.stop({ keepMediaSession });
    const ctx = this._ensureContext();
    const [instDecoded, vocDecoded] = await Promise.all([
      ctx.decodeAudioData(instArrayBuffer.slice(0)),
      ctx.decodeAudioData(vocArrayBuffer.slice(0)),
    ]);

    this.instBuffer = instDecoded;
    this.vocBuffer = vocDecoded;
    this.duration = Math.min(instDecoded.duration, vocDecoded.duration);
    this.offset = 0;
    this.loopA = null;
    this.loopB = null;
    this.loopEnabled = false;
    this._emitState();
  }

  _stopSourcesOnly() {
    this._suppressEnded = true;
    for (const src of [this.instSource, this.vocSource]) {
      if (src) {
        try {
          src.onended = null;
          src.stop();
          src.disconnect();
        } catch {
          // Already stopped
        }
      }
    }
    this.instSource = null;
    this.vocSource = null;
    this._suppressEnded = false;
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  _syncOffsetNow() {
    if (!this.isPlaying || !this.ctx) return this.offset;
    const elapsed = (this.ctx.currentTime - this._lastAnchorCtxTime) * this.playbackRate;
    this._lastAnchorCtxTime = this.ctx.currentTime;
    let next = this.offset + elapsed;

    if (this._isLoopValid()) {
      const len = this.loopB - this.loopA;
      if (next >= this.loopB && len > 0.05) {
        next = this.loopA + ((next - this.loopA) % len);
      }
    } else if (next >= this.duration) {
      next = this.duration;
    }
    this.offset = Math.max(0, next);
    return this.offset;
  }

  _isLoopValid() {
    return (
      this.loopEnabled &&
      this.loopA !== null &&
      this.loopB !== null &&
      this.loopB - this.loopA >= 0.25
    );
  }

  getCurrentTime() {
    if (!this.isPlaying || !this.ctx) return this.offset;
    return this._syncOffsetNow();
  }

  async play() {
    if (!this.instBuffer || !this.vocBuffer) return;
    this._startMediaBridge();
    const ctx = this._ensureContext();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    if (this.offset >= this.duration - 0.05) {
      this.offset = 0;
    }

    this._stopSourcesOnly();

    const instSrc = ctx.createBufferSource();
    const vocSrc = ctx.createBufferSource();
    instSrc.buffer = this.instBuffer;
    vocSrc.buffer = this.vocBuffer;
    instSrc.playbackRate.value = this.playbackRate;
    vocSrc.playbackRate.value = this.playbackRate;

    if (this._isLoopValid()) {
      instSrc.loop = true;
      vocSrc.loop = true;
      instSrc.loopStart = this.loopA;
      vocSrc.loopStart = this.loopA;
      instSrc.loopEnd = this.loopB;
      vocSrc.loopEnd = this.loopB;
    }

    instSrc.connect(this.instGainNode);
    vocSrc.connect(this.vocGainNode);

    const startAt = ctx.currentTime + 0.02;
    const startOffset = Math.max(0, Math.min(this.offset, Math.max(0, this.duration - 0.02)));

    instSrc.onended = () => {
      if (this._suppressEnded || this._isLoopValid() || !this.isPlaying) return;
      const cur = this.getCurrentTime();
      if (cur >= this.duration - 0.12) {
        this.isPlaying = false;
        this.offset = this.duration;
        this._stopSourcesOnly();
        this._pauseMediaBridge();
        this._releaseWakeLock();
        this._emitState();
        this.dispatchEvent(new CustomEvent("ended"));
      }
    };

    instSrc.start(startAt, startOffset);
    vocSrc.start(startAt, startOffset);

    this.instSource = instSrc;
    this.vocSource = vocSrc;
    this._lastAnchorCtxTime = startAt;
    this.isPlaying = true;
    this._acquireWakeLock();
    this._startTick();
    this._emitState();
  }

  pause() {
    if (!this.isPlaying) return;
    this._syncOffsetNow();
    this._stopSourcesOnly();
    this._pauseMediaBridge();
    this.isPlaying = false;
    this._releaseWakeLock();
    this._emitState();
  }

  stop({ keepMediaSession = false } = {}) {
    this._stopSourcesOnly();
    if (!keepMediaSession) {
      this._pauseMediaBridge();
    }
    this.isPlaying = false;
    this.offset = 0;
    this._releaseWakeLock();
    this._emitState();
  }

  async togglePlay() {
    if (this.isPlaying) {
      this.pause();
    } else {
      await this.play();
    }
  }

  async seek(targetSec) {
    if (!this.instBuffer) return;
    const clamped = Math.max(0, Math.min(this.duration, Number(targetSec) || 0));
    this.offset = clamped;
    if (this.isPlaying) {
      await this.play();
    } else {
      this._emitState();
    }
  }

  async jump(deltaSec) {
    await this.seek(this.getCurrentTime() + deltaSec);
  }

  setVocalGain(pct) {
    this.vocGainPct = Math.max(0, Math.min(100, Number(pct) || 0));
    if (this.ctx && this.vocGainNode) {
      this.vocGainNode.gain.setTargetAtTime(this.vocGainPct / 100, this.ctx.currentTime, 0.015);
    }
    this._emitState();
  }

  setInstGain(pct) {
    this.instGainPct = Math.max(0, Math.min(100, Number(pct) || 0));
    if (this.ctx && this.instGainNode) {
      this.instGainNode.gain.setTargetAtTime(this.instGainPct / 100, this.ctx.currentTime, 0.015);
    }
    this._emitState();
  }

  setPlaybackRate(rate) {
    const nextRate = Math.max(0.5, Math.min(1.5, Number(rate) || 1.0));
    if (this.isPlaying) {
      this._syncOffsetNow();
    }
    this.playbackRate = nextRate;
    if (this.instSource && this.vocSource && this.ctx) {
      this.instSource.playbackRate.setValueAtTime(nextRate, this.ctx.currentTime);
      this.vocSource.playbackRate.setValueAtTime(nextRate, this.ctx.currentTime);
    }
    this._emitState();
  }

  async setLoopPointA(sec = null) {
    this.loopA = sec !== null ? sec : this.getCurrentTime();
    if (this.loopB !== null && this.loopB <= this.loopA) {
      this.loopB = null;
      this.loopEnabled = false;
    }
    if (this.isPlaying && this._isLoopValid()) await this.play();
    this._emitState();
  }

  async setLoopPointB(sec = null) {
    const val = sec !== null ? sec : this.getCurrentTime();
    if (this.loopA === null) {
      this.loopA = Math.max(0, val - 4);
    }
    if (val > this.loopA + 0.25) {
      this.loopB = val;
      this.loopEnabled = true;
      if (this.isPlaying) {
        this.offset = this.loopA;
        await this.play();
      }
    }
    this._emitState();
  }

  async toggleLoop() {
    if (this.loopA === null || this.loopB === null || this.loopB - this.loopA < 0.25) {
      return;
    }
    this.loopEnabled = !this.loopEnabled;
    if (this.isPlaying) {
      await this.play();
    }
    this._emitState();
  }

  async clearLoop() {
    this.loopA = null;
    this.loopB = null;
    this.loopEnabled = false;
    if (this.isPlaying) {
      await this.play();
    }
    this._emitState();
  }

  _startTick() {
    const tick = () => {
      if (!this.isPlaying) return;
      this.dispatchEvent(
        new CustomEvent("timeupdate", {
          detail: { currentTime: this.getCurrentTime(), duration: this.duration },
        })
      );
      this._rafId = requestAnimationFrame(tick);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  _emitState() {
    this.dispatchEvent(
      new CustomEvent("statechange", {
        detail: {
          isPlaying: this.isPlaying,
          currentTime: this.offset,
          duration: this.duration,
          playbackRate: this.playbackRate,
          instGainPct: this.instGainPct,
          vocGainPct: this.vocGainPct,
          loopA: this.loopA,
          loopB: this.loopB,
          loopEnabled: this.loopEnabled,
        },
      })
    );
  }
}
