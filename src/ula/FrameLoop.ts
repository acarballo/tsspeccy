import { CPU }                    from '../cpu/CPU.js'
import { ULA, TIMING_48K } from './ULA.js'
import { Renderer }               from './Renderer.js'
import { Beeper }                 from '../audio/Beeper.js'
import { IOBus }                  from '../io/IOBus.js'
import type { Keyboard }          from '../io/Keyboard.js'
import { TapePlayer }             from '../tape/TapePlayer.js'

export interface KeyMacroStep {
  keys: string[]
  frames: number
}

/**
 * FrameLoop
 *
 * Runs the emulator at exactly 50 Hz using a wall-clock scheduler.
 *
 * Problem with naive requestAnimationFrame:
 *   - rAF fires at 60 Hz on modern displays
 *   - Each call executes one Spectrum frame (69888 T-states)
 *   - Result: emulator runs at 60/50 = 120% real speed
 *
 * Solution: track real elapsed time with performance.now().
 *   - Target: one frame every FRAME_MS = 69888 / 3.5 MHz ≈ 19.968 ms (~50.08 Hz PAL)
 *   - Each rAF tick computes how many frames are due and runs them
 *   - If we're behind, we catch up (up to maxCatchup frames)
 *   - If we're ahead, we skip rendering and wait for next tick
 *
 * Speed control:
 *   - speedFactor = 1.0 → real ZX Spectrum PAL speed (~50.08 Hz)
 *   - speedFactor = 2.0 → double speed (fast loading)
 *   - speedFactor = 0.5 → half speed (slow motion)
 */

export const PAL_FRAME_RATE = TIMING_48K.frameRate // ~50.0801 Hz (48K)
const FRAME_MS          = 1000 / PAL_FRAME_RATE // ~19.968 ms per frame
const MAX_CATCHUP       = 4    // normal-speed catch-up cap per rAF tick
const MAX_CATCHUP_FAST  = 8    // higher-speed catch-up cap (e.g. x8 on 60 Hz)

export class FrameLoop {
  private running     = false
  private rafId       = 0
  private lastTime    = 0       // performance.now() of last tick
  private frameDebt   = 0       // accumulated ms we owe

  /** Speed multiplier: 1.0 = normal, 2.0 = double, 0.5 = half */
  private _speedFactor = 1.0

  get speedFactor(): number { return this._speedFactor }

  set speedFactor(value: number) {
    if (!Number.isFinite(value) || value <= 0) return
    this._speedFactor = value
    this.frameDebt = 0
    if (this.running) this.lastTime = performance.now()
  }

  private get maxCatchup(): number {
    return this._speedFactor > 4 ? MAX_CATCHUP_FAST : MAX_CATCHUP
  }

  // ── Real FPS counter ─────────────────────────────────────────────
  private fpsFrameCount = 0
  private fpsWindowStart = 0
  /** Frames per second measured over the last second. Updated each second. */
  fps = 0

  private keyMacro: {
    steps: KeyMacroStep[]
    index: number
    framesLeft: number
    activeKeys: string[]
    onDone?: (() => void) | undefined
  } | null = null

  private tapePausedForInput = false

  constructor(
    private readonly cpu:      CPU,
    private readonly ula:      ULA,
    private readonly renderer: Renderer,
    private readonly beeper:   Beeper,
    private readonly io:       IOBus,
    private readonly tape:     TapePlayer,
    private readonly keyboard: Keyboard,
  ) {}

  /** Type a sequence of key presses, one step per emulated frame count. */
  queueKeyMacro(steps: KeyMacroStep[], onDone?: () => void): void {
    this.clearKeyMacro()
    if (steps.length === 0) { onDone?.(); return }

    const first = steps[0]!
    this.keyMacro = {
      steps,
      index: 0,
      framesLeft: Math.max(1, first.frames),
      activeKeys: [...first.keys],
      onDone,
    }
    for (const key of first.keys) this.keyboard.keyDown(key)
  }

  clearKeyMacro(): void {
    if (!this.keyMacro) return
    for (const key of this.keyMacro.activeKeys) this.keyboard.keyUp(key)
    this.keyMacro = null
  }

  private advanceKeyMacro(): void {
    const macro = this.keyMacro
    if (!macro) return

    macro.framesLeft--
    if (macro.framesLeft > 0) return

    for (const key of macro.activeKeys) this.keyboard.keyUp(key)
    macro.index++
    if (macro.index >= macro.steps.length) {
      this.keyMacro = null
      macro.onDone?.()
      return
    }

    const next = macro.steps[macro.index]!
    macro.framesLeft = Math.max(1, next.frames)
    macro.activeKeys = [...next.keys]
    for (const key of next.keys) this.keyboard.keyDown(key)
  }

