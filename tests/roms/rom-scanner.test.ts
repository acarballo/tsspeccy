import { describe, it, expect } from 'vitest'
import {
  isQuickSnapshotFile,
  parseAutoIndex,
  parseGameMetadata,
  pickRomFile,
  selectGameFiles,
} from '../../src/roms/RomScanner.js'
import { discoverRoms, fetchFileBytes } from '../../src/roms/RomService.js'

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

function fakeFetch(routes: Record<string, unknown>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!(url in routes)) return new Response('Not found', { status: 404 })
    const value = routes[url]
    if (value instanceof Response) return value.clone()
    return jsonResponse(value)
  }) as typeof fetch
}

describe('RomScanner', () => {
  it('parses autoindex JSON and ignores hidden, parent and malformed entries', () => {
    const entries = parseAutoIndex([
      { name: 'arkanoid', type: 'directory', size: 0 },
      { name: 'game.z80', type: 'file', size: 10 },
      { name: '..', type: 'directory' },
      { name: '.hidden', type: 'file' },
      { name: 'bad/name', type: 'file' },
      { name: 'other', type: 'symlink' },
      null,
    ])
    expect(entries).toEqual([
      { name: 'arkanoid', type: 'directory' },
      { name: 'game.z80', type: 'file' },
      { name: 'other', type: 'other' },
    ])
  })

  it('rejects non-array autoindex responses', () => {
    expect(() => parseAutoIndex({ name: 'x' })).toThrow(/autoindex/i)
  })

  it('parses valid game metadata and rejects invalid fields', () => {
    expect(parseGameMetadata({
      name: 'Arkanoid',
      description: 'Saved game',
      rom: '48.rom',
      snapshot: 'game.z80',
      tape: null,
      cover: 'cover.png',
      autostart: false,
      autoplay: true,
    })).toEqual({
      name: 'Arkanoid',
      description: 'Saved game',
      rom: '48.rom',
      snapshot: 'game.z80',
      cover: 'cover.png',
      autostart: false,
      autoplay: true,
    })

    expect(() => parseGameMetadata([])).toThrow(/JSON object/)
    expect(() => parseGameMetadata({ snapshot: '../game.z80' })).toThrow(/file name/)
    expect(() => parseGameMetadata({ autostart: 'yes' })).toThrow(/boolean/)
    expect(() => parseGameMetadata({ name: 42 })).toThrow(/game\.json/)
    expect(parseGameMetadata({ model: '128' }).model).toBe('128')
    expect(() => parseGameMetadata({ model: '64' })).toThrow(/model/)
  })

  it('auto-detects snapshot, tape and cover files', () => {
    expect(selectGameFiles(
      ['readme.txt', 'GAME.Z80', 'music.TZX', 'cover.jpg'],
      {},
    )).toEqual({ snapshot: 'GAME.Z80', tape: 'music.TZX', cover: 'cover.jpg' })
    expect(selectGameFiles(['Barbarian.blk'], {}))
      .toEqual({ tape: 'Barbarian.blk' })
  })

  it('uses metadata file names and validates they exist', () => {
    expect(selectGameFiles(
      ['one.z80', 'two.sna', 'game.tap'],
      { snapshot: 'two.sna', tape: 'game.tap' },
    )).toEqual({ snapshot: 'two.sna', tape: 'game.tap' })

    expect(() => selectGameFiles(['one.z80'], { snapshot: 'missing.z80' }))
      .toThrow(/not found/)
  })

  it('detects *.inicio.z80 and prefers it over normal snapshots', () => {
    expect(isQuickSnapshotFile('Manic Miner.inicio.z80')).toBe(true)
    expect(isQuickSnapshotFile('MANIC.INICIO.Z80')).toBe(true)
    expect(isQuickSnapshotFile('game.z80')).toBe(false)

    expect(selectGameFiles(['game.z80', 'Manic Miner.inicio.z80'], {}))
      .toEqual({ snapshot: 'Manic Miner.inicio.z80' })
    expect(selectGameFiles(['game.z80'], {}))
      .toEqual({ snapshot: 'game.z80' })
  })

  it('respects an explicit metadata snapshot over *.inicio.z80', () => {
    expect(selectGameFiles(
      ['game.inicio.z80', 'saved.z80'],
      { snapshot: 'saved.z80' },
    )).toEqual({ snapshot: 'saved.z80' })
  })

  it('picks 48.rom by default and honours an explicit shared ROM', () => {
    expect(pickRomFile(['48.rom', 'other.bin'])).toBe('48.rom')
    expect(pickRomFile(['other.bin'])).toBe('other.bin')
    expect(pickRomFile(['48.rom', 'other.bin'], 'other.bin')).toBe('other.bin')
    expect(() => pickRomFile(['48.rom'], 'missing.rom')).toThrow(/not found/)
    expect(pickRomFile([])).toBeUndefined()
  })

  it('selects a 128K shared ROM when model is 128', () => {
    expect(pickRomFile(['48.rom', '128-es.rom'], undefined, '128')).toBe('128-es.rom')
    expect(pickRomFile(['48.rom', '128-es.rom'], '48.rom', '128')).toBe('48.rom')
    expect(() => pickRomFile(['48.rom'], undefined, '128')).toThrow(/128K ROM/)
  })
})

