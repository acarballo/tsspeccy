import { describe, it, expect } from 'vitest'
import {
  ULA,
  BORDER_W,
  BORDER_H,
  CANVAS_W,
  TSTATES_PER_LINE,
  LINES_PER_FRAME,
} from '../../src/ula/ULA.js'
import { Memory } from '../../src/memory/Memory.js'

function pixelAt(ula: ULA, x: number, y: number): number {
  const off = (y * CANVAS_W + x) * 4
  return ((ula.pixels[off]! << 24) | (ula.pixels[off + 1]! << 16) | (ula.pixels[off + 2]! << 8) | ula.pixels[off + 3]!) >>> 0
}

describe('ULA scanline tracking', () => {
  it('uses 312 lines of 224 T-states', () => {
    expect(TSTATES_PER_LINE * LINES_PER_FRAME).toBe(69888)
  })

  it('advances scanlines as T-states are consumed', () => {
    const ula = new ULA(new Memory())
    ula.startFrame()
    ula.advance(TSTATES_PER_LINE - 1)
    expect(ula.getScanline()).toBe(0)
    ula.advance(1)
    expect(ula.getScanline()).toBe(1)
    ula.advance(TSTATES_PER_LINE * 2)
    expect(ula.getScanline()).toBe(3)
  })

  it('captures border colour changes per scanline for raster bars', () => {
    const ula = new ULA(new Memory())
    ula.writePort(0x02) // red
    ula.startFrame()
    ula.advance(64 * TSTATES_PER_LINE)
    ula.writePort(0x04) // green
    ula.advance(TSTATES_PER_LINE)

    expect(ula.getLineBorderColour(64)).toBe(2)
    expect(ula.getLineBorderColour(65)).toBe(4)

    ula.renderFrame()
    // Active screen row 0 corresponds to scanline 64
    expect(pixelAt(ula, 0, BORDER_H)).toBe(0xd70000ff)     // left border red
    expect(pixelAt(ula, 0, BORDER_H + 1)).toBe(0x00d700ff) // next line green
    expect(pixelAt(ula, BORDER_W + 128, BORDER_H + 1)).not.toBe(0)
  })
})