  // ─────────────────────────────────────────────────────────────────
  // Fast-boot: run silently until ROM init done
  // ─────────────────────────────────────────────────────────────────

  fastBoot(maxFrames = 150): void {
    for (let f = 0; f < maxFrames; f++) {
      this.ula.startFrame()
      this.cpu.interrupt()
      let t = 0
      while (t < this.ula.tstatesPerFrame) {
        const stepped = this.cpu.step()
        this.ula.advance(stepped)
        t += stepped
      }
      if (this.cpu.regs.IFF1 && this.cpu.regs.IM === 1) break
    }
    this.ula.renderFrame()
    this.renderer.drawFrame()
  }

  // ─────────────────────────────────────────────────────────────────
  // Turbo load: run tape at max speed without rendering/audio
  //
  // Executes CPU frames as fast as possible until tape finishes.
  // Work is split into ~50ms chunks via setTimeout to keep the
  // browser responsive and allow UI updates between chunks.
  //
  // onProgress(blockIndex, totalBlocks) — called after each chunk
  // onDone()                            — called when tape finishes
  // ─────────────────────────────────────────────────────────────────

  /** Max real-time ms to spend per chunk before yielding to browser */
  private static readonly TURBO_CHUNK_MS = 50

  /** Max frames to run in turbo mode (safety limit ~5 minutes of tape) */
  private static readonly TURBO_MAX_FRAMES = 50 * 60 * 5

  turboLoad(
    onProgress?: (block: number, total: number, description: string) => void,
    onDone?: () => void,
  ): void {
    if (!this.tape.isLoaded()) { onDone?.(); return }

    // Pause normal loop during turbo — we drive CPU ourselves
    const wasRunning = this.running
    if (wasRunning) this.stop()

    // Ensure tape is playing
    if (this.tape.state !== 'playing') this.tape.play()

    let framesRun = 0

    // After tape finishes, keep running until CPU leaves ROM (PC >= 0x4000)
    // This allows games to complete their post-load initialisation
    // (drawing title screens via ROM routines etc.) before we hand back.
    const POST_LOAD_MAX = 3000  // max extra frames after tape ends (~60s at 50Hz)
    let tapeFinished    = false
    let postLoadFrames  = 0
    let stableFrames    = 0

    const runChunk = (): void => {
      const chunkStart = performance.now()

      while (true) {
        // Tape just finished — start post-load countdown
        if (!tapeFinished &&
            (this.tape.state === 'finished' || this.tape.state === 'stopped')) {
          tapeFinished = true
        }

        // Post-load: keep running until the game is stable in RAM.
        // We wait for PC in RAM + IFF1 enabled for 5 consecutive frames,
        // which indicates the game is in its main loop (not still initialising).
        // OR timeout after POST_LOAD_MAX frames.
        if (tapeFinished) {
          const inGame = this.cpu.regs.PC >= 0x4000
          const stable = inGame && this.cpu.regs.IFF1
          if (stable) stableFrames++
          else        stableFrames = 0

          if (stableFrames >= 5 || postLoadFrames >= POST_LOAD_MAX) {
            this.ula.renderFrame()
            this.renderer.drawFrame()
            if (wasRunning) this.start()
            onDone?.()
            return
          }
          postLoadFrames++
        }

        // Safety limit
        if (framesRun >= FrameLoop.TURBO_MAX_FRAMES) {
          if (wasRunning) this.start()
          onDone?.()
          return
        }

        // Run one frame silently (no beeper, no render)
        this.ula.startFrame()
        this.cpu.interrupt()
        let t = 0
        while (t < this.ula.tstatesPerFrame) {
          const stepped = this.cpu.step()
          this.ula.advance(stepped)
          this.tape.advanceTstates(stepped)
          t += stepped
        }
        framesRun++

        // Yield to browser every TURBO_CHUNK_MS of real time
        if (performance.now() - chunkStart >= FrameLoop.TURBO_CHUNK_MS) {
          // Report progress
          const block = this.tape.blockIndex
          const desc  = tapeFinished
            ? `Initialising… (${postLoadFrames}/${POST_LOAD_MAX})`
            : this.tape.currentBlock()?.description ?? ''
          onProgress?.(block, this.tape.totalBlocks(), desc)
          // Render current frame so user can see loading progress
          this.ula.renderFrame()
          this.renderer.drawFrame()
          // Schedule next chunk
          setTimeout(runChunk, 0)
          return
        }
      }
    }

    setTimeout(runChunk, 0)
  }

