import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { detectTapeFormat, loadTape } from '../../src/tape/TapeLoader.js'

function xorBytes(bytes: number[]): number {
  return bytes.reduce((a, b) => a ^ b, 0)
}

function tapBlock(data: number[]): number[] {
  const block = [...data, xorBytes(data)]
  return [block.length & 0xff, (block.length >> 8) & 0xff, ...block]
}

function createTAPSample(): Uint8Array {
  return new Uint8Array([
    ...tapBlock([0xff, 0x01, 0x02, 0x03]),
    ...tapBlock([0xff, 0xaa, 0x55]),
  ])
}

describe('TapeLoader formats', () => {
  it('treats .blk as a TAP alias', () => {
    expect(detectTapeFormat('Barbarian.blk')).toBe('tap')
    expect(detectTapeFormat('BARBARIAN.BLK')).toBe('tap')
    expect(detectTapeFormat('game.tap')).toBe('tap')
    expect(detectTapeFormat('game.tzx')).toBe('tzx')
    expect(detectTapeFormat('game.unknown')).toBe('unknown')
  })

  it('loads .blk files with the TAP parser', () => {
    const blocks = loadTape(createTAPSample(), 'Barbarian.blk')
    expect(blocks).toHaveLength(2)
    expect(blocks[0]!.description).toContain('Data block')
    expect(blocks[1]!.description).toContain('Data block')
  })
})

describe('tape-to-tzx converter script', () => {
  it('converts TAP/BLK data to standard-speed TZX blocks', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tsspeccy-tzx-'))
    try {
      const input = join(dir, 'sample.blk')
      const output = join(dir, 'sample.tzx')
      writeFileSync(input, createTAPSample())

      const script = resolve('scripts/tape-to-tzx.mjs')
      execFileSync(process.execPath, [script, input, output], { stdio: 'pipe' })

      const tzxBytes = new Uint8Array(readFileSync(output))
      expect(String.fromCharCode(...tzxBytes.slice(0, 7))).toBe('ZXTape!')
      expect(tzxBytes[7]).toBe(0x1a)
      expect(tzxBytes[8]).toBe(0x01)
      expect(tzxBytes[9]).toBe(0x14)

      const original = loadTape(createTAPSample(), 'sample.tap')
      const converted = loadTape(tzxBytes, 'sample.tzx')
      expect(converted).toHaveLength(original.length)
      converted.forEach((block, index) => {
        expect(block.description).toBe(original[index]!.description)
        expect(block.pulses).toEqual(original[index]!.pulses)
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
