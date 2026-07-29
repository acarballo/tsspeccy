import { ULA, CANVAS_W, CANVAS_H } from './ULA.js'

/**
 * Renderer
 *
 * Bridges the ULA pixel buffer to an HTML5 Canvas.
 * Supports an optional CRT filter that adds scanlines, vignette,
 * curvature and phosphor glow for a retro TV look.
 */

export type CRTMode = 'off' | 'scanlines' | 'full'

export class Renderer {
  private readonly ctx:       CanvasRenderingContext2D
  private readonly imageData: ImageData

  /** CRT filter mode */
  crtMode: CRTMode = 'off'

  // ── CRT overlay canvas (same pixel size as main canvas) ──────────
  private crtOverlay:    HTMLCanvasElement | null = null
  private crtCtx:        CanvasRenderingContext2D | null = null
  private crtBuilt       = false

  // ── Flicker state ────────────────────────────────────────────────
  private flickerPhase = 0

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly ula: ULA,
  ) {
    canvas.width  = CANVAS_W
    canvas.height = CANVAS_H

    const ctx = canvas.getContext('2d', { willReadFrequently: false })
    if (!ctx) throw new Error('Could not get 2D canvas context')
    this.ctx = ctx
    this.imageData = this.ctx.createImageData(CANVAS_W, CANVAS_H)
  }

  // ─────────────────────────────────────────────────────────────────
  // Public draw
  // ─────────────────────────────────────────────────────────────────

  drawFrame(): void {
    // 1. Write ULA pixels to canvas
    this.imageData.data.set(this.ula.pixels)
    this.ctx.putImageData(this.imageData, 0, 0)

    // 2. Apply CRT post-process
    if (this.crtMode !== 'off') this.applyCRT()
  }

  // ─────────────────────────────────────────────────────────────────
  // CRT filter
  // ─────────────────────────────────────────────────────────────────

  private applyCRT(): void {
    const ctx = this.ctx
    const w   = CANVAS_W
    const h   = CANVAS_H

    if (this.crtMode === 'full') {
      this.applyFullCRT(ctx, w, h)
    } else {
      this.applyScanlines(ctx, w, h)
    }
  }

  // ── Scanlines only (lightweight) ─────────────────────────────────

  private applyScanlines(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    // Dark line every 2 pixels
    ctx.fillStyle = 'rgba(0,0,0,0.25)'
    for (let y = 1; y < h; y += 2) {
      ctx.fillRect(0, y, w, 1)
    }
  }

  // ── Full CRT (scanlines + vignette + RGB blur + subtle flicker) ───

  private applyFullCRT(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    // ── 1. RGB phosphor column tint ──────────────────────────────
    // Subtle vertical RGB stripe pattern (every 3 columns)
    // gives a very faint subpixel feel
    const stripeAlpha = 0.06
    for (let x = 0; x < w; x += 3) {
      ctx.fillStyle = `rgba(255,0,0,${stripeAlpha})`
      ctx.fillRect(x,   0, 1, h)
      ctx.fillStyle = `rgba(0,255,0,${stripeAlpha})`
      ctx.fillRect(x+1, 0, 1, h)
      ctx.fillStyle = `rgba(0,0,255,${stripeAlpha})`
      ctx.fillRect(x+2, 0, 1, h)
    }

    // ── 2. Scanlines ─────────────────────────────────────────────
    ctx.fillStyle = 'rgba(0,0,0,0.22)'
    for (let y = 1; y < h; y += 2) {
      ctx.fillRect(0, y, w, 1)
    }

    // ── 3. Vignette (radial darkening toward edges) ───────────────
    const gradient = ctx.createRadialGradient(
      w / 2, h / 2, h * 0.25,   // inner circle (bright center)
      w / 2, h / 2, h * 0.85,   // outer circle (dark edges)
    )
    gradient.addColorStop(0,   'rgba(0,0,0,0)')
    gradient.addColorStop(0.6, 'rgba(0,0,0,0)')
    gradient.addColorStop(1,   'rgba(0,0,0,0.55)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, w, h)

    // ── 4. Subtle flicker (±1.5% brightness) ─────────────────────
    this.flickerPhase = (this.flickerPhase + 1) % 8
    if (this.flickerPhase < 2) {
      ctx.fillStyle = 'rgba(255,255,255,0.015)'
      ctx.fillRect(0, 0, w, h)
    } else if (this.flickerPhase === 5) {
      ctx.fillStyle = 'rgba(0,0,0,0.015)'
      ctx.fillRect(0, 0, w, h)
    }

    // ── 5. Screen curvature illusion via corner darkening ─────────
    // (true barrel distortion needs WebGL; this cheap version
    //  darkens corners more aggressively to suggest curvature)
    const corner = ctx.createRadialGradient(
      w / 2, h / 2, Math.min(w, h) * 0.3,
      w / 2, h / 2, Math.max(w, h) * 0.75,
    )
    corner.addColorStop(0,   'rgba(0,0,0,0)')
    corner.addColorStop(0.8, 'rgba(0,0,0,0)')
    corner.addColorStop(1,   'rgba(0,0,0,0.35)')
    ctx.fillStyle = corner
    ctx.fillRect(0, 0, w, h)

    // ── 6. Faint green phosphor tint ─────────────────────────────
    ctx.fillStyle = 'rgba(0,20,0,0.04)'
    ctx.fillRect(0, 0, w, h)
  }
}