describe('RomService', () => {
  it('discovers games from games/ and shares ROMs from system/', async () => {
    const base = 'https://example.test/roms/'
    const routes: Record<string, unknown> = {
      [`${base}games/`]: [
        { name: 'arkanoid', type: 'directory' },
        { name: 'empty-game', type: 'directory' },
        { name: '..', type: 'directory' },
      ],
      [`${base}system/`]: [
        { name: '48.rom', type: 'file' },
        { name: 'alt.bin', type: 'file' },
      ],
      [`${base}games/arkanoid/`]: [
        { name: 'game.json', type: 'file' },
        { name: 'arkanoid.z80', type: 'file' },
        { name: 'tune.tzx', type: 'file' },
        { name: 'cover.png', type: 'file' },
      ],
      [`${base}games/arkanoid/game.json`]: {
        name: 'Arkanoid',
        description: 'Saved game',
        autostart: false,
        autoplay: false,
      },
      [`${base}games/empty-game/`]: [
        { name: 'my game.sna', type: 'file' },
        { name: 'other.tap', type: 'file' },
      ],
    }

    const entries = await discoverRoms(base, fakeFetch(routes))
    expect(entries).toHaveLength(2)

    expect(entries[0]).toEqual({
      id: 'arkanoid',
      name: 'Arkanoid',
      description: 'Saved game',
      model: '48',
      systemRom: { name: '48.rom', url: `${base}system/48.rom` },
      snapshot: { name: 'arkanoid.z80', url: `${base}games/arkanoid/arkanoid.z80` },
      tape: { name: 'tune.tzx', url: `${base}games/arkanoid/tune.tzx` },
      coverUrl: `${base}games/arkanoid/cover.png`,
      autostart: false,
      autoplay: false,
    })

    expect(entries[1]).toEqual({
      id: 'empty-game',
      name: 'empty-game',
      description: '',
      model: '48',
      systemRom: { name: '48.rom', url: `${base}system/48.rom` },
      snapshot: { name: 'my game.sna', url: `${base}games/empty-game/my%20game.sna` },
      tape: { name: 'other.tap', url: `${base}games/empty-game/other.tap` },
      autostart: true,
      autoplay: true,
    })
  })

  it('uses *.inicio.z80 as quick snapshot and defaults autoplay to false', async () => {
    const base = 'https://example.test/roms/'
    const routes: Record<string, unknown> = {
      [`${base}games/`]: [{ name: 'game', type: 'directory' }],
      [`${base}system/`]: [{ name: '48.rom', type: 'file' }],
      [`${base}games/game/`]: [
        { name: 'game.json', type: 'file' },
        { name: 'game.inicio.z80', type: 'file' },
        { name: 'game.tzx', type: 'file' },
        { name: 'other.z80', type: 'file' },
      ],
      [`${base}games/game/game.json`]: { autoplay: true },
    }

    const entries = await discoverRoms(base, fakeFetch(routes))
    expect(entries[0]!.snapshot).toEqual({
      name: 'game.inicio.z80',
      url: `${base}games/game/game.inicio.z80`,
    })
    expect(entries[0]!.tape).toEqual({
      name: 'game.tzx',
      url: `${base}games/game/game.tzx`,
    })
    expect(entries[0]!.autoplay).toBe(false)
  })

  it('uses model 128 to choose the shared 128K ROM', async () => {
    const base = 'https://example.test/roms/'
    const routes: Record<string, unknown> = {
      [`${base}games/`]: [{ name: 'game128', type: 'directory' }],
      [`${base}system/`]: [
        { name: '48.rom', type: 'file' },
        { name: '128-es.rom', type: 'file' },
      ],
      [`${base}games/game128/`]: [
        { name: 'game.json', type: 'file' },
        { name: 'game.z80', type: 'file' },
      ],
      [`${base}games/game128/game.json`]: { name: 'Game 128', model: '128' },
    }
    const entries = await discoverRoms(base, fakeFetch(routes))
    expect(entries[0]!.model).toBe('128')
    expect(entries[0]!.systemRom).toEqual({
      name: '128-es.rom',
      url: `${base}system/128-es.rom`,
    })
  })

  it('fails clearly when no shared ROM is available', async () => {
    const base = 'https://example.test/roms/'
    const routes: Record<string, unknown> = {
      [`${base}games/`]: [{ name: 'game', type: 'directory' }],
      [`${base}system/`]: [],
      [`${base}games/game/`]: [{ name: 'game.z80', type: 'file' }],
    }
    await expect(discoverRoms(base, fakeFetch(routes))).rejects.toThrow(/No ROM/)
  })

  it('downloads file bytes and reports HTTP errors', async () => {
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url === 'https://example.test/file.z80') {
        return new Response(new Uint8Array([1, 2, 3]), { status: 200 })
      }
      return new Response('Missing', { status: 404 })
    }) as typeof fetch

    await expect(fetchFileBytes('https://example.test/file.z80', fetchImpl))
      .resolves.toEqual(new Uint8Array([1, 2, 3]))
    await expect(fetchFileBytes('https://example.test/missing', fetchImpl))
      .rejects.toThrow(/HTTP 404/)
  })
})
