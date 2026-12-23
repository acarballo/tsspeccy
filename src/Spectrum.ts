import { CPU }           from './cpu/CPU.js'
import { Memory }        from './memory/Memory.js'
import { ULA }           from './ula/ULA.js'
import { Renderer }      from './ula/Renderer.js'
import { FrameLoop }     from './ula/FrameLoop.js'
import { Keyboard }      from './io/Keyboard.js'
import { Kempston }     from './io/Kempston.js'
import { IOBus }         from './io/IOBus.js'
import { Beeper }        from './audio/Beeper.js'
import { TapePlayer }    from './tape/TapePlayer.js'
import { loadSnapshot }               from './snapshot/SnapshotLoader.js'
import { saveZ80, downloadSnapshot }  from './snapshot/SaveSnapshot.js'
import { loadTape }      from './tape/TapeLoader.js'

export class Spectrum {
  readonly mem      : Memory
  readonly keyboard : Keyboard
  readonly kempston : Kempston
  readonly ula      : ULA
  readonly beeper   : Beeper
  readonly tape     : TapePlayer
  readonly io       : IOBus
  readonly cpu      : CPU
  readonly renderer : Renderer
  readonly loop     : FrameLoop

  constructor(canvas: HTMLCanvasElement) {
    this.mem      = new Memory()
    this.keyboard = new Keyboard()
    this.kempston = new Kempston()
    this.ula      = new ULA(this.mem)
    this.beeper   = new Beeper()
    this.tape     = new TapePlayer()
    this.io       = new IOBus(this.keyboard, this.ula, this.beeper, this.tape, this.kempston)
    this.cpu      = new CPU(this.mem, this.io)
    this.renderer = new Renderer(canvas, this.ula)
    this.loop     = new FrameLoop(this.cpu, this.ula, this.renderer, this.beeper, this.io, this.tape, this.keyboard)
  }

  loadROM(rom: Uint8Array): void {
    this.mem.loadROM(rom)
    this.cpu.regs.PC = 0x0000
    this.loop.fastBoot()
  }

  loadSnapshot(data: Uint8Array, filename: string): void {
    const wasRunning = this.loop.isRunning()
    this.loop.stop()
    loadSnapshot(data, filename, {
      regs: this.cpu.regs,
      halted: this.cpu.halted,
      mem: this.mem,
      ula: this.ula,
    })
    this.cpu.halted = false
    if (wasRunning) this.loop.start()
  }

  loadTape(data: Uint8Array, filename: string): void {
    const blocks = loadTape(data, filename)
    this.tape.load(blocks)
  }

  loadGame(
    rom: Uint8Array,
    snapshot?: { data: Uint8Array; filename: string },
    tape?: { data: Uint8Array; filename: string },
    options: { start?: boolean; playTape?: boolean } = {},
  ): void {
    this.loop.stop()
    this.tape.eject()
    this.mem.clear()
    this.cpu.reset()
    this.ula.reset()
    this.keyboard.reset()
    this.kempston.reset()

    this.mem.loadROM(rom)
    if (snapshot) {
      loadSnapshot(snapshot.data, snapshot.filename, {
        regs: this.cpu.regs,
        halted: this.cpu.halted,
        mem: this.mem,
        ula: this.ula,
      })
      this.cpu.halted = false
      this.ula.renderFrame()
      this.renderer.drawFrame()
    } else {
      this.loop.fastBoot()
    }

    if (tape) {
      const blocks = loadTape(tape.data, tape.filename)
      this.tape.load(blocks)
    }

    if (options.start ?? true) {
      this.loop.start()
      if (tape && (options.playTape ?? true)) {
        if (snapshot) {
          this.tape.play()
        } else {
          this.loop.queueKeyMacro([
            // Let the ROM finish booting after fastBoot before typing.
            { keys: [], frames: 30 },
            { keys: ['KeyJ'], frames: 4 },
            { keys: [], frames: 4 },
            { keys: ['AltLeft', 'KeyP'], frames: 4 },
            { keys: [], frames: 4 },
            { keys: ['AltLeft', 'KeyP'], frames: 4 },
            { keys: [], frames: 4 },
            { keys: ['Enter'], frames: 4 },
            { keys: [], frames: 4 },
          ], () => {
            this.tape.rewind()
            this.tape.play()
          })
        }
      }
    }
  }

  /**
   * Load tape at maximum speed without rendering or audio.
   * The emulator pauses, runs silently until tape finishes, then resumes.
   * onProgress and onDone are optional UI callbacks.
   */
  turboLoad(
    onProgress?: (block: number, total: number, description: string) => void,
    onDone?: () => void,
  ): void {
    this.loop.turboLoad(onProgress, onDone)
  }

  start(): void  { this.loop.start() }
  stop(): void   { this.loop.stop() }

  reset(): void {
    this.loop.stop()
    this.tape.stop()
    this.cpu.regs.PC = 0x0000
    this.cpu.halted  = false
    this.cpu.tStates = 0
    this.keyboard.reset()
    this.kempston.reset()
    this.loop.start()
  }

  isRunning(): boolean { return this.loop.isRunning() }

  /**
   * Serialise current state to a .z80 v1 file and trigger a browser download.
   * The emulator keeps running — save is non-destructive.
   */
  saveSnapshot(filename = 'tsspeccy.z80'): void {
    const data = saveZ80({
      regs:   this.cpu.regs,
      halted: this.cpu.halted,
      mem:    this.mem,
      ula:    this.ula,
    })
    downloadSnapshot(data, filename)
  }

  /** Speed multiplier: 1.0 = normal ZX Spectrum speed (PAL ~50.08 Hz) */
  get speed(): number { return this.loop.speedFactor }
  set speed(v: number) {
    const next = Math.max(0.25, Math.min(8, v))
    this.loop.speedFactor = next
    this.beeper.setSpeedFactor(next)
  }

  /** Real measured frames per second (updated once per second) */
  get fps(): number { return this.loop.fps }

  /** CRT filter mode: 'off' | 'scanlines' | 'full' */
  get crt(): string       { return this.renderer.crtMode }
  set crt(v: string)      { this.renderer.crtMode = v as import('./ula/Renderer.js').CRTMode }
}
