import { describe, it, expect } from 'vitest'
import { FrameLoop } from '../../src/ula/FrameLoop.js'
import { TapePlayer } from '../../src/tape/TapePlayer.js'

function makeLoop(pcRef: { PC: number }): { loop: FrameLoop; tape: TapePlayer } {
  const tape = new TapePlayer()
  tape.load([{ description: 'Test', pulses: new Uint32Array([1000, 1000]) }])
  tape.play()

  const cpu = { regs: pcRef } as any
  const loop = new FrameLoop(
    cpu,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    tape,
    {} as any,
  )
  return { loop, tape }
}

describe('FrameLoop tape pause during BASIC keyboard waits', () => {
  it('pauses playing tape while the 48K ROM waits for keyboard input', () => {
    const pc = { PC: 0x15de }
    const { loop, tape } = makeLoop(pc)

    ;(loop as any).updateTapeInputPause()
    expect(tape.state).toBe('paused')

    // Repeated frames in the keyboard wait loop keep it paused.
    pc.PC = 0x162c
    ;(loop as any).updateTapeInputPause()
    expect(tape.state).toBe('paused')
  })

  it('resumes tape once the prompt is answered and the ROM loader waits for data', () => {
    const pc = { PC: 0x15de }
    const { loop, tape } = makeLoop(pc)

    ;(loop as any).updateTapeInputPause()
    expect(tape.state).toBe('paused')

    pc.PC = 0xc15d // in-game menu code, not loading yet
    ;(loop as any).updateTapeInputPause()
    expect(tape.state).toBe('paused')

    pc.PC = 0x0574 // ROM LD-BYTES waiting for tape
    ;(loop as any).updateTapeInputPause()
    expect(tape.state).toBe('playing')
  })

  it('pauses in the ROM PAUSE/title loop and resumes on the next tape load', () => {
    const pc = { PC: 0x1f3e }
    const { loop, tape } = makeLoop(pc)

    ;(loop as any).updateTapeInputPause()
    expect(tape.state).toBe('paused')

    pc.PC = 0x1f3e
    ;(loop as any).updateTapeInputPause()
    expect(tape.state).toBe('paused')

    pc.PC = 0x5f3 // inside LD-BYTES waiting for the next multi-load block
    ;(loop as any).updateTapeInputPause()
    expect(tape.state).toBe('playing')
  })
})
