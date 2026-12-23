import { describe, it, expect } from 'vitest'
import { Beeper } from '../../src/audio/Beeper.js'

describe('Beeper speed handling', () => {
  it('mutes audio and discards transitions when speed is not x1', () => {
    const beeper = new Beeper()
    beeper.writePort(0xf0, 0)
    expect((beeper as any).transitions).toHaveLength(1)

    beeper.setSpeedFactor(2)
    expect((beeper as any).muted).toBe(true)
    expect((beeper as any).transitions).toHaveLength(0)

    beeper.writePort(0x00, 10)
    beeper.writePort(0xf0, 20)
    expect((beeper as any).transitions).toHaveLength(0)
  })

  it('resets the timeline and unmutes when returning to x1', () => {
    const beeper = new Beeper()
    beeper.setSpeedFactor(0.5)
    expect((beeper as any).muted).toBe(true)
    beeper.writePort(0xf0, 0)
    expect((beeper as any).transitions).toHaveLength(0)

    beeper.setSpeedFactor(1)
    expect((beeper as any).muted).toBe(false)
    expect((beeper as any).transitions).toHaveLength(0)
    beeper.writePort(0xf0, 0)
    expect((beeper as any).transitions).toHaveLength(1)
  })
})
