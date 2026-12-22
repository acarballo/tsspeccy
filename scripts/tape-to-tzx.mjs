#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'

const TZX_HEADER = Buffer.from([
  0x5a, 0x58, 0x54, 0x61, 0x70, 0x65, 0x21, // "ZXTape!"
  0x1a,
  0x01, 0x14, // TZX version 1.20
])

function parseTapBlocks(data) {
  if (data.length === 0) throw new Error('Input tape is empty')

  const blocks = []
  let offset = 0
  while (offset + 2 <= data.length) {
    const length = data[offset] | (data[offset + 1] << 8)
    offset += 2
    if (length === 0) throw new Error(`Invalid zero-length TAP block at offset ${offset - 2}`)
    if (offset + length > data.length) {
      throw new Error(`Truncated TAP block at offset ${offset - 2}`)
    }

    const block = data.subarray(offset, offset + length)
    offset += length

    let xor = 0
    for (const byte of block) xor ^= byte
    if (xor !== 0) {
      throw new Error(`Bad TAP checksum in block ${blocks.length + 1}`)
    }
    if (block[0] !== 0x00 && block[0] !== 0xff) {
      throw new Error(`Invalid TAP flag byte 0x${block[0].toString(16)} in block ${blocks.length + 1}`)
    }
    blocks.push(block)
  }

  if (offset !== data.length) throw new Error('Trailing bytes after last TAP block')
  return blocks
}

function tapToTzx(data, pauseMs = 1000) {
  if (!Number.isInteger(pauseMs) || pauseMs < 0 || pauseMs > 0xffff) {
    throw new Error(`Invalid pause ${pauseMs}; expected 0..65535 ms`)
  }

  const blocks = parseTapBlocks(data)
  const chunks = [TZX_HEADER]

  for (const block of blocks) {
    const header = Buffer.alloc(5 + block.length)
    header[0] = 0x10 // Standard Speed Data Block
    header.writeUInt16LE(pauseMs, 1)
    header.writeUInt16LE(block.length, 3)
    Buffer.from(block).copy(header, 5)
    chunks.push(header)
  }

  return { data: Buffer.concat(chunks), blocks: blocks.length }
}

function printUsage() {
  console.error('Usage: node scripts/tape-to-tzx.mjs <input.tap|input.blk> [output.tzx] [--pause=1000]')
}

const positional = []
let pauseMs = 1000

for (const arg of process.argv.slice(2)) {
  if (arg.startsWith('--pause=')) {
    pauseMs = Number(arg.slice('--pause='.length))
  } else if (arg === '--help' || arg === '-h') {
    printUsage()
    process.exit(0)
  } else {
    positional.push(arg)
  }
}

const [inputArg, outputArg] = positional
if (!inputArg) {
  printUsage()
  process.exit(1)
}

try {
  const inputPath = resolve(inputArg)
  const outputPath = outputArg
    ? resolve(outputArg)
    : join(dirname(inputPath), `${basename(inputPath, extname(inputPath))}.tzx`)

  const source = new Uint8Array(readFileSync(inputPath))
  const { data, blocks } = tapToTzx(source, pauseMs)
  writeFileSync(outputPath, data)
  console.log(`Converted ${blocks} TAP block${blocks === 1 ? '' : 's'} to ${outputPath} (${data.length} bytes, pause ${pauseMs} ms)`)
} catch (error) {
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
