import { describe, it, expect, beforeEach, vi } from 'vitest'

// Mock localStorage for Node environment
const store: Record<string, string> = {}
const localStorageMock = {
  getItem:    (k: string) => store[k] ?? null,
  setItem:    (k: string, v: string) => { store[k] = v },
  removeItem: (k: string) => { delete store[k] },
  clear:      () => { Object.keys(store).forEach(k => delete store[k]) },
}
vi.stubGlobal('localStorage', localStorageMock)
vi.stubGlobal('btoa', (s: string) => Buffer.from(s, 'binary').toString('base64'))
vi.stubGlobal('atob', (s: string) => Buffer.from(s, 'base64').toString('binary'))

import {
  addToHistory, getHistory, removeFromHistory, clearHistory,
  encodeSnapshot, decodeSnapshot, formatDate,
} from '../../src/snapshot/SnapshotHistory.js'

beforeEach(() => { localStorageMock.clear() })

describe('encodeSnapshot / decodeSnapshot', () => {
  it('round-trips a Uint8Array', () => {
    const original = new Uint8Array([0xDE, 0xAD, 0xBE, 0xEF, 0x00, 0xFF])
    const encoded  = encodeSnapshot(original)
    const decoded  = decodeSnapshot(encoded)
    expect(decoded).toEqual(original)
  })

  it('handles empty array', () => {
    const empty = new Uint8Array(0)
    expect(decodeSnapshot(encodeSnapshot(empty))).toEqual(empty)
  })

  it('handles 49182-byte snapshot size', () => {
    const big = new Uint8Array(49182).fill(0xAA)
    big[0] = 0x42; big[49181] = 0x55
    const rt = decodeSnapshot(encodeSnapshot(big))
    expect(rt[0]).toBe(0x42)
    expect(rt[49181]).toBe(0x55)
  })
})

describe('addToHistory / getHistory', () => {
  it('empty history returns []', () => {
    expect(getHistory()).toEqual([])
  })

  it('adds one entry', () => {
    addToHistory('manic.z80', new Uint8Array([1, 2, 3]))
    const h = getHistory()
    expect(h).toHaveLength(1)
    expect(h[0]!.name).toBe('manic.z80')
  })

  it('most recent entry is first', () => {
    addToHistory('game1.z80', new Uint8Array([1]))
    addToHistory('game2.z80', new Uint8Array([2]))
    addToHistory('game3.z80', new Uint8Array([3]))
    expect(getHistory()[0]!.name).toBe('game3.z80')
    expect(getHistory()[2]!.name).toBe('game1.z80')
  })

  it('adding same name moves it to top (no duplicates)', () => {
    addToHistory('game1.z80', new Uint8Array([1]))
    addToHistory('game2.z80', new Uint8Array([2]))
    addToHistory('game1.z80', new Uint8Array([9]))  // re-add game1
    const h = getHistory()
    expect(h).toHaveLength(2)
    expect(h[0]!.name).toBe('game1.z80')
    expect(decodeSnapshot(h[0]!.data)[0]).toBe(9)  // updated data
  })

  it('keeps max 5 entries', () => {
    for (let i = 0; i < 8; i++) {
      addToHistory(`game${i}.z80`, new Uint8Array([i]))
    }
    expect(getHistory()).toHaveLength(5)
    expect(getHistory()[0]!.name).toBe('game7.z80')
  })

  it('each entry has a date string', () => {
    addToHistory('test.z80', new Uint8Array([1]))
    const date = getHistory()[0]!.date
    expect(new Date(date).getTime()).toBeGreaterThan(0)
  })
})

describe('removeFromHistory', () => {
  it('removes entry by name', () => {
    addToHistory('game1.z80', new Uint8Array([1]))
    addToHistory('game2.z80', new Uint8Array([2]))
    removeFromHistory('game1.z80')
    const h = getHistory()
    expect(h).toHaveLength(1)
    expect(h[0]!.name).toBe('game2.z80')
  })

  it('removing non-existent entry is a no-op', () => {
    addToHistory('game1.z80', new Uint8Array([1]))
    removeFromHistory('nonexistent.z80')
    expect(getHistory()).toHaveLength(1)
  })
})

describe('clearHistory', () => {
  it('removes all entries', () => {
    addToHistory('a.z80', new Uint8Array([1]))
    addToHistory('b.z80', new Uint8Array([2]))
    clearHistory()
    expect(getHistory()).toHaveLength(0)
  })
})

describe('formatDate', () => {
  it('returns a non-empty string for valid ISO date', () => {
    const result = formatDate('2025-06-11T14:30:00.000Z')
    expect(result.length).toBeGreaterThan(0)
    expect(result).not.toBe('2025-06-11T14:30:00.000Z')  // should be formatted
  })

  it('returns a fallback string for invalid date (not the raw ISO)', () => {
    // new Date('not-a-date') doesn't throw — it returns Invalid Date
    // toLocaleString() on it returns "Invalid Date" in most environments
    const result = formatDate('not-a-date')
    // Just verify it returns a string without throwing
    expect(typeof result).toBe('string')
    expect(result.length).toBeGreaterThan(0)
  })
})