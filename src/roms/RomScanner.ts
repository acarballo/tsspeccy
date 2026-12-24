export interface AutoIndexEntry {
  name: string
  type: 'file' | 'directory' | 'other'
}

export type SpectrumModel = '48' | '128'

export interface GameMetadata {
  name?: string
  description?: string
  model?: SpectrumModel
  rom?: string
  snapshot?: string
  tape?: string
  cover?: string
  autostart?: boolean
  autoplay?: boolean
}

export interface RomFile {
  name: string
  url: string
}

export interface RomEntry {
  id: string
  name: string
  description: string
  model: SpectrumModel
  systemRom: RomFile
  snapshot?: RomFile
  tape?: RomFile
  coverUrl?: string
  autostart: boolean
  autoplay: boolean
}

export function isSafeSegment(name: string): boolean {
  if (!name || name === '.' || name === '..') return false
  if (name.includes('/') || name.includes('\\') || name.includes('\0')) return false
  if (name.startsWith('.')) return false
  return true
}

/** `*.inicio.z80` snapshots are preferred for instant game loading. */
export function isQuickSnapshotFile(name: string): boolean {
  return /\.inicio\.z80$/i.test(name)
}

export function parseAutoIndex(raw: unknown): AutoIndexEntry[] {
  if (!Array.isArray(raw)) {
    throw new Error('Invalid autoindex response: expected a JSON array')
  }

  const entries: AutoIndexEntry[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const name = record['name']
    if (typeof name !== 'string' || !isSafeSegment(name)) continue
    const rawType = record['type']
    const type = rawType === 'directory' ? 'directory' : rawType === 'file' ? 'file' : 'other'
    entries.push({ name, type })
  }
  return entries
}

function optionalString(record: Record<string, unknown>, key: string, allowEmpty = false): string | undefined {
  const value = record[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string' || (!allowEmpty && value.trim() === '')) {
    throw new Error(`game.json: "${key}" must be a ${allowEmpty ? '' : 'non-empty '}string`)
  }
  return value
}

function optionalFileName(record: Record<string, unknown>, key: string): string | undefined {
  const value = optionalString(record, key)
  if (value === undefined) return undefined
  if (!isSafeSegment(value)) {
    throw new Error(`game.json: "${key}" must be a plain file name`)
  }
  return value
}

function optionalBoolean(record: Record<string, unknown>, key: string): boolean | undefined {
  const value = record[key]
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'boolean') {
    throw new Error(`game.json: "${key}" must be a boolean`)
  }
  return value
}

export function parseGameMetadata(raw: unknown): GameMetadata {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('game.json must contain a JSON object')
  }

  const record = raw as Record<string, unknown>
  const metadata: GameMetadata = {}

  const name = optionalString(record, 'name', true)
  if (name !== undefined) metadata.name = name
  const description = optionalString(record, 'description', true)
  if (description !== undefined) metadata.description = description
  const model = record['model']
  if (model !== undefined && model !== null) {
    if (model !== '48' && model !== '128') {
      throw new Error('game.json: "model" must be "48" or "128"')
    }
    metadata.model = model
  }
  const rom = optionalFileName(record, 'rom')
  if (rom !== undefined) metadata.rom = rom
  const snapshot = optionalFileName(record, 'snapshot')
  if (snapshot !== undefined) metadata.snapshot = snapshot
  const tape = optionalFileName(record, 'tape')
  if (tape !== undefined) metadata.tape = tape
  const cover = optionalFileName(record, 'cover')
  if (cover !== undefined) metadata.cover = cover
  const autostart = optionalBoolean(record, 'autostart')
  if (autostart !== undefined) metadata.autostart = autostart
  const autoplay = optionalBoolean(record, 'autoplay')
  if (autoplay !== undefined) metadata.autoplay = autoplay

  return metadata
}

function chooseFile(
  files: readonly string[],
  requested: string | undefined,
  pattern: RegExp,
  label: string,
): string | undefined {
  if (requested !== undefined) {
    if (!files.includes(requested)) {
      throw new Error(`${label} file "${requested}" not found in game folder`)
    }
    return requested
  }
  return files.find(file => pattern.test(file))
}

export function selectGameFiles(
  files: readonly string[],
  metadata: GameMetadata,
): { snapshot?: string; tape?: string; cover?: string } {
  let snapshot: string | undefined
  if (metadata.snapshot !== undefined) {
    snapshot = chooseFile(files, metadata.snapshot, /\.(z80|sna)$/i, 'Snapshot')
  } else {
    snapshot = files.find(isQuickSnapshotFile) ?? files.find(file => !isQuickSnapshotFile(file) && /\.(z80|sna)$/i.test(file))
  }
  const tape = chooseFile(files, metadata.tape, /\.(tap|tzx|blk)$/i, 'Tape')
  const cover = chooseFile(files, metadata.cover, /\.(png|jpe?g|webp|gif|svg)$/i, 'Cover')

  const selected: { snapshot?: string; tape?: string; cover?: string } = {}
  if (snapshot !== undefined) selected.snapshot = snapshot
  if (tape !== undefined) selected.tape = tape
  if (cover !== undefined) selected.cover = cover
  return selected
}

export function pickRomFile(
  files: readonly string[],
  requested?: string,
  model?: SpectrumModel,
): string | undefined {
  const roms = files.filter(file => /\.(rom|bin)$/i.test(file))
  if (requested !== undefined) {
    if (!roms.includes(requested)) {
      throw new Error(`ROM file "${requested}" not found in roms/system`)
    }
    return requested
  }
  if (model === '128') {
    const match = roms.find(file => /^128.*\.(rom|bin)$/i.test(file))
    if (match === undefined) {
      throw new Error('No 128K ROM (*.rom or *.bin starting with "128") found in roms/system')
    }
    return match
  }
  return roms.find(file => file.toLowerCase() === '48.rom') ?? roms[0]
}
