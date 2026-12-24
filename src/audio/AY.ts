/**
 * AY-3-8912 sound chip (ZX Spectrum 128K/+2).
 *
 * Ports (decoded in IOBus):
 *   0xFFFD  select register (low 4 bits)
 *   0xBFFD  read/write selected register
 *
 * A lightweight tone/noise/envelope generator is included so 128K games
 * have AY audio mixed with the beeper. Exact envelope shapes are approximate.
 */
export class AY38912 {
  private readonly registers = new Uint8Array(16)
  private selected = 0

  private readonly tonePhase = [0, 0, 0]
  private noisePhase = 0
  private noiseLfsr = 0x1ffff
  private envPhase = 0
  private envStep = 0
  private envLevel = 0

  reset(): void {
    this.registers.fill(0)
    this.selected = 0
    this.tonePhase.fill(0)
    this.noisePhase = 0
    this.noiseLfsr = 0x1ffff
    this.envPhase = 0
    this.envStep = 0
    this.envLevel = 0
  }

  selectRegister(value: number): void {
    this.selected = value & 0x0f
  }

  writeData(value: number): void {
    this.registers[this.selected] = value & 0xff
  }

  readData(): number {
    // Register 14 is the I/O port A input; with no external device pull-ups
    // read 0xFF. Register 15 is the port B output register.
    if (this.selected === 14) return 0xff
    return this.registers[this.selected] ?? 0xff
  }

  readRegister(register: number): number {
    return this.registers[register & 0x0f] ?? 0
  }

  writeRegister(register: number, value: number): void {
    this.registers[register & 0x0f] = value & 0xff
  }

  getSelectedRegister(): number { return this.selected }

  /** Advance the AY clock by a number of AY ticks (CPU clock / 2). */
  private advance(ticks: number): void {
    for (let ch = 0; ch < 3; ch++) {
      const period = ((this.registers[ch * 2 + 1]! & 0x0f) << 8) | this.registers[ch * 2]!
      // AY tone frequency = clock / (16 * period)
      this.tonePhase[ch] = (this.tonePhase[ch]! + ticks / (16 * Math.max(1, period))) % 1
    }

    const noisePeriod = this.registers[6]! & 0x1f
    this.noisePhase += ticks / (16 * Math.max(1, noisePeriod))
    while (this.noisePhase >= 1) {
      this.noisePhase -= 1
      const bit = (this.noiseLfsr & 1) ^ ((this.noiseLfsr >> 3) & 1)
      this.noiseLfsr = (this.noiseLfsr >> 1) | (bit << 16)
    }

    const envPeriod = ((this.registers[12]! << 8) | this.registers[11]!) || 1
    this.envPhase += ticks / (256 * envPeriod)
    while (this.envPhase >= 1) {
      this.envPhase -= 1
      this.advanceEnvelope()
    }
  }

  private advanceEnvelope(): void {
    const shape = this.registers[13]! & 0x0f
    // Basic saw/triangle approximation for the 16 envelope shapes.
    this.envStep = (this.envStep + 1) & 0x0f
    const rising = (shape & 0x01) !== 0
    const alternate = (shape & 0x02) !== 0
    const held = (shape & 0x08) !== 0
    if (held && this.envStep === 0) {
      this.envLevel = 0
      return
    }
    const pos = alternate ? this.envStep : ((shape & 0x04) ? this.envStep : 15 - this.envStep)
    this.envLevel = rising ? pos : 15 - pos
  }

  /** Return the next mixed AY sample in 0..1 for the given number of AY ticks. */
  nextSample(ticks: number): number {
    this.advance(ticks)
    const mixer = this.registers[7]!
    let sum = 0
    for (let ch = 0; ch < 3; ch++) {
      const toneEnabled = (mixer & (1 << ch)) === 0
      const noiseEnabled = (mixer & (1 << (ch + 3))) === 0
      const tone = toneEnabled ? (this.tonePhase[ch]! < 0.5 ? 1 : 0) : 1
      const noise = noiseEnabled ? (this.noiseLfsr & 1) : 1
      const gate = tone & noise
      const ampReg = this.registers[8 + ch]!
      const amp = (ampReg & 0x10) !== 0 ? this.envLevel : (ampReg & 0x0f)
      if (gate) sum += amp
    }
    return sum / 45
  }
}
