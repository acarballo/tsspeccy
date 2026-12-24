/**
 * IOBus — ZX Spectrum 48K/128K I/O decoding.
 *
 * Port 0xFE write: bits 2-0 = border, bit 3 = MIC, bit 4 = EAR/beeper
 * Port 0xFE read:  bits 4-0 = keyboard, bit 6 = EAR input (tape)
 * 128K only:
 *   0x7FFD: memory paging register
 *   0xFFFD / 0xBFFD: AY register select / data
 *
 * The ULA responds to any even port (A0=0).
 */
import type { Memory }    from '../memory/Memory.js'
import { Keyboard }    from './Keyboard.js'
import { ULA }         from '../ula/ULA.js'
import { Beeper }      from '../audio/Beeper.js'
import { TapePlayer }  from '../tape/TapePlayer.js'
import { Kempston, KEMPSTON_PORT } from './Kempston.js'
import type { AY38912 } from '../audio/AY.js'

export class IOBus {
  currentTstate = 0

  constructor(
    private readonly keyboard:    Keyboard,
    private readonly ula:         ULA,
    private readonly beeper?:     Beeper,
    private readonly tape?:       TapePlayer,
    private readonly kempston?:   Kempston,
    private readonly memory?:     Memory,
    private readonly ay?:         AY38912,
  ) {}

  read(port: number): number {
    // Kempston joystick: port 0x1F
    if ((port & 0xff) === KEMPSTON_PORT) {
      return this.kempston?.read() ?? 0x00
    }

    if (this.memory?.model === '128') {
      if ((port & 0xffff) === 0x7ffd) {
        return this.memory.readPort7FFD()
      }
      if (this.ay) {
        const masked = port & 0xc002
        if (masked === 0x8000 && (port & 0x0001) !== 0) {
          return this.ay.readData()
        }
        if (masked === 0xc000 && (port & 0x0001) !== 0) {
          return 0xff // register-select port is write-only
        }
      }
    }

    if ((port & 0x01) === 0) {
      const portHigh = (port >> 8) & 0xff
      // Keyboard: bits 4-0 (0 = pressed)
      const keys = this.keyboard.read(portHigh)
      // EAR input: bit 6 from tape player (or 1 if no tape)
      const ear  = this.tape?.isPlaying() ? this.tape.earBit() : 0x40
      // Combine: keep keyboard bits, replace bit 6 with EAR
      return (keys & ~0x40) | ear
    }
    return 0xff
  }

  write(port: number, value: number): void {
    if (this.memory?.model === '128') {
      if ((port & 0xffff) === 0x7ffd) {
        this.memory.writePort7FFD(value)
        return
      }
      if (this.ay) {
        const masked = port & 0xc002
        if (masked === 0xc000 && (port & 0x0001) !== 0) {
          this.ay.selectRegister(value)
          return
        }
        if (masked === 0x8000 && (port & 0x0001) !== 0) {
          this.ay.writeData(value)
          return
        }
      }
    }

    if ((port & 0x01) === 0) {
      this.ula.writePort(value)
      this.beeper?.writePort(value, this.currentTstate)
    }
  }
}
