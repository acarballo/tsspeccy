import { describe, it, expect } from 'vitest'
import { CPU } from '../../src/cpu/CPU.js'
import { Memory } from '../../src/memory/Memory.js'
import { ULA } from '../../src/ula/ULA.js'
import { AY38912 } from '../../src/audio/AY.js'
import { loadZ80 } from '../../src/snapshot/Z80Snapshot.js'
import { loadSNA } from '../../src/snapshot/SNASnapshot.js'
import { saveZ80 } from '../../src/snapshot/SaveSnapshot.js'

function makeTarget() {
  const mem = new Memory()
  const ula = new ULA(mem)
  const cpu = new CPU(mem)
  const ay = new AY38912()
  return { regs: cpu.regs, halted: cpu.halted, mem, ula, ay }
}

function buildV3(port7ffd = 0x0a): Uint8Array {
  const EXT = 55
  const PAGE = 3 + 0x4000
  const out = new Uint8Array(32 + EXT + 8 * PAGE)
  const v = new DataView(out.buffer)
  v.setUint16(30, EXT, true)     // v3 extension length
  v.setUint16(32, 0x6789, true)  // PC
  out[34] = 4                    // hardware: 128K v3
  out[35] = port7ffd
  out[38] = 5                    // selected AY register
  for (let i = 0; i < 16; i++) out[39 + i] = 0x30 + i
  let off = 32 + EXT
  for (let bank = 0; bank < 8; bank++) {
    out[off] = 0xff; out[off + 1] = 0xff // uncompressed 16K
    out[off + 2] = bank + 3
    out.fill(0x10 + bank, off + 3, off + 3 + 0x4000)
    off += PAGE
  }
  return out
}


function buildV2(): Uint8Array {
  const EXT = 23
  const PAGE = 3 + 0x4000
  const out = new Uint8Array(32 + EXT + 8 * PAGE)
  const v = new DataView(out.buffer)
  v.setUint16(30, EXT, true)
  v.setUint16(32, 0x2345, true)
  out[34] = 3 // hardware: 128K (v2 numbering)
  out[35] = 0x0c
  let off = 32 + EXT
  for (let bank = 0; bank < 8; bank++) {
    out[off] = 0xff; out[off + 1] = 0xff
    out[off + 2] = bank + 3
    out.fill(0x20 + bank, off + 3, off + 3 + 0x4000)
    off += PAGE
  }
  return out
}

function buildSNA128WithDuplicateBank(): Uint8Array {
  const out = new Uint8Array(147487)
  const v = new DataView(out.buffer)
  v.setUint16(23, 0x9000, true)
  out[26] = 3
  out.fill(0x15, 27, 27 + 0x4000)              // bank 5
  out.fill(0x12, 27 + 0x4000, 27 + 0x8000)     // bank 2
  out.fill(0x15, 27 + 0x8000, 27 + 0xc000)     // bank 5 again (paged)
  v.setUint16(49179, 0xabcd, true)
  out[49181] = 0x05 // bank 5 at C000, screen 5
  let off = 49183
  for (const bank of [0, 1, 3, 4, 6, 7]) {
    out.fill(0x40 + bank, off, off + 0x4000)
    off += 0x4000
  }
  return out
}

describe('Z80 v3 — 128K snapshot', () => {
  it('restores all 8 banks, paging, screen bank and AY registers', () => {
    const t = makeTarget()
    loadZ80(buildV3(0x0a), t) // bank 2 at C000, screen bank 7, ROM 0
    expect(t.mem.model).toBe('128')
    expect(t.regs.PC).toBe(0x6789)
    for (let bank = 0; bank < 8; bank++) {
      expect(t.mem.getBank(bank)[0]).toBe(0x10 + bank)
    }
    expect(t.mem.readPort7FFD()).toBe(0x0a)
    expect(t.mem.read(0xc000)).toBe(0x12) // bank 2 paged at C000
    expect(t.mem.readScreen(0x4000)).toBe(0x17) // shadow screen bank 7
    expect(t.ay.getSelectedRegister()).toBe(5)
    expect(t.ay.readRegister(0)).toBe(0x30)
    expect(t.ay.readRegister(15)).toBe(0x3f)
  })
})

