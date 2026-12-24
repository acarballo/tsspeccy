/**
 * Beeper
 *
 * The ZX Spectrum 48K beeper is a 1-bit speaker driven by bit 4 of
 * port 0xFE. Every time the CPU writes to that port, the speaker
 * toggles between two voltage levels, producing a square wave.
 *
 * Audio chain:
 *   ScriptProcessor → HighPass (DC removal) → LowPass (speaker sim)
 *                   → DynamicsCompressor (loudness) → Gain → destination
 *
 * Filter presets simulate different output devices:
 *   'raw'      — unfiltered square wave (original behaviour)
 *   'tv'       — small TV speaker (most authentic for 48K era)
 *   'monitor'  — monitor speaker, slightly warmer
 *   'warm'     — enhanced bass, pleasantly rounded
 */

import type { AY38912 } from './AY.js'
import type { SpectrumModel } from '../memory/Memory.js'

const TSTATE_RATE = 3_500_000
const TSTATE_RATE_128 = 3_546_894
const BUFFER_SIZE = 2048

export type AudioPreset = 'raw' | 'tv' | 'monitor' | 'warm'

interface PresetConfig {
  label:       string
  highpassHz:  number    // DC-block / low rumble cutoff
  lowpassHz:   number    // speaker bandwidth limit
  lowpassQ:    number    // resonance at cutoff (slight peak = speaker cone)
  gain:        number    // output level
  compress:    boolean   // enable dynamics compressor
}

const PRESETS: Record<AudioPreset, PresetConfig> = {
  raw: {
    label: 'Raw (square wave)',
    highpassHz: 0,
    lowpassHz:  20000,
    lowpassQ:   0.5,
    gain:       0.30,
    compress:   false,
  },
  tv: {
    label: 'TV speaker (authentic)',
    highpassHz: 300,    // small TV had poor bass response
    lowpassHz:  3500,   // TV speaker top end limited ~3-4 kHz
    lowpassQ:   1.8,    // slight resonance at cutoff (boxy TV sound)
    gain:       0.55,
    compress:   true,
  },
  monitor: {
    label: 'Monitor speaker',
    highpassHz: 120,    // removes DC and very low rumble
    lowpassHz:  6000,   // wider bandwidth than TV
    lowpassQ:   1.2,
    gain:       0.45,
    compress:   true,
  },
  warm: {
    label: 'Warm (enhanced bass)',
    highpassHz: 60,     // allow more bass through
    lowpassHz:  4500,
    lowpassQ:   0.8,    // gentle rolloff, no resonance peak
    gain:       0.50,
    compress:   true,
  },
}

export class Beeper {
  private ctx:        AudioContext | null = null
  private processor:  ScriptProcessorNode | null = null
  private gainNode:   GainNode | null = null
  private highpass:   BiquadFilterNode | null = null
  private lowpass:    BiquadFilterNode | null = null
  private compressor: DynamicsCompressorNode | null = null

  private level = 0
  private transitions: Array<{ tstate: number; level: number }> = []
  private tstatesPerFrame: number
  private muted = false
  private tstateRate = TSTATE_RATE
  private ay: AY38912 | null = null
  private ayEnabled = false

  /** Current audio preset */
  preset: AudioPreset = 'tv'

  /** Master volume 0–1 */
  volume = 0.8

  constructor(tstatesPerFrame = 69888) {
    this.tstatesPerFrame = tstatesPerFrame
  }

  // ─────────────────────────────────────────────────────────────────
  // Lifecycle
  // ─────────────────────────────────────────────────────────────────

  start(): void {
    if (this.ctx) return
    this.ctx = new AudioContext()
    this.resetTimeline()
    this.buildChain()
  }

  /** Mute audio outside real-time (x1) speed and reset the audio timeline. */
  setSpeedFactor(speed: number): void {
    const muted = speed !== 1
    if (muted === this.muted) return
    this.muted = muted
    this.resetTimeline()
    this.updateGain()
  }

  private resetTimeline(): void {
    this.totalTstates      = 0
    this.bufferStartTstate = 0
    this.transitions       = []
    this.level             = 0
  }

