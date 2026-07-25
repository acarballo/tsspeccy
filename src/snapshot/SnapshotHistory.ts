/**
 * SnapshotHistory
 *
 * Persists the last N snapshots in localStorage so they can be
 * reloaded quickly without picking the file again.
 *
 * Each entry stores:
 *   - name: original filename
 *   - date: ISO timestamp of when it was loaded
 *   - data: Base64-encoded snapshot bytes
 */

export interface HistoryEntry {
  name: string
  date: string       // ISO string
  data: string       // Base64
}

const STORAGE_KEY = 'tsspeccy_snap_history'
const MAX_ENTRIES = 5

// ── Encode / decode ───────────────────────────────────────────────

export function encodeSnapshot(buf: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < buf.length; i++) binary += String.fromCharCode(buf[i]!)
  return btoa(binary)
}

export function decodeSnapshot(b64: string): Uint8Array {
  const binary = atob(b64)
  const buf = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) buf[i] = binary.charCodeAt(i)
  return buf
}

// ── Storage helpers ───────────────────────────────────────────────

function readEntries(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    return JSON.parse(raw) as HistoryEntry[]
  } catch {
    return []
  }
}

function writeEntries(entries: HistoryEntry[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries))
  } catch {
    // localStorage full — try removing oldest and retry once
    try {
      const trimmed = entries.slice(0, MAX_ENTRIES - 1)
      localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed))
    } catch { /* give up silently */ }
  }
}

// ── Public API ────────────────────────────────────────────────────

/**
 * Add a snapshot to the history. If a snapshot with the same name
 * already exists it is replaced (moved to the top).
 */
export function addToHistory(name: string, data: Uint8Array): void {
  const entries = readEntries().filter(e => e.name !== name)
  entries.unshift({ name, date: new Date().toISOString(), data: encodeSnapshot(data) })
  writeEntries(entries.slice(0, MAX_ENTRIES))
}

/** Return all history entries, most recent first */
export function getHistory(): HistoryEntry[] {
  return readEntries()
}

/** Remove a single entry by name */
export function removeFromHistory(name: string): void {
  writeEntries(readEntries().filter(e => e.name !== name))
}

/** Clear all history */
export function clearHistory(): void {
  try { localStorage.removeItem(STORAGE_KEY) } catch { /* ignore */ }
}

/** Format date string for display: "11 Jun 2025, 14:30" */
export function formatDate(iso: string): string {
  try {
    const d = new Date(iso)
    // Si la fecha es inválida, d.getTime() devuelve NaN
    if (isNaN(d.getTime())) {
      return iso
    }
    return d.toLocaleString(undefined, {
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    })
  } catch {
    return iso
  }
}
