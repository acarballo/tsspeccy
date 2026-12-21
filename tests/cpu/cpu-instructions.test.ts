import { describe, it, expect } from 'vitest'
import { CPU } from '../../src/cpu/CPU.js'
import { Memory } from '../../src/memory/Memory.js'
import { Flag } from '../../src/cpu/flags.js'

function makeSystem(program: number[], io?: { read(port: number): number; write(port: number, value: number): void }) {
  const mem = new Memory()
  program.forEach((b, i) => mem.poke(i, b))
  const cpu = new CPU(mem, io)
  cpu.regs.PC = 0x0000
  cpu.regs.R = 0x00
  cpu.regs.SP = 0x8000
  return { cpu, mem }
}

describe('DD/FD prefix fallback', () => {
  it('DD 03 executes INC BC instead of being swallowed', () => {
    const { cpu } = makeSystem([0xdd, 0x03])
    cpu.regs.BC = 0x1234
    const cycles = cpu.step()
    expect(cpu.regs.BC).toBe(0x1235)
    expect(cpu.regs.PC).toBe(2)
    expect(cycles).toBe(10)
  })

  it('DD 47 executes LD B,A', () => {
    const { cpu } = makeSystem([0xdd, 0x47])
    cpu.regs.A = 0x42
    cpu.regs.B = 0x00
    const cycles = cpu.step()
    expect(cpu.regs.B).toBe(0x42)
    expect(cycles).toBe(8)
  })

  it('DD 3E nn keeps operand alignment', () => {
    const { cpu } = makeSystem([0xdd, 0x3e, 0x55, 0x76])
    const cycles = cpu.step()
    expect(cpu.regs.A).toBe(0x55)
    expect(cpu.regs.PC).toBe(3)
    expect(cycles).toBe(11)
    cpu.step()
    expect(cpu.halted).toBe(true)
  })

  it('FD C3 nn executes JP nn', () => {
    const { cpu } = makeSystem([0xfd, 0xc3, 0x34, 0x12])
    const cycles = cpu.step()
    expect(cpu.regs.PC).toBe(0x1234)
    expect(cycles).toBe(14)
  })

  it('nested DD/FD prefixes use the last prefix', () => {
    const { cpu } = makeSystem([0xdd, 0xfd, 0x21, 0x34, 0x12])
    cpu.regs.IX = 0x1111
    cpu.regs.IY = 0x2222
    const cycles = cpu.step()
    expect(cpu.regs.IX).toBe(0x1111)
    expect(cpu.regs.IY).toBe(0x1234)
    expect(cpu.regs.PC).toBe(5)
    expect(cpu.regs.R).toBe(3)
    expect(cycles).toBe(18)
  })

  it('DD 76 executes HALT', () => {
    const { cpu } = makeSystem([0xdd, 0x76])
    const cycles = cpu.step()
    expect(cpu.halted).toBe(true)
    expect(cycles).toBe(8)
  })

  it('DD/FD 45 loads B from the low index byte, not C', () => {
    for (const prefix of [0xdd, 0xfd]) {
      const { cpu } = makeSystem([prefix, 0x45])
      cpu.regs.IX = 0x12ab
      cpu.regs.IY = 0x34cd
      cpu.regs.B = 0x00
      cpu.regs.C = 0x77
      const cycles = cpu.step()
      expect(cpu.regs.B).toBe(prefix === 0xdd ? 0xab : 0xcd)
      expect(cpu.regs.C).toBe(0x77)
      expect(cycles).toBe(8)
    }
  })
})

describe('ED IM 0 aliases', () => {
  it.each([0x4e, 0x6e])('ED %02X sets interrupt mode 0', op => {
    const { cpu } = makeSystem([0xed, op])
    cpu.regs.IM = 2
    const cycles = cpu.step()
    expect(cpu.regs.IM).toBe(0)
    expect(cycles).toBe(8)
  })
})

