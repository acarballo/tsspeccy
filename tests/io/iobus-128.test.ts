import { describe, it, expect } from 'vitest'
import { IOBus } from '../../src/io/IOBus.js'
import { Memory } from '../../src/memory/Memory.js'
import { ULA } from '../../src/ula/ULA.js'
import { Keyboard } from '../../src/io/Keyboard.js'
import { AY38912 } from '../../src/audio/AY.js'

function makeBus(model: '48' | '128') {
  const mem = new Memory(model)
  mem.loadROM(new Uint8Array(model === '128' ? 0x8000 : 0x4000))
  const ula = new ULA(mem); ula.setModel(model)
  const ay = new AY38912()
  const bus = new IOBus(new Keyboard(), ula, undefined, undefined, undefined, mem, ay)
  return { mem, ula, ay, bus }
}

describe('IOBus — 128K paging and AY', () => {
  it('writes/reads port 0x7FFD', () => {
    const { mem, bus } = makeBus('128')
    bus.write(0x7ffd, 0x0c)
    expect(mem.readPort7FFD()).toBe(0x0c)
    expect(bus.read(0x7ffd)).toBe(0x0c)
  })

  it('decodes AY register select and data ports', () => {
    const { ay, bus } = makeBus('128')
    bus.write(0xfffd, 0x08) // select channel A amplitude register
    bus.write(0xbffd, 0x0f)
    expect(ay.readRegister(8)).toBe(0x0f)
    expect(bus.read(0xbffd)).toBe(0x0f)
  })

  it('ignores paging/AY ports on 48K', () => {
    const { mem, bus } = makeBus('48')
    bus.write(0x7ffd, 0x07)
    expect(mem.readPort7FFD()).toBe(0)
    bus.write(0xfffd, 0x08)
    bus.write(0xbffd, 0xff)
    expect(bus.read(0xbffd)).toBe(0xff)
  })
})
