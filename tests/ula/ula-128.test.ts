import { describe, it, expect } from 'vitest'
import { ULA, TIMING_128K, TIMING_48K } from '../../src/ula/ULA.js'
import { Memory } from '../../src/memory/Memory.js'

describe('ULA — 128K timing and shadow screen', () => {
  it('uses 128K frame/line timing after setModel', () => {
    const ula = new ULA(new Memory('128'))
    ula.setModel('128')
    expect(ula.tstatesPerFrame).toBe(70908)
    expect(ula.tstatesPerLine).toBe(228)
    expect(ula.linesPerFrame).toBe(311)
    expect(TIMING_128K.tstatesPerFrame).toBe(70908)
    expect(TIMING_48K.tstatesPerFrame).toBe(69888)
  })

  it('renders from the selected screen bank in 128K mode', () => {
    const mem = new Memory('128')
    mem.loadROM(new Uint8Array(0x8000))
    mem.loadBank(5, new Uint8Array(0x4000))
    mem.loadBank(7, new Uint8Array(0x4000))
    // bank 5 screen: white paper attribute cell (0,0)
    mem.getBank(5)[0x1800] = 0x38
    mem.getBank(5)[0] = 0x00
    // bank 7 shadow: black paper attribute cell (0,0)
    mem.getBank(7)[0x1800] = 0x00
    mem.getBank(7)[0] = 0xff
    const ula = new ULA(mem)
    ula.setModel('128')
    ula.renderFrame()
    const off1 = (24 * 320 + 32) * 4
    expect(((ula.pixels[off1]! << 24) | (ula.pixels[off1+1]! << 16) | (ula.pixels[off1+2]! << 8) | 0xff) >>> 0).toBe(0xd7d7d7ff)
    mem.writePort7FFD(0x08) // shadow screen bank 7
    ula.renderFrame()
    const off2 = (24 * 320 + 32) * 4
    expect(((ula.pixels[off2]! << 24) | (ula.pixels[off2+1]! << 16) | (ula.pixels[off2+2]! << 8) | 0xff) >>> 0).toBe(0x000000ff)
  })
})
