import { describe, it, expect } from 'vitest'
import { Memory } from '../../src/memory/Memory.js'

describe('Memory — 48K compatibility', () => {
  it('maps 48K RAM into banks 5, 2 and 0 and protects ROM', () => {
    const mem = new Memory()
    mem.loadROM(new Uint8Array(0x4000).fill(0xaa))
    mem.write(0x0000, 0x55)
    expect(mem.read(0x0000)).toBe(0xaa) // ROM write ignored
    mem.write(0x4000, 0x11)
    mem.write(0x8000, 0x22)
    mem.write(0xc000, 0x33)
    expect(mem.getBank(5)[0]).toBe(0x11)
    expect(mem.getBank(2)[0]).toBe(0x22)
    expect(mem.getBank(0)[0]).toBe(0x33)
    expect(mem.read(0x4000)).toBe(0x11)
    expect(mem.read(0x8000)).toBe(0x22)
    expect(mem.read(0xc000)).toBe(0x33)
  })

  it('loads a 32K ROM as 128K with two ROM pages', () => {
    const rom = new Uint8Array(0x8000)
    rom.fill(0x11, 0, 0x4000)
    rom.fill(0x22, 0x4000)
    const mem = new Memory()
    mem.loadROM(rom)
    expect(mem.model).toBe('128')
    expect(mem.read(0x0000)).toBe(0x11)
    mem.writePort7FFD(0x10) // ROM page 1
    expect(mem.read(0x0000)).toBe(0x22)
  })
})

describe('Memory — 128K banking and screen', () => {
  it('pages bank at C000 with 0x7FFD bits 0-2', () => {
    const mem = new Memory('128')
    mem.loadROM(new Uint8Array(0x8000))
    mem.loadBank(3, new Uint8Array(0x4000).fill(0x33))
    mem.writePort7FFD(0x03)
    expect(mem.read(0xc000)).toBe(0x33)
    mem.write(0xc000, 0x44)
    expect(mem.getBank(3)[0]).toBe(0x44)
  })

  it('selects ROM page 1 (48 BASIC) with bit 4 of 0x7FFD', () => {
    const rom = new Uint8Array(0x8000)
    rom.fill(0x11, 0, 0x4000)
    rom.fill(0x22, 0x4000)
    const mem = new Memory('128')
    mem.loadROM(rom)
    expect(mem.read(0x0000)).toBe(0x11)
    mem.writePort7FFD(0x10)
    expect(mem.read(0x0000)).toBe(0x22)
    expect(mem.readPort7FFD() & 0x10).toBe(0x10)
  })

  it('selects bank 5 or shadow bank 7 for the ULA screen', () => {
    const mem = new Memory('128')
    mem.loadROM(new Uint8Array(0x8000))
    mem.loadBank(5, new Uint8Array(0x4000).fill(0x55))
    mem.loadBank(7, new Uint8Array(0x4000).fill(0x77))
    expect(mem.readScreen(0x4000)).toBe(0x55)
    mem.writePort7FFD(0x08)
    expect(mem.readScreen(0x4000)).toBe(0x77)
    expect(mem.getVideoRAM()[0]).toBe(0x77)
  })

  it('locks paging after bit 5 of 0x7FFD is set until reset', () => {
    const mem = new Memory('128')
    mem.loadROM(new Uint8Array(0x8000))
    mem.writePort7FFD(0x25) // lock + bank 5
    mem.writePort7FFD(0x03) // ignored
    expect(mem.read(0xc000)).toBe(mem.getBank(5)[0])
    expect(mem.readPort7FFD() & 0x20).toBe(0x20)
    mem.resetPaging()
    mem.writePort7FFD(0x03)
    expect(mem.readPort7FFD()).toBe(0x03)
  })

  it('ignores 0x7FFD writes in 48K mode', () => {
    const mem = new Memory()
    mem.loadROM(new Uint8Array(0x4000))
    mem.write(0xc000, 0x12)
    mem.writePort7FFD(0x07)
    expect(mem.read(0xc000)).toBe(0x12)
  })
})
