import {
  isQuickSnapshotFile,
  pickRomFile,
  parseAutoIndex,
  parseGameMetadata,
  selectGameFiles,
  type AutoIndexEntry,
  type GameMetadata,
  type RomEntry,
} from './RomScanner.js'

async function fetchAutoIndex(url: string, fetchImpl: typeof fetch): Promise<AutoIndexEntry[]> {
  const response = await fetchImpl(url, { cache: 'no-store' })
  if (!response.ok) {
    throw new Error(`Cannot read ${url} (HTTP ${response.status})`)
  }
  return parseAutoIndex(await response.json())
}

function joinUrl(base: string, ...segments: string[]): string {
  return base + segments.map(segment => encodeURIComponent(segment)).join('/')
}

export async function discoverRoms(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<RomEntry[]> {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`

  const [gamesIndex, systemIndex] = await Promise.all([
    fetchAutoIndex(`${base}games/`, fetchImpl),
    fetchAutoIndex(`${base}system/`, fetchImpl),
  ])

  const systemRomFiles = systemIndex.filter(entry => entry.type === 'file').map(entry => entry.name)
  const gameDirs = gamesIndex
    .filter(entry => entry.type === 'directory')
    .map(entry => entry.name)

  const roms: RomEntry[] = []
  for (const id of gameDirs) {
    const gameBase = joinUrl(`${base}games/`, id) + '/'
    const filesIndex = await fetchAutoIndex(gameBase, fetchImpl)
    const files = filesIndex.filter(entry => entry.type === 'file').map(entry => entry.name)

    let metadata: GameMetadata = {}
    const metadataFile = files.find(file => file.toLowerCase() === 'game.json')
    if (metadataFile) {
      const response = await fetchImpl(gameBase + encodeURIComponent(metadataFile), { cache: 'no-store' })
      if (!response.ok) {
        throw new Error(`Cannot read ${gameBase}${metadataFile} (HTTP ${response.status})`)
      }
      metadata = parseGameMetadata(await response.json())
    }

    const selected = selectGameFiles(files, metadata)
    const quickSnapshot = selected.snapshot !== undefined && isQuickSnapshotFile(selected.snapshot)
    const romName = pickRomFile(systemRomFiles, metadata.rom, metadata.model)
    if (romName === undefined) {
      throw new Error(`No ROM (*.rom or *.bin) found in ${base}system/ for game "${id}"`)
    }

    const model = metadata.model ?? (romName.toLowerCase().startsWith('128') ? '128' : '48')
    const entry: RomEntry = {
      id,
      name: metadata.name?.trim() || id,
      description: metadata.description ?? '',
      model,
      systemRom: {
        name: romName,
        url: joinUrl(`${base}system/`, romName),
      },
      autostart: metadata.autostart ?? true,
      autoplay: quickSnapshot ? false : (metadata.autoplay ?? true),
    }

    if (selected.snapshot !== undefined) {
      entry.snapshot = {
        name: selected.snapshot,
        url: gameBase + encodeURIComponent(selected.snapshot),
      }
    }
    if (selected.tape !== undefined) {
      entry.tape = {
        name: selected.tape,
        url: gameBase + encodeURIComponent(selected.tape),
      }
    }
    if (selected.cover !== undefined) {
      entry.coverUrl = gameBase + encodeURIComponent(selected.cover)
    }

    roms.push(entry)
  }

  roms.sort((a, b) => a.name.localeCompare(b.name))
  return roms
}

export async function fetchFileBytes(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Uint8Array> {
  const response = await fetchImpl(url)
  if (!response.ok) {
    throw new Error(`Cannot download ${url} (HTTP ${response.status})`)
  }
  return new Uint8Array(await response.arrayBuffer())
}