  // ─────────────────────────────────────────────────────────────────
  // Lifecycle
  // ─────────────────────────────────────────────────────────────────

  start(): void {
    if (this.running) return
    this.running  = true
    this.lastTime = performance.now()
    this.fpsWindowStart = performance.now()
    this.fpsFrameCount = 0
    this.fps = 0
    this.frameDebt = 0
    this.beeper.start()
    this.rafId = requestAnimationFrame(this.tick)
  }

  stop(): void {
    this.running = false
    cancelAnimationFrame(this.rafId)
    this.clearKeyMacro()
    this.tapePausedForInput = false
    this.beeper.stop()
  }

  isRunning(): boolean { return this.running }

  // ─────────────────────────────────────────────────────────────────
  // Main loop tick — called by rAF (60 Hz on most displays)
  // ─────────────────────────────────────────────────────────────────

  private tick = (now: number): void => {
    if (!this.running) return

    this.beeper.resume()

    // How much real time has passed since last tick?
    const elapsed = now - this.lastTime
    this.lastTime = now

    // Clamp elapsed and debt to avoid huge catch-up after tab switch / breakpoint
    const frameMs = 1000 / this.ula.frameRate
    const maxCatchup = this.maxCatchup
    const maxDebt = frameMs * maxCatchup
    const clampedElapsed = Math.min(elapsed, maxDebt)
    this.frameDebt = Math.min(this.frameDebt + clampedElapsed * this.speedFactor, maxDebt)

    // Run as many emulated frames as the debt allows
    let framesRun = 0
    while (this.frameDebt >= frameMs && framesRun < maxCatchup) {
      this.runOneFrame()
      this.frameDebt -= frameMs
      framesRun++
    }

    // Always render after running (even if 0 frames ran, keep display alive)
    if (framesRun > 0) {
      this.ula.renderFrame()
      this.renderer.drawFrame()
      this.fpsFrameCount += framesRun
    }

    // Update FPS once per second of real time
    const fpsElapsed = now - this.fpsWindowStart
    if (fpsElapsed >= 1000) {
      this.fps = Math.round(this.fpsFrameCount * 1000 / fpsElapsed)
      this.fpsFrameCount = 0
      this.fpsWindowStart = now
    }

    this.rafId = requestAnimationFrame(this.tick)
  }

  // ─────────────────────────────────────────────────────────────────
  // Execute exactly one emulated frame (69888 T-states)
  // ─────────────────────────────────────────────────────────────────

  private runOneFrame(): void {
    this.ula.startFrame()
    this.cpu.interrupt()

    let tStates = 0
    while (tStates < this.ula.tstatesPerFrame) {
      this.io.currentTstate = tStates
      const stepped = this.cpu.step()
      this.ula.advance(stepped)
      this.tape.advanceTstates(stepped)
      tStates += stepped
    }

    this.beeper.endFrame(tStates)
    this.advanceKeyMacro()
    this.updateTapeInputPause()
  }

  /**
   * Some tape loaders stop and wait for keyboard input while the tape is still
   * playing (e.g. BASIC POKE menus), and multi-load games return to a ROM wait
   * routine on their title/menu screens before requesting the next tape block.
   * Pause the tape there and resume only when the ROM tape loader is actually
   * waiting for data again (PC in LD-BYTES), so the next block is not missed.
   */
  private updateTapeInputPause(): void {
    const pc = this.cpu.regs.PC
    const waitingForInput =
      pc === 0x15de || pc === 0x162c || // BASIC keyboard wait
      pc === 0x1f3d || pc === 0x1f3e    // ROM PAUSE/delay loop (HALT + frame wait)
    const inTapeLoader = pc >= 0x0556 && pc <= 0x0600 // ROM LD-BYTES

    if (this.tapePausedForInput) {
      if (this.tape.state !== 'paused') {
        // The user resumed/stopped the tape manually.
        this.tapePausedForInput = false
        return
      }
      if (inTapeLoader) {
        this.tape.play()
        this.tapePausedForInput = false
      }
      return
    }

    if (waitingForInput && this.tape.state === 'playing') {
      this.tape.pause()
      this.tapePausedForInput = true
    }
  }
}