describe('BIT flags and timing', () => {
  it('BIT 0,A sets Z/H/PV and clears S/F3/F5 while preserving C', () => {
    const { cpu } = makeSystem([0xcb, 0x47])
    cpu.regs.A = 0x80
    cpu.regs.F = Flag.C
    cpu.step()
    expect(cpu.regs.F).toBe(Flag.C | Flag.Z | Flag.H | Flag.PV)
  })

  it('BIT 7,A sets S when bit 7 is set', () => {
    const { cpu } = makeSystem([0xcb, 0x7f])
    cpu.regs.A = 0x80
    cpu.regs.F = Flag.C | Flag.F3 | Flag.F5 | Flag.N
    cpu.step()
    expect(cpu.regs.F).toBe(Flag.C | Flag.S | Flag.H)
  })

  it('BIT 3,A copies bits 3 and 5 from the operand', () => {
    const { cpu } = makeSystem([0xcb, 0x5f])
    cpu.regs.A = 0x28
    cpu.regs.F = Flag.C
    cpu.step()
    expect(cpu.regs.F).toBe(Flag.C | Flag.H | Flag.F3 | Flag.F5)
  })

  it('DDCB BIT sets F3/F5 from the high byte of the address and takes 20 T-states', () => {
    const { cpu, mem } = makeSystem([0xdd, 0xcb, 0x01, 0x46])
    mem.poke(0x2801, 0x01)
    cpu.regs.IX = 0x2800
    cpu.regs.F = Flag.C
    const cycles = cpu.step()
    expect(cycles).toBe(20)
    expect(cpu.regs.PC).toBe(4)
    expect(cpu.regs.F).toBe(Flag.C | Flag.H | Flag.F3 | Flag.F5)
  })

  it('DDCB BIT 7 sets S and F3/F5 from the address high byte', () => {
    const { cpu, mem } = makeSystem([0xdd, 0xcb, 0x01, 0x7e])
    mem.poke(0x2801, 0x80)
    cpu.regs.IX = 0x2800
    cpu.regs.F = 0x00
    cpu.step()
    expect(cpu.regs.F).toBe(Flag.S | Flag.H | Flag.F3 | Flag.F5)
  })
})

describe('Block I/O flags', () => {
  it('INI sets S/Z/F3/F5 from DEC B, N from value bit 7 and complex H/C/PV', () => {
    const io = { read: () => 0x7b, write: () => {} }
    const { cpu, mem } = makeSystem([0xed, 0xa2], io)
    cpu.regs.BC = 0x1007
    cpu.regs.HL = 0x6000
    const cycles = cpu.step()
    expect(cycles).toBe(16)
    expect(mem.read(0x6000)).toBe(0x7b)
    expect(cpu.regs.HL).toBe(0x6001)
    expect(cpu.regs.B).toBe(0x0f)
    expect(cpu.regs.C).toBe(0x07)
    expect(cpu.regs.F).toBe(Flag.F3 | Flag.PV)
  })

  it('OUTI handles carry/H/N/PV flag formulas', () => {
    const writes: Array<{ port: number; value: number }> = []
    const io = { read: () => 0xff, write: (port: number, value: number) => writes.push({ port, value }) }
    const { cpu, mem } = makeSystem([0xed, 0xa3], io)
    mem.poke(0x111f, 0xf0)
    cpu.regs.BC = 0x0107
    cpu.regs.HL = 0x111f
    const cycles = cpu.step()
    expect(cycles).toBe(16)
    expect(cpu.regs.HL).toBe(0x1120)
    expect(cpu.regs.B).toBe(0x00)
    expect(writes).toEqual([{ port: 0x0007, value: 0xf0 }])
    expect(cpu.regs.F).toBe(Flag.Z | Flag.PV | Flag.N | Flag.H | Flag.C)
  })
})

describe('Undocumented F3/F5 and HALT', () => {
  it('ADD HL,rr copies F3/F5 from the high byte of the result', () => {
    const { cpu } = makeSystem([0x09])
    cpu.regs.HL = 0x0000
    cpu.regs.BC = 0x2000
    cpu.step()
    expect(cpu.regs.F & Flag.F5).toBe(Flag.F5)
    expect(cpu.regs.F & Flag.F3).toBe(0)
  })

  it('SCF, CCF and CPL copy F3/F5 from A', () => {
    const { cpu } = makeSystem([0x37, 0x3f, 0x2f])
    cpu.regs.A = 0x28
    cpu.regs.F = 0
    cpu.step()
    expect(cpu.regs.F & (Flag.F3 | Flag.F5)).toBe(Flag.F3 | Flag.F5)
    cpu.step()
    expect(cpu.regs.F & (Flag.F3 | Flag.F5)).toBe(Flag.F3 | Flag.F5)
    cpu.regs.A = 0x28
    cpu.regs.F = 0
    cpu.regs.PC = 2
    cpu.step()
    expect(cpu.regs.A).toBe(0xd7)
    expect(cpu.regs.F & (Flag.F3 | Flag.F5)).toBe(0)
  })

  it('HALT keeps incrementing R and tStates', () => {
    const { cpu } = makeSystem([0x76])
    expect(cpu.step()).toBe(4)
    expect(cpu.halted).toBe(true)
    expect(cpu.regs.R).toBe(1)
    expect(cpu.tStates).toBe(4)
    expect(cpu.step()).toBe(4)
    expect(cpu.regs.R).toBe(2)
    expect(cpu.tStates).toBe(8)
  })
})