  private updateGain(): void {
    if (!this.gainNode || !this.ctx) return
    const cfg = PRESETS[this.preset]
    const gain = this.muted ? 0 : cfg.gain * this.volume
    this.gainNode.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.01)
  }

  attachAY(ay: AY38912): void {
    this.ay = ay
  }

  setModel(model: SpectrumModel): void {
    this.tstateRate = model === '128' ? TSTATE_RATE_128 : TSTATE_RATE
    this.ayEnabled = model === '128' && this.ay !== null
  }

  stop(): void {
    this.processor?.disconnect()
    this.highpass?.disconnect()
    this.lowpass?.disconnect()
    this.compressor?.disconnect()
    this.gainNode?.disconnect()
    this.ctx?.close()
    this.ctx        = null
    this.processor  = null
    this.highpass   = null
    this.lowpass    = null
    this.compressor = null
    this.gainNode = null
    this.resetTimeline()
  }

  resume(): void { this.ctx?.resume() }
  isRunning(): boolean { return this.ctx !== null }

  /** Apply a new preset (can be called while running) */
  applyPreset(preset: AudioPreset): void {
    this.preset = preset
    if (!this.ctx) return
    const cfg = PRESETS[preset]

    if (this.highpass) {
      this.highpass.frequency.setTargetAtTime(cfg.highpassHz || 1, this.ctx.currentTime, 0.01)
    }
    if (this.lowpass) {
      this.lowpass.frequency.setTargetAtTime(cfg.lowpassHz, this.ctx.currentTime, 0.01)
      this.lowpass.Q.setTargetAtTime(cfg.lowpassQ, this.ctx.currentTime, 0.01)
    }
    this.updateGain()
  }

  /** Set master volume 0–1 */
  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v))
    this.updateGain()
  }

  static presetList(): Array<{ id: AudioPreset; label: string }> {
    return (Object.keys(PRESETS) as AudioPreset[]).map(id => ({
      id, label: PRESETS[id].label,
    }))
  }

  // ─────────────────────────────────────────────────────────────────
  // Audio chain builder
  // ─────────────────────────────────────────────────────────────────

  private buildChain(): void {
    if (!this.ctx) return
    const cfg = PRESETS[this.preset]

    // 1. ScriptProcessor — synthesises the square wave
    this.processor = this.ctx.createScriptProcessor(BUFFER_SIZE, 0, 1)
    this.processor.onaudioprocess = (e) => this.fill(e)

    // 2. High-pass — removes DC component and very low frequencies
    //    DC offset in a square wave causes clicks when the level
    //    changes and can saturate the next filter stage
    this.highpass = this.ctx.createBiquadFilter()
    this.highpass.type = 'highpass'
    this.highpass.frequency.value = cfg.highpassHz || 1
    this.highpass.Q.value = 0.707  // Butterworth (flat passband)

    // 3. Low-pass — simulates speaker bandwidth
    //    The resonance peak (Q > 1) adds a slight "honk" at the
    //    cutoff frequency, characteristic of small speakers
    this.lowpass = this.ctx.createBiquadFilter()
    this.lowpass.type = 'lowpass'
    this.lowpass.frequency.value = cfg.lowpassHz
    this.lowpass.Q.value = cfg.lowpassQ

    // 4. Dynamics compressor — limits peaks, adds perceived loudness
    this.compressor = this.ctx.createDynamicsCompressor()
    this.compressor.threshold.value = -18   // dB
    this.compressor.knee.value       = 6
    this.compressor.ratio.value      = 4
    this.compressor.attack.value     = 0.003
    this.compressor.release.value    = 0.15

    // 5. Gain — final volume control
    this.gainNode = this.ctx.createGain()
    this.gainNode.gain.value = this.muted ? 0 : cfg.gain * this.volume

    // Connect chain
    this.processor.connect(this.highpass)
    this.highpass.connect(this.lowpass)

    if (cfg.compress) {
      this.lowpass.connect(this.compressor)
      this.compressor.connect(this.gainNode)
    } else {
      this.lowpass.connect(this.gainNode)
    }

    this.gainNode.connect(this.ctx.destination)
  }

  // ─────────────────────────────────────────────────────────────────
  // Port write / frame callbacks
  // ─────────────────────────────────────────────────────────────────

  writePort(value: number, frameTstate: number): void {
    const newLevel = (value >> 4) & 1
    if (newLevel === this.level) return
    this.level = newLevel
    if (this.muted) return
    // Store absolute T-state so fill() can compare regardless of
    // how many frames have elapsed since this transition was queued
    this.transitions.push({ tstate: this.totalTstates + frameTstate, level: newLevel })
  }

  /** Total T-states elapsed across all frames — used for absolute timing */
  private totalTstates = 0
  /** T-state position of the start of the current audio buffer */
  private bufferStartTstate = 0

  endFrame(frameTstates: number): void {
    this.totalTstates += frameTstates
  }

  // ─────────────────────────────────────────────────────────────────
  // ScriptProcessorNode callback
  // ─────────────────────────────────────────────────────────────────

  private fill(e: AudioProcessingEvent): void {
    if (!this.ctx) return
    const out              = e.outputBuffer.getChannelData(0)
    const sampleRate       = this.ctx.sampleRate
    const tstatesPerSample = this.tstateRate / sampleRate
    const ayTicksPerSample = this.ayEnabled ? (this.tstateRate / 2) / sampleRate : 0
    const bufLen           = out.length

    if (this.muted) {
      out.fill(0)
      this.bufferStartTstate += bufLen * tstatesPerSample
      return
    }

    let currentLevel = this.level
    let ti = 0

    for (let i = 0; i < bufLen; i++) {
      // Absolute T-state position of this sample
      const sampleTstate = this.bufferStartTstate + i * tstatesPerSample

      // Apply transitions that fall before this sample
      while (ti < this.transitions.length) {
        const t = this.transitions[ti]!
        if (t.tstate <= sampleTstate) {
          currentLevel = t.level
          ti++
        } else break
      }

      out[i] = currentLevel === 1 ? 0.5 : -0.5
      if (this.ayEnabled && this.ay) {
        out[i] = (out[i] ?? 0) + this.ay.nextSample(ayTicksPerSample) * 0.5
      }
    }

    this.transitions.splice(0, ti)

    // Advance buffer start by the number of T-states this buffer covers
    this.bufferStartTstate += bufLen * tstatesPerSample
  }
}