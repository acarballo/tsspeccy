/**
 * SaveSnapshot
 *
 * Serialises the current emulator state into a .z80 file:
 *   48K: uncompressed v1 (30-byte header + 49152 bytes of RAM).
 *   128K: uncompressed v3 (87-byte header + eight 16K RAM pages).
 */

import type { Registers } from '../cpu/Registers.js'
import type { Memory }    from '../memory/Memory.js'
import type { ULA }       from '../ula/ULA.js'
import type { AY38912 }   from '../audio/AY.js'

export interface SnapshotSource {
  regs:   Registers
  halted: boolean
  mem:    Memory
  ula:    ULA
  ay?:    AY38912
}

const HEADER_SIZE = 30
const RAM_SIZE    = 49152  // 0x4000–0xFFFF (48K)
const TOTAL_SIZE  = HEADER_SIZE + RAM_SIZE

function writeMainHeader(out: Uint8Array, src: SnapshotSource, pc: number): void {
  const regs = src.regs
  out[0]  = regs.A
  out[1]  = regs.F
  out[2]  = regs.C
  out[3]  = regs.B
  out[4]  = regs.L
  out[5]  = regs.H
  out[6]  = pc & 0xff
  out[7]  = (pc >> 8) & 0xff
  out[8]  = regs.SP & 0xff
  out[9]  = (regs.SP >> 8) & 0xff
  out[10] = regs.I
  out[11] = regs.R & 0x7f
  // misc byte: bit0=R bit7, bits3-1=border colour, bit5=0 (uncompressed)
  out[12] = ((regs.R & 0x80) ? 1 : 0) | ((src.ula.getBorderColour() & 0x07) << 1)
  out[13] = regs.E
  out[14] = regs.D
  out[15] = regs.C_
  out[16] = regs.B_
  out[17] = regs.E_
  out[18] = regs.D_
  out[19] = regs.L_
  out[20] = regs.H_
  out[21] = regs.A_
  out[22] = regs.F_
  out[23] = regs.IY & 0xff
  out[24] = (regs.IY >> 8) & 0xff
  out[25] = regs.IX & 0xff
  out[26] = (regs.IX >> 8) & 0xff
  out[27] = regs.IFF1 ? 1 : 0
  out[28] = regs.IFF2 ? 1 : 0
  out[29] = regs.IM & 0x03
}

/** Serialise current state to .z80 (v1 for 48K, v3 for 128K). */
export function saveZ80(src: SnapshotSource): Uint8Array {
  if (src.mem.model === '128') return saveZ80V3(src)

  const out = new Uint8Array(TOTAL_SIZE)
  // In v1 PC=0x0000 signals a v2/v3 file; guard against that edge case.
  const pc = src.regs.PC === 0 ? 0x0001 : src.regs.PC
  writeMainHeader(out, src, pc)

  for (let addr = 0x4000; addr <= 0xffff; addr++) {
    out[HEADER_SIZE + (addr - 0x4000)] = src.mem.read(addr)
  }
  return out
}

/** Serialise current 128K state to .z80 v3 with all 8 RAM banks. */
export function saveZ80V3(src: SnapshotSource): Uint8Array {
  const EXT_LEN = 55
  const PREFIX = 32 + EXT_LEN // 87
  const PAGE_BLOCK = 3 + 0x4000
  const out = new Uint8Array(PREFIX + 8 * PAGE_BLOCK)

  // v2/v3 marker: PC field in the classic header is zero.
  writeMainHeader(out, src, 0)

  // Extended header (length 55, bytes 32..86)
  out[30] = EXT_LEN & 0xff
  out[31] = (EXT_LEN >> 8) & 0xff
  out[32] = src.regs.PC & 0xff
  out[33] = (src.regs.PC >> 8) & 0xff
  out[34] = 4 // hardware: 128K (v3 numbering)
  out[35] = src.mem.readPort7FFD() & 0xff
  out[36] = 0 // standard ROM
  out[37] = 0 // emulation flags
  out[38] = src.ay?.getSelectedRegister() ?? 0
  for (let i = 0; i < 16; i++) out[39 + i] = src.ay?.readRegister(i) ?? 0

  let offset = PREFIX
  for (let bank = 0; bank < 8; bank++) {
    out[offset]     = 0xff // uncompressed length 0xFFFF
    out[offset + 1] = 0xff
    out[offset + 2] = bank + 3 // 128K page numbers 3..10
    out.set(src.mem.getBank(bank), offset + 3)
    offset += PAGE_BLOCK
  }
  return out
}

/**
 * Trigger a browser download of the snapshot data.
 * filename should end in .z80
 */
export function downloadSnapshot(data: Uint8Array, filename: string): void {
  const blob = new Blob([data.buffer as ArrayBuffer], { type: 'application/octet-stream' })
  const url  = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  a.href     = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}