describe('Z80 v2 — 128K snapshot', () => {
  it('handles v2 hardware id 3 and 128K page mapping', () => {
    const t = makeTarget()
    loadZ80(buildV2(), t)
    expect(t.mem.model).toBe('128')
    expect(t.regs.PC).toBe(0x2345)
    expect(t.mem.readPort7FFD()).toBe(0x0c)
    expect(t.mem.getBank(0)[0]).toBe(0x20)
    expect(t.mem.getBank(7)[0]).toBe(0x27)
  })
})

describe('SNA — 128K snapshot', () => {
  it('restores visible banks, remaining banks, paging and explicit PC', () => {
    const out = new Uint8Array(131103)
    const v = new DataView(out.buffer)
    out[0] = 0x3f
    v.setUint16(23, 0x8000, true) // SP unchanged in 128K SNA
    out[19] = 0x04                // IFF1 enabled
    out[25] = 1                   // IM 1
    out[26] = 2                   // border red
    out.fill(0x55, 27, 27 + 0x4000)
    out.fill(0x22, 27 + 0x4000, 27 + 0x8000)
    out.fill(0x44, 27 + 0x8000, 27 + 0xc000)
    v.setUint16(49179, 0x1234, true) // PC
    out[49181] = 0x0c                 // bank 4 at C000, shadow screen 7
    out[49182] = 0
    let off = 49183
    for (const bank of [0, 1, 3, 6, 7]) {
      out.fill(0x50 + bank, off, off + 0x4000)
      off += 0x4000
    }
    const t = makeTarget()
    loadSNA(out, t)
    expect(t.mem.model).toBe('128')
    expect(t.regs.PC).toBe(0x1234)
    expect(t.regs.SP).toBe(0x8000)
    expect(t.regs.IM).toBe(1)
    expect(t.mem.readPort7FFD()).toBe(0x0c)
    expect(t.mem.getBank(5)[0]).toBe(0x55)
    expect(t.mem.getBank(2)[0]).toBe(0x22)
    expect(t.mem.getBank(4)[0]).toBe(0x44)
    expect(t.mem.getBank(7)[0]).toBe(0x57)
    expect(t.mem.readScreen(0x4000)).toBe(0x57) // screen bank 7
  })

  it('supports 147487-byte SNA when bank 5 or 2 is paged', () => {
    const t = makeTarget()
    loadSNA(buildSNA128WithDuplicateBank(), t)
    expect(t.mem.model).toBe('128')
    expect(t.regs.PC).toBe(0xabcd)
    expect(t.regs.SP).toBe(0x9000)
    expect(t.mem.readPort7FFD()).toBe(0x05)
    expect(t.mem.getBank(5)[0]).toBe(0x15)
    expect(t.mem.getBank(0)[0]).toBe(0x40)
    expect(t.mem.getBank(7)[0]).toBe(0x47)
  })
})

describe('saveZ80 — 128K v3 round-trip', () => {
  it('saves and reloads banks, paging, registers and AY state', () => {
    const rom = new Uint8Array(0x8000)
    rom.fill(0x00, 0, 0x4000)
    rom.fill(0x01, 0x4000)
    const mem = new Memory('128')
    mem.loadROM(rom)
    const ula = new ULA(mem); ula.setModel('128')
    const cpu = new CPU(mem)
    const ay = new AY38912()
    for (let bank = 0; bank < 8; bank++) mem.loadBank(bank, new Uint8Array(0x4000).fill(0x80 + bank))
    mem.writePort7FFD(0x0c)
    cpu.regs.PC = 0x4321
    cpu.regs.A = 0x99
    ay.selectRegister(2)
    ay.writeRegister(0, 0x12)
    ay.writeRegister(1, 0x34)

    const data = saveZ80({ regs: cpu.regs, halted: cpu.halted, mem, ula, ay })
    expect(data.length).toBe(131183)
    expect(data[34]).toBe(4)
    expect(data[35]).toBe(0x0c)

    const t = makeTarget()
    loadZ80(data, t)
    expect(t.mem.model).toBe('128')
    expect(t.regs.PC).toBe(0x4321)
    expect(t.regs.A).toBe(0x99)
    expect(t.mem.readPort7FFD()).toBe(0x0c)
    for (let bank = 0; bank < 8; bank++) expect(t.mem.getBank(bank)[0]).toBe(0x80 + bank)
    expect(t.ay.readRegister(0)).toBe(0x12)
    expect(t.ay.readRegister(1)).toBe(0x34)
  })
})
