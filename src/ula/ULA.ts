import { Memory } from '../memory/Memory.js'
import { decodeAttr, writePixel } from './palette.js'

/**
 * ULA – Uncommitted Logic Array
 *
 * Responsible for:
 *  - Rendering the 256×192 pixel screen from VRAM
 *  - Managing the border colour (I/O port 0xFE bits 2-0)
 *  - Flash timing (~1.56 Hz = toggles every 16 frames at 50 Hz)
 *  - Producing an ImageData-compatible pixel buffer for Canvas
 *
 * ── Screen memory layout ──────────────────────────────────────────
 *
 *  Bitmap  : 0x4000–0x57FF (6144 bytes)
 *  Attrs   : 0x5800–0x5AFF  (768 bytes)
 *
 *  The bitmap address for pixel (x, y) is NOT linear.
 *  The 256×192 screen is divided into 3 vertical thirds (0-63, 64-127, 128-191).
 *  Within each third, scanlines are interleaved by character row:
 *
 *    Address bits: 0 1 0  Y7 Y6  Y2 Y1 Y0  Y5 Y4 Y3  X4 X3 X2 X1 X0
 *                  ─────  ─────  ──────────  ──────────  ──────────────
 *                  fixed  third  pixel-row   char-row    byte column
 *
 *  Attribute address for cell (cx, cy):  0x5800 + cy*32 + cx
 *    cx = x >> 3    (0..31)
 *    cy = y >> 3    (0..23)
 *
 * ── Canvas layout ────────────────────────────────────────────────
 *
 *  Total canvas: (256 + 2*borderW) × (192 + 2*borderH)  pixels
 *  Default border: 32px each side → 320×256 canvas
 */

export const SCREEN_W  = 256
export const SCREEN_H  = 192
export const BORDER_W  = 32   // pixels, left and right
export const BORDER_H  = 24   // pixels, top and bottom
export const CANVAS_W  = SCREEN_W + BORDER_W * 2   // 320
export const CANVAS_H  = SCREEN_H + BORDER_H * 2   // 240

/** Total T-states per frame (~50.08 Hz PAL, 3.5 MHz) */
export const TSTATES_PER_FRAME = 69888
export const TSTATES_PER_LINE  = 224
export const LINES_PER_FRAME   = 312
const ACTIVE_START_LINE        = 64
const ACTIVE_END_LINE          = ACTIVE_START_LINE + SCREEN_H // 256

/** Flash toggles every 16 frames (~1.56 Hz at 50 Hz) */
const FLASH_FRAMES = 16

/** Normal-brightness border palette (BRIGHT is not applied to border) */
const NORMAL_PALETTE = [
  0x000000ff, 0x0000d7ff, 0xd70000ff, 0xd700d7ff,
  0x00d700ff, 0x00d7d7ff, 0xd7d700ff, 0xd7d7d7ff,
]

export class ULA {
  /** Raw RGBA pixel buffer (CANVAS_W × CANVAS_H × 4 bytes) */
  readonly pixels = new Uint8ClampedArray(CANVAS_W * CANVAS_H * 4)

  private borderColour = 7   // White by default (bits 2-0 of port 0xFE)
  private flashPhase   = false
  private frameCount   = 0
  private readonly lineBorderColours = new Uint8Array(LINES_PER_FRAME)
  private lineCapturesActive = false
  private scanline = 0
  private scanlineTstates = 0

  constructor(private readonly mem: Memory) {}

  reset(): void {
    this.borderColour = 7
    this.flashPhase = false
    this.frameCount = 0
    this.pixels.fill(0)
    this.lineBorderColours.fill(7)
    this.lineCapturesActive = false
    this.scanline = 0
    this.scanlineTstates = 0
  }

  /** Start a new frame and begin capturing border colour per scanline. */
  startFrame(): void {
    this.scanline = 0
    this.scanlineTstates = 0
    this.lineBorderColours.fill(this.borderColour)
    this.lineCapturesActive = true
  }

  /** Advance the ULA clock by CPU T-states, capturing border changes per line. */
  advance(tstates: number): void {
    if (!this.lineCapturesActive) this.startFrame()
    this.scanlineTstates += tstates
    while (this.scanlineTstates >= TSTATES_PER_LINE) {
      this.scanlineTstates -= TSTATES_PER_LINE
      this.scanline++
      if (this.scanline < LINES_PER_FRAME) {
        this.lineBorderColours[this.scanline] = this.borderColour
      }
    }
  }

  getScanline(): number { return this.scanline }

  getLineBorderColour(line: number): number {
    if (!this.lineCapturesActive) return this.borderColour
    return this.lineBorderColours[Math.max(0, Math.min(LINES_PER_FRAME - 1, line))] ?? this.borderColour
  }

  // ─────────────────────────────────────────────────────────────────
  // I/O port write (called by CPU when it writes to port 0xFE)
  // ─────────────────────────────────────────────────────────────────

  writePort(value: number): void {
    this.borderColour = value & 0x07
  }

  getBorderColour(): number {
    return this.borderColour
  }

  /** Directly set border colour — used by snapshot loaders */
  setBorderColour(colour: number): void {
    this.borderColour = colour & 0x07
  }

