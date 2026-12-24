import { describe, it, expect, vi, afterEach } from 'vitest'
import { FrameLoop, PAL_FRAME_RATE } from '../../src/ula/FrameLoop.js'
import { TSTATES_PER_FRAME } from '../../src/ula/ULA.js'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function makeLoop(speed = 1) {
  let frames = 0
  const rafQueue: Array<(now: number) => void> = []

  vi.stubGlobal('requestAnimationFrame', (cb: (now: number) => void) => {
    rafQueue.push(cb)
    return rafQueue.length
  })
  vi.stubGlobal('cancelAnimationFrame', () => {})

  const cpu = {
    regs: { PC: 0x4000 },
    interrupt: () => {},
    step: () => {
      frames++
      return TSTATES_PER_FRAME
    },
  }
  const noop = () => {}
  const loop = new FrameLoop(
    cpu as any,
    { startFrame: noop, advance: noop, renderFrame: noop, tstatesPerFrame: TSTATES_PER_FRAME, frameRate: PAL_FRAME_RATE } as any,
    { drawFrame: noop } as any,
    { start: noop, stop: noop, resume: noop, endFrame: noop } as any,
    { currentTstate: 0 } as any,
    { advanceTstates: noop, state: 'stopped' } as any,
    { keyDown: noop, keyUp: noop } as any,
  )
  loop.speedFactor = speed
  return { loop, rafQueue, getFrames: () => frames }
}

describe('FrameLoop PAL timing and speed control', () => {
  it('uses the real PAL frame rate (~50.08 Hz)', () => {
    expect(PAL_FRAME_RATE).toBeCloseTo(3_500_000 / 69_888, 5)
    expect(PAL_FRAME_RATE).toBeCloseTo(50.0801, 3)
  })

  it('runs at the requested high speed on a 60 Hz display without unbounded debt', () => {
    const { loop, rafQueue, getFrames } = makeLoop(8)
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)

    loop.start()
    for (let tick = 1; tick <= 60; tick++) {
      now = tick * (1000 / 60)
      const cb = rafQueue.shift()!
      cb(now)
      expect((loop as any).frameDebt).toBeLessThanOrEqual((1000 / PAL_FRAME_RATE) * 8 + 1e-9)
    }

    expect(getFrames()).toBeGreaterThanOrEqual(390)
    expect(getFrames()).toBeLessThanOrEqual(410)
    loop.stop()
  })

  it('resets accumulated frame debt when speed changes', () => {
    const { loop, rafQueue, getFrames } = makeLoop(8)
    ;(loop as any).frameDebt = 1000
    loop.speedFactor = 1
    expect((loop as any).frameDebt).toBe(0)

    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    loop.start()
    now = 1000 / 60
    rafQueue.shift()!(now)
    expect(getFrames()).toBeLessThanOrEqual(2)
    loop.stop()
  })
})
