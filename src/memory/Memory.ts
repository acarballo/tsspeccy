/**
 * ZX Spectrum memory map — 48K and 128K/+2
 *
 * 48K:
 *   0x0000–0x3FFF  ROM (16 KB, read-only)
 *   0x4000–0x7FFF  RAM bank 5 (screen + general RAM)
 *   0x8000–0xBFFF  RAM bank 2
 *   0xC000–0xFFFF  RAM bank 0
 *
 * 128K:
 *   Two 16 KB ROM pages (selected by port 0x7FFD bit 4)
 *   Eight 16 KB RAM banks; 0xC000 bank is selected by 0x7FFD bits 0-2.
 *   Screen is bank 5 or bank 7 (bit 3). Bit 5 locks paging until reset.
 */
export type SpectrumModel = '48' | '128'

const BANK_SIZE = 0x4000
const RAM_BANKS = 8

export class Memory {
  private _model: SpectrumModel
  private readonly ram = new Uint8Array(RAM_BANKS * BANK_SIZE)
  private readonly romPages: [Uint8Array, Uint8Array] = [
    new Uint8Array(BANK_SIZE),
    new Uint8Array(BANK_SIZE),
  ]
  private port7ffd = 0
  private pagingLocked = false

  constructor(model: SpectrumModel = '48') {
    this._model = model
  }

  get model(): SpectrumModel { return this._model }

  setModel(model: SpectrumModel): void {
    this._model = model
    this.resetPaging()
  }

  resetPaging(): void {
    this.port7ffd = 0
    this.pagingLocked = false
  }

  /** Load a 16 KB (48K) or 32 KB (128K, two 16 KB pages) ROM image. */
  loadROM(rom: Uint8Array): void {
    if (rom.length > BANK_SIZE * 2) throw new Error('ROM too large (max 32 KB)')
    this.romPages[0].fill(0)
    this.romPages[1].fill(0)
    if (rom.length > BANK_SIZE) {
      this._model = '128'
      this.romPages[0].set(rom.subarray(0, BANK_SIZE), 0)
      this.romPages[1].set(rom.subarray(BANK_SIZE, BANK_SIZE * 2), 0)
    } else {
      this.romPages[0].set(rom, 0)
    }
    this.resetPaging()
  }

  /** Clear RAM and ROM pages (used before loading a game). */
  clear(): void {
    this.ram.fill(0)
    this.romPages[0].fill(0)
    this.romPages[1].fill(0)
    this.resetPaging()
  }

  private romPage(): Uint8Array {
    const page = this._model === '128' ? ((this.port7ffd >> 4) & 1) : 0
    return this.romPages[page] ?? this.romPages[0]
  }

  private slot3Bank(): number {
    return this._model === '128' ? (this.port7ffd & 0x07) : 0
  }

  private screenBank(): number {
    return this._model === '128' && (this.port7ffd & 0x08) !== 0 ? 7 : 5
  }

  read(addr: number): number {
    addr &= 0xffff
    if (addr < BANK_SIZE) return this.romPage()[addr] ?? 0
    if (addr < 0x8000) return this.ram[5 * BANK_SIZE + (addr - 0x4000)] ?? 0
    if (addr < 0xc000) return this.ram[2 * BANK_SIZE + (addr - 0x8000)] ?? 0
    return this.ram[this.slot3Bank() * BANK_SIZE + (addr - 0xc000)] ?? 0
  }

  write(addr: number, value: number): void {
    addr &= 0xffff
    if (addr < BANK_SIZE) return // ROM is read-only for the CPU
    const v = value & 0xff
    if (addr < 0x8000) {
      this.ram[5 * BANK_SIZE + (addr - 0x4000)] = v
    } else if (addr < 0xc000) {
      this.ram[2 * BANK_SIZE + (addr - 0x8000)] = v
    } else {
      this.ram[this.slot3Bank() * BANK_SIZE + (addr - 0xc000)] = v
    }
  }

  read16(addr: number): number {
    return this.read(addr) | (this.read(addr + 1) << 8)
  }

  write16(addr: number, value: number): void {
    this.write(addr, value & 0xff)
    this.write(addr + 1, (value >> 8) & 0xff)
  }

  /** Direct access for snapshot loading / tests (bypasses ROM protection). */
  poke(addr: number, value: number): void {
    addr &= 0xffff
    const v = value & 0xff
    if (addr < BANK_SIZE) {
      this.romPage()[addr] = v
      return
    }
    if (addr < 0x8000) {
      this.ram[5 * BANK_SIZE + (addr - 0x4000)] = v
    } else if (addr < 0xc000) {
      this.ram[2 * BANK_SIZE + (addr - 0x8000)] = v
    } else {
      this.ram[this.slot3Bank() * BANK_SIZE + (addr - 0xc000)] = v
    }
  }

  /** Bulk load for snapshot restoring (logical addresses, bypasses ROM protection). */
  load(offset: number, bytes: Uint8Array): void {
    for (let i = 0; i < bytes.length; i++) this.poke(offset + i, bytes[i]!)
  }

  /** Read/write a physical 16 KB RAM bank (used by 128K snapshots). */
  getBank(bank: number): Uint8Array {
    const b = bank & 0x07
    return this.ram.subarray(b * BANK_SIZE, (b + 1) * BANK_SIZE)
  }

  loadBank(bank: number, bytes: Uint8Array): void {
    const b = bank & 0x07
    this.ram.set(bytes.subarray(0, BANK_SIZE), b * BANK_SIZE)
  }

  /** ULA screen memory access: always physical bank 5 (or 7 shadow in 128K). */
  readScreen(addr: number): number {
    const offset = (addr - 0x4000) & 0x3fff
    return this.ram[this.screenBank() * BANK_SIZE + offset] ?? 0
  }

  getVideoRAM(): Uint8Array {
    const bank = this.screenBank()
    return this.ram.slice(bank * BANK_SIZE, bank * BANK_SIZE + 0x1b00)
  }

  writePort7FFD(value: number): void {
    if (this._model !== '128' || this.pagingLocked) return
    const v = value & 0xff
    this.port7ffd = v & 0x1f
    if ((v & 0x20) !== 0) this.pagingLocked = true
  }

  readPort7FFD(): number {
    return this.port7ffd | (this.pagingLocked ? 0x20 : 0)
  }
}