  // ─────────────────────────────────────────────────────────────────
  // Bitmap address decoder
  //
  //  The Spectrum bitmap address encodes y and x in a non-linear way:
  //
  //  Bit:  15 14 13  12  11  10  9   8   7   6   5   4   3   2   1   0
  //         0  1  0  y7  y6  y2  y1  y0  y5  y4  y3  x4  x3  x2  x1  x0
  //
  //  Where y7:y6 = third (0,1,2), y5:y3 = char row within third,
  //  y2:y0 = pixel row within character
  // ─────────────────────────────────────────────────────────────────

  static bitmapAddress(x: number, y: number): number {
    const y210 = y & 0x07         // bits 2-0 of y  (pixel row inside char)
    const y543 = (y >> 3) & 0x07  // bits 5-3 of y  (char row inside third)
    const y76  = (y >> 6) & 0x03  // bits 7-6 of y  (which third)
    const xByte = (x >> 3) & 0x1f // column byte 0-31

    return 0x4000 |
      (y76  << 11) |
      (y210 << 8)  |
      (y543 << 5)  |
      xByte
  }

  static attrAddress(x: number, y: number): number {
    const cx = (x >> 3) & 0x1f
    const cy = (y >> 3) & 0x1f
    return 0x5800 + cy * 32 + cx
  }

  // ─────────────────────────────────────────────────────────────────
  // Full frame render — call once per 50 Hz tick
  // ─────────────────────────────────────────────────────────────────

  renderFrame(): void {
    this.frameCount++
    if (this.frameCount >= FLASH_FRAMES) {
      this.frameCount = 0
      this.flashPhase = !this.flashPhase
    }

    this.renderBorder()
    this.renderScreen()
  }

  // ─────────────────────────────────────────────────────────────────
  // Border
  // ─────────────────────────────────────────────────────────────────

  private renderBorder(): void {
    // Border uses only normal brightness (no BRIGHT flag)
    const borderRGBA = (line: number): number => {
      const colour = this.getLineBorderColour(line)
      return NORMAL_PALETTE[colour] ?? 0xd7d7d7ff
    }

    // Top border (map canvas rows onto the top border scanlines)
    for (let row = 0; row < BORDER_H; row++) {
      const line = Math.min(ACTIVE_START_LINE - 1, Math.floor((row * ACTIVE_START_LINE) / BORDER_H))
      const rgba = borderRGBA(line)
      const rowStart = row * CANVAS_W
      for (let col = 0; col < CANVAS_W; col++) {
        writePixel(this.pixels, (rowStart + col) * 4, rgba)
      }
    }
    // Bottom border
    const bottomScanlines = LINES_PER_FRAME - ACTIVE_END_LINE
    for (let row = 0; row < BORDER_H; row++) {
      const line = Math.min(LINES_PER_FRAME - 1, ACTIVE_END_LINE + Math.floor((row * bottomScanlines) / BORDER_H))
      const rgba = borderRGBA(line)
      const rowStart = (BORDER_H + SCREEN_H + row) * CANVAS_W
      for (let col = 0; col < CANVAS_W; col++) {
        writePixel(this.pixels, (rowStart + col) * 4, rgba)
      }
    }
    // Left and right strips on screen rows (one Spectrum scanline per row)
    for (let row = 0; row < SCREEN_H; row++) {
      const rgba = borderRGBA(ACTIVE_START_LINE + row)
      const rowStart = (BORDER_H + row) * CANVAS_W
      // Left
      for (let col = 0; col < BORDER_W; col++) {
        writePixel(this.pixels, (rowStart + col) * 4, rgba)
      }
      // Right
      for (let col = BORDER_W + SCREEN_W; col < CANVAS_W; col++) {
        writePixel(this.pixels, (rowStart + col) * 4, rgba)
      }
    }
  }

  // ─────────────────────────────────────────────────────────────────
  // Screen pixels
  // ─────────────────────────────────────────────────────────────────

  private renderScreen(): void {
    for (let y = 0; y < SCREEN_H; y++) {
      const bitmapBase = ULA.bitmapAddress(0, y)
      const attrBase   = ULA.attrAddress(0, y)

      for (let xByte = 0; xByte < 32; xByte++) {
        const bitmap = this.mem.read(bitmapBase + xByte)
        const attr   = this.mem.read(attrBase   + xByte)
        const { ink, paper } = decodeAttr(attr, this.flashPhase)

        for (let bit = 7; bit >= 0; bit--) {
          const pixelSet = (bitmap >> bit) & 1
          const rgba     = pixelSet ? ink : paper

          const screenX  = xByte * 8 + (7 - bit)
          const screenY  = y
          const canvasX  = BORDER_W + screenX
          const canvasY  = BORDER_H + screenY
          const offset   = (canvasY * CANVAS_W + canvasX) * 4

          writePixel(this.pixels, offset, rgba)
        }
      }
    }
  }

  // ─────────────────────────────────────────────────────────────────
  // Accessors for tests / renderer
  // ─────────────────────────────────────────────────────────────────

  isFlashPhase(): boolean { return this.flashPhase }
  getFrameCount(): number { return this.frameCount }

  /** Force flash phase for snapshot restore */
  setFlashPhase(phase: boolean): void { this.flashPhase = phase }
}
