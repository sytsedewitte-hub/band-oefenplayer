import SignalsmithStretch from "../vendor/SignalsmithStretch.mjs";

SignalsmithStretch.moduleUrl = new URL("../vendor/SignalsmithStretch.mjs", import.meta.url).href;

const STRETCH_CONFIG = {
  blockMs: 120,
  intervalMs: 30,
  splitComputation: true,
};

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
    this.mixBus = null;
    this.outputGainNode = null;

    this.stretchNode = null;
    this._stretchInitPromise = null;
    this._stretchConnected = false;
    this._stretchFailed = false;
    this._routingToken = 0;
    this._playToken = 0;

    this.duration = 0;
    this.offset = 0;
    this.isPlaying = false;
    this.playbackRate = 1.0;
    this.semitones = 0;
    this.instGainPct = 100;
    this.vocGainPct = 0;

    this.loopA = null;
    this.loopB = null;
    this.loopEnabled = false;

    this._lastAnchorCtxTime = 0;
    this._rafId = null;
    this._wakeLock = null;
    this._suppressEnded = false;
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
      this.mixBus = this.ctx.createGain();
      this.outputGainNode = this.ctx.createGain();

      // Force true stereo 2-channel bus so SignalsmithStretch never receives mono or silent extra channels
      this.mixBus.channelCount = 2;
      this.mixBus.channelCountMode = "explicit";
      this.mixBus.channelInterpretation = "speakers";

      this.instGainNode.gain.value = this.instGainPct / 100;
      this.vocGainNode.gain.value = this.vocGainPct / 100;
      this.mixBus.gain.value = 1;
      this.outputGainNode.gain.value = 1;

      this.instGainNode.connect(this.mixBus);
      this.vocGainNode.connect(this.mixBus);
      this.mixBus.connect(this.outputGainNode);
      this.outputGainNode.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  _needsStretch() {
    if (this._stretchFailed) return false;
    return this.semitones !== 0 || Math.abs(this.playbackRate - 1.0) > 1e-4;
  }

  _effectiveSemitones() {
    const tempoComp = this.playbackRate > 0 ? -12 * Math.log2(this.playbackRate) : 0;
    return this.semitones + tempoComp;
  }

  async _ensureStretchNode() {
    if (this.stretchNode) return this.stretchNode;
    if (this._stretchFailed || !this.ctx?.audioWorklet) {
      if (!this._stretchFailed) {
        this._stretchFailed = true;
        this.dispatchEvent(
          new CustomEvent("warning", { detail: "Transponeren wordt niet ondersteund door deze browser." })
        );
      }
      return null;
    }

    if (!this._stretchInitPromise) {
      this._stretchInitPromise = (async () => {
        try {
          const node = await SignalsmithStretch(this.ctx, {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2],
          });
          node.onprocessorerror = (err) => {
            console.warn("SignalsmithStretch processorerror:", err);
          };
          await node.configure(STRETCH_CONFIG);
          this.stretchNode = node;
          return node;
        } catch (err) {
          console.warn("SignalsmithStretch initialisatie mislukt:", err);
          this._stretchFailed = true;
          this.dispatchEvent(
            new CustomEvent("warning", { detail: "Transponeren kon niet worden geladen; originele audio blijft actief." })
          );
          return null;
        } finally {
          this._stretchInitPromise = null;
        }
      })();
    }
    return this._stretchInitPromise;
  }

  async _applyRouting({ resetStretch = false, activate = this.isPlaying } = {}) {
    if (!this.ctx || !this.mixBus || !this.outputGainNode) return;
    const tok = ++this._routingToken;

    if (this._needsStretch()) {
      const node = await this._ensureStretchNode();
      if (tok !== this._routingToken || !node || !this._needsStretch()) return;

      if (!this._stretchConnected) {
        try {
          this.mixBus.disconnect(this.outputGainNode);
        } catch {
          // Ignore if already disconnected
        }
        this.mixBus.connect(node);
        node.connect(this.outputGainNode);
        this._stretchConnected = true;
      }

      if (resetStretch) {
        await node.configure(STRETCH_CONFIG);
        if (tok !== this._routingToken || !this._stretchConnected) return;
      }

      if (activate) {
        await node.schedule({
          active: true,
          semitones: this._effectiveSemitones(),
          tonalityHz: 8000,
        });
      } else {
        await node.stop();
      }
    } else if (this._stretchConnected) {
      try {
        this.mixBus.disconnect(this.stretchNode);
      } catch {
        // Ignore
      }
      try {
        this.stretchNode.disconnect(this.outputGainNode);
      } catch {
        // Ignore
      }
      this.mixBus.connect(this.outputGainNode);
      this._stretchConnected = false;
      if (this.stretchNode) {
        try {
          await this.stretchNode.stop();
        } catch {
          // Ignore
        }
      }
    }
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

  async loadStems(instArrayBuffer, vocArrayBuffer) {
    this.stop();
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
    const playTok = ++this._playToken;
    const ctx = this._ensureContext();
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    if (playTok !== this._playToken) return;

    if (this.offset >= this.duration - 0.05) {
      this.offset = 0;
    }

    this._stopSourcesOnly();
    await this._applyRouting({ resetStretch: true, activate: true });
    if (playTok !== this._playToken) return;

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

    this.outputGainNode.gain.cancelScheduledValues(ctx.currentTime);
    this.outputGainNode.gain.setValueAtTime(0, ctx.currentTime);
    this.outputGainNode.gain.setValueAtTime(0, startAt);
    this.outputGainNode.gain.linearRampToValueAtTime(1, startAt + 0.015);

    instSrc.onended = () => {
      if (this._suppressEnded || this._isLoopValid() || !this.isPlaying) return;
      const cur = this.getCurrentTime();
      if (cur >= this.duration - 0.12) {
        const endTok = this._playToken;
        this.isPlaying = false;
        this.offset = this.duration;
        this._stopSourcesOnly();
        this._releaseWakeLock();
        if (this._stretchConnected && this.stretchNode) {
          setTimeout(() => {
            if (!this.isPlaying && this._stretchConnected && this.stretchNode && this._playToken === endTok) {
              this.stretchNode.stop().catch(() => {});
            }
          }, 180);
        }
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
    this._playToken += 1;
    this._routingToken += 1;
    if (!this.isPlaying) return;
    this._syncOffsetNow();
    if (this.ctx && this.outputGainNode) {
      this.outputGainNode.gain.cancelScheduledValues(this.ctx.currentTime);
      this.outputGainNode.gain.setTargetAtTime(0, this.ctx.currentTime, 0.004);
    }
    this._stopSourcesOnly();
    if (this._stretchConnected && this.stretchNode) {
      this.stretchNode.stop().catch(() => {});
    }
    this.isPlaying = false;
    this._releaseWakeLock();
    this._emitState();
  }

  stop() {
    this._playToken += 1;
    this._routingToken += 1;
    if (this.ctx && this.outputGainNode) {
      this.outputGainNode.gain.cancelScheduledValues(this.ctx.currentTime);
      this.outputGainNode.gain.setTargetAtTime(0, this.ctx.currentTime, 0.004);
    }
    this._stopSourcesOnly();
    if (this._stretchConnected && this.stretchNode) {
      this.stretchNode.stop().catch(() => {});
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
    if (this.isPlaying) {
      this._applyRouting({ resetStretch: false, activate: true });
    } else if (this._stretchConnected && !this._needsStretch()) {
      this._applyRouting({ resetStretch: false, activate: false });
    }
    this._emitState();
  }

  async setSemitones(semitones) {
    const next = Math.max(-12, Math.min(12, Math.round(Number(semitones) || 0)));
    this.semitones = next;
    this._emitState();
    if (this.isPlaying) {
      await this._applyRouting({ resetStretch: false, activate: true });
    } else if (this._stretchConnected && !this._needsStretch()) {
      await this._applyRouting({ resetStretch: false, activate: false });
    }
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
          semitones: this.semitones,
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
