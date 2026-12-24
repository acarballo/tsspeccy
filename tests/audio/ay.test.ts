import { describe, it, expect } from 'vitest'
import { AY38912 } from '../../src/audio/AY.js'

describe('AY-3-8912 registers and basic synthesis', () => {
  it('selects registers and stores values', () => {
    const ay = new AY38912()
    ay.selectRegister(8)
    ay.writeData(0x0f)
    expect(ay.getSelectedRegister()).toBe(8)
    expect(ay.readRegister(8)).toBe(0x0f)
    ay.writeRegister(0, 0x34)
    expect(ay.readRegister(0)).toBe(0x34)
  })

  it('produces a varying signal for an enabled tone channel', () => {
    const ay = new AY38912()
    ay.writeRegister(0, 0x10) // tone A period low
    ay.writeRegister(1, 0x00)
    ay.writeRegister(7, 0b111110) // tone A enabled, noise disabled
    ay.writeRegister(8, 0x0f)    // amplitude A = 15
    const samples: number[] = []
    for (let i = 0; i < 64; i++) samples.push(ay.nextSample(50))
    expect(Math.max(...samples)).toBeGreaterThan(0)
    expect(Math.min(...samples)).toBeLessThan(Math.max(...samples))
  })

  it('is silent when all channel amplitudes are zero', () => {
    const ay = new AY38912()
    for (let i = 0; i < 16; i++) ay.nextSample(50)
    expect(ay.nextSample(50)).toBe(0)
  })
})
