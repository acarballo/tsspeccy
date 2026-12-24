# tsspeccy 🎮

ZX Spectrum 48K/128K emulator in TypeScript, runs in the browser.

## Quick start

Requires Node.js 24 or newer.

```bash
npm install
npm run dev       # dev server at http://localhost:5173
npm test          # run all tests (34 files / 327 tests)
npm run build     # production build
```

## How to use

### 1. Load ROM
Click **📂 Load ROM** and select a Spectrum ROM file:

- `48.rom` (16 KB) for a 48K Spectrum.
- `128-es.rom` (32 KB = two 16 KB ROM pages) for a 128K Spectrum (including Spanish 128 ROM).

The machine model is detected automatically from the ROM size. The 48K ROM fast-boots past the RAM test into BASIC; 128K loads its banked memory, paging port `0x7FFD`, shadow screen and AY-3-8912 registers/sound. When a 128K room auto-loads a tape, it boots the 48 BASIC ROM page (ROM1) so 48K loaders such as La Abadía del Crimen can be typed via `LOAD ""`.

### 2. Load a game

**Snapshot (instant load):**
1. Click **🎮 Load Snapshot** and select a `.z80` or `.sna` file
2. The game starts immediately

**Tape (classic loading experience):**
1. Click **Start** to boot into BASIC
2. Click the screen to focus it, then type:
   - `J` → `LOAD`
   - `Alt+P` → opens `"`
   - `Alt+P` → closes `""`
   - `Enter` → screen goes black, cursor `L` flashing = waiting for tape
3. Click **📼 Load Tape** and select a `.tap`, `.tzx` or `.blk` file
4. Click **▶ Play** in the tape panel — loading bars appear

### 3. Controls

| Button | Action |
|---|---|
| ▶ Start | Begin emulation |
| ⏹ Stop | Pause emulation |
| ↺ Reset | Restart from ROM entry point |
| ⏱ Speed | `×0.5` slow · `×1.0` real speed · `×2–8` turbo |
| 🖥 Scale | ×1 (320×240) · ×2 (640×480) · ×3 · ×4 |
| ⛶ Full | Fullscreen mode |
| 🔬 Debug | Toggle debugger panel |

---

## ZX Spectrum 48K keyboard guide

### Key mapping (PC → Spectrum)

| PC key | Spectrum key |
|---|---|
| `A` – `Z` | Letter keys |
| `0` – `9` | Number keys |
| `Shift` (left or right) | **Caps Shift** |
| `Alt` (left or right) | **Symbol Shift** |
| `Enter` | **Enter** |
| `Space` | **Space** |
| `Backspace` / `Delete` | **DELETE** (Caps + 0) |

### Cursor and editing

| PC key | Spectrum | Function |
|---|---|---|
| `Shift + 5` | Caps + 5 | ← cursor left |
| `Shift + 6` | Caps + 6 | ↓ cursor down |
| `Shift + 7` | Caps + 7 | ↑ cursor up |
| `Shift + 8` | Caps + 8 | → cursor right |
| `Shift + 0` | Caps + 0 | **DELETE** (backspace) |
| `Backspace` / `Delete` | Caps + 0 | **DELETE** (alias) |
| `Shift + 1` | Caps + 1 | **EDIT** (recall last line) |
| `Shift + 9` | Caps + 9 | **GRAPHICS** mode |
| `Shift + 2` | Caps + 2 | **CAPS LOCK** toggle |

### Symbols via Symbol Shift (Alt)

| PC key | Result | PC key | Result |
|---|---|---|---|
| `Alt + Q` | `@` | `Alt + W` | `£` |
| `Alt + E` | | `Alt + R` | `<` |
| `Alt + T` | `>` | `Alt + Y` | `[` |
| `Alt + U` | `]` | `Alt + I` | `IN` |
| `Alt + O` | `;` | `Alt + P` | `"` |
| `Alt + A` | `~` | `Alt + S` | `\|` |
| `Alt + D` | `\` | `Alt + F` | `{` |
| `Alt + G` | `}` | `Alt + H` | `^` |
| `Alt + J` | `-` | `Alt + K` | `+` |
| `Alt + L` | `=` | `Alt + Z` | `:` |
| `Alt + X` | `£` | `Alt + C` | `?` |
| `Alt + V` | `/` | `Alt + B` | `*` |
| `Alt + N` | `,` | `Alt + M` | `.` |
| `Alt + 1` | `!` | `Alt + 2` | `@` |
| `Alt + 3` | `#` | `Alt + 4` | `$` |
| `Alt + 5` | `%` | `Alt + 6` | `&` |
| `Alt + 7` | `'` | `Alt + 8` | `(` |
| `Alt + 9` | `)` | `Alt + 0` | `_` |

### BASIC keyword mode (cursor `K`)

When the cursor shows `K`, each letter key types a complete BASIC keyword:

| Key | Keyword | Key | Keyword |
|---|---|---|---|
| `A` | `NEW` | `B` | `BORDER` |
| `C` | `CONTINUE` | `D` | `DIM` |
| `E` | `REM` | `F` | `FOR` |
| `G` | `GO TO` | `H` | `GO SUB` |
| `I` | `INPUT` | `J` | `LOAD` |
| `K` | `LIST` | `L` | `LET` |
| `M` | `MERGE` | `N` | `NEXT` |
| `O` | `OPEN #` | `P` | `PRINT` |
| `Q` | `PLOT` | `R` | `RUN` |
| `S` | `SAVE` | `T` | `RANDOMIZE` |
| `U` | `IF` | `V` | `VERIFY` |
| `W` | `CLS` | `X` | `COPY` |
| `Y` | `ERASE` | `Z` | `STOP` |

### Common BASIC commands

```
LOAD ""        → wait for tape (J, Alt+P, Alt+P, Enter)
RUN            → run program in memory
LIST           → list BASIC program
NEW            → clear program memory
BORDER 2       → change border colour (0=black … 7=white)
PAPER 0: INK 7 → black background, white text
CLEAR 32767    → clear memory above address
```

### Clearing the input line

- **`Shift + 0`** repeatedly — deletes characters one by one
- Press **`Enter`** to accept the (wrong) line, let it error, then retype
- **`Shift + 1`** — EDIT recalls the last entered line for correction

---

## Project structure

```
src/
  cpu/          ← Z80 CPU (all opcodes + CB/ED/DD/FD prefixes)
  memory/       ← 48K/128K banked RAM, 1/2 ROM pages, 0x7FFD paging
  ula/          ← Video (ULA), frame loop, renderer
  io/           ← I/O bus, keyboard matrix
  audio/        ← Beeper + AY-3-8912 (Web Audio API)
  tape/         ← TAP/TZX parser and player
  snapshot/     ← Z80 (v1/v2/v3) and SNA snapshot loader
  debugger/     ← Disassembler and debug panel
deploy/         ← Docker and Proxmox/LXC deployment
tests/
  cpu/          ← CPU instruction and diagnostic tests
  ula/          ← Video rendering tests
  io/           ← Keyboard, Kempston and I/O bus tests
  tape/         ← TAP/TZX parser, player and turbo-load tests
  snapshot/     ← Snapshot format, save and history tests
  debugger/     ← Disassembler tests
```

## Implemented features

- [x] Z80 CPU — all opcodes, CB/ED/DD/FD/DDCB/FDCB prefixes
- [x] R register auto-increment, EI one-instruction delay
- [x] 48K and 128K models — banked RAM, dual ROM, 0x7FFD paging, shadow screen
- [x] ULA — 256×192 bitmap, 16 colours, flash, border; per-scanline border capture
- [x] Keyboard — full 5×8 matrix; Kempston joystick (arrows + Alt fire)
- [x] Audio — beeper + AY-3-8912 (128K) with Web Audio API, presets and volume control
- [x] Snapshots — `.z80` v1/v2/v3 and `.sna` (48K and 128K), plus `.z80` save (v1 48K / v3 128K) and browser history
- [x] Tape — `.tap`, `.tzx` and `.blk` (TAP alias); TZX blocks 0x10/0x11/0x12/0x13/0x14/0x20, turbo load
- [x] Debugger — registers, disassembler, breakpoints, step/run
- [x] CRT filters — scanlines, full CRT effect
- [x] Speed control — ×0.5 to ×8 (~50.08 Hz PAL at ×1; high speeds depend on display/CPU; audio muted outside ×1); real FPS counter
- [x] Scale control — ×1 to ×4 + fullscreen

> Current accuracy limits: paging, shadow screen, AY registers/basic synthesis and scanline border capture are modeled, but memory contention, floating bus and precise `/INT` timing are not cycle-exact yet.

## ROMs

The main screen lists games/ROMs discovered from a server-side folder. Click an
entry to load its shared system ROM and its snapshot/tape into the laboratory
screen (use **← ROMs** to return and **🔬 Lab** to open the manual emulator).

Expected folder layout, served at `/roms/`:

```text
roms/
  system/
    48.rom                  # shared 48K ROM (16 KB)
    128-es.rom              # optional shared 128K ROM (32 KB)
  games/
    arkanoid/
      game.json             # optional metadata
      arkanoid.z80          # snapshot (.z80/.sna) and/or tape (.tap/.tzx/.blk)
      tune.tzx
      cover.png             # optional card image
```

`game.json` is optional; if fields are omitted, the first matching snapshot,
tape and cover in the folder are used, and the folder name becomes the title:

```json
{
  "name": "Arkanoid",
  "description": "Saved game",
  "rom": "48.rom",
  "snapshot": "arkanoid.z80",
  "tape": "tune.tzx",
  "cover": "cover.png",
  "autostart": true,
  "autoplay": true
}
```

- `model` can be `"48"` or `"128"`; for a 128K entry set `"model": "128"` (picks the shared `128*.rom`/`.bin`, e.g. `128-es.rom`) or set `"rom": "128-es.rom"` explicitly. The machine itself is inferred from the ROM size (16 KB = 48K, 32 KB = 128K).
- `autostart: false` loads the entry without starting the emulator.
- `autoplay: false` loads a tape without pressing play automatically.
- Tape-only entries automatically type `LOAD ""` in BASIC and start the tape;
  entries that also provide a snapshot load the snapshot and start the tape
  directly. If a BASIC loader asks for keyboard input while the tape is playing
  (for example a POKE menu), the tape pauses automatically and resumes when the
  ROM tape loader waits for data again. Multi-load games returning to a ROM
  wait/title routine also pause the tape until the next load; do not use a
  `.inicio.z80` snapshot for a multi-load title screen because `.z80` does not
  store the tape position.
- A file ending in `.inicio.z80` (for example `Manic Miner.inicio.z80`) is a
  **quick-start snapshot**: it is preferred over normal snapshots and the tape,
  and tape autoplay is disabled for quick-start snapshots. Generate it manually
  after loading a tape game with **💾 Save Snapshot**, rename the downloaded
  `.z80`, and copy it into the game folder. An explicit `snapshot` in `game.json`
  still takes precedence.
- Unsupported or missing files produce a visible error in the laboratory status bar.

For local development, run `npm run dev` with a `roms/` folder at the project
root: the Vite dev server emulates the Nginx JSON autoindex. In production,
Nginx serves `/roms/` using `autoindex_format json` and a read-only bind mount
(see **Deployment**).

### Converting TAP/BLK to TZX

`.blk` files are standard TAP files with a different extension and are supported
directly. To convert a TAP or BLK file to standard-speed TZX:

```bash
npm run tape:to-tzx -- roms/games/Barbaria/Barbarian.blk
# or specify the output path and/or pause in ms:
npm run tape:to-tzx -- input.blk output.tzx --pause=1000
```

The converter validates TAP blocks and emits TZX `0x10` (standard speed data)
blocks.

## Deployment

tsspeccy is a static single-page app: ROMs, tapes and snapshots are handled
entirely in the browser, so there is no backend, database or server-side
storage. The build output (`dist/`) is served by Nginx. The Vite `base` is `/`,
so deploy it at a domain/subdomain root (or set `base` in `vite.config.ts` to
serve under a subpath).

### Docker

```bash
cp docker.env.example docker.env
# edit WEB_PORT if 8080 is already in use and ROMS_DIR if needed
bash deploy/docker/update.sh       # or: docker compose --env-file docker.env up -d --build
```

The app is available at `http://<host-ip>:8080/`. `ROMS_DIR` (default `./roms`)
is mounted read-only at `/roms` in the Nginx container; create
`roms/system/` and `roms/games/` there. Update with
`bash deploy/docker/update.sh` (or `TSSPECCY_VERSION=v0.1.0 bash deploy/docker/update.sh`).
The version defaults to `main`; `latest` resolves the newest `vX.Y.Z` tag if
one exists. Stop with `docker compose --env-file docker.env down`.

### Proxmox LXC

On the Proxmox VE host, as root:

```bash
TSSPECCY_REPO_URL="https://github.com/acarballo/tsspeccy.git" \
  bash -c "$(curl -fsSL https://raw.githubusercontent.com/acarballo/tsspeccy/main/deploy/proxmox/tsspeccy.sh)"
```

This creates an unprivileged Debian 13 LXC, builds the app and publishes it
with Nginx. Optional variables: `CTID`, `CT_HOSTNAME` (`tsspeccy`),
`CT_CORES` (2), `CT_RAM` (1024 MB), `CT_DISK` (4 GB), `CT_STORAGE`
(`local-lvm`), `CT_BRIDGE` (`vmbr0`), `DEBIAN_MAJOR` (13),
`TSSPECCY_VERSION` (`main`) and `TSSPECCY_MODE` (`interactive`,
`default`, `advanced`, `noninteractive`).

Manual installation inside a Debian 13/12 or Ubuntu 24.04 LXC:

```bash
apt-get update && apt-get install -y git
git clone https://github.com/acarballo/tsspeccy.git /srv/tsspeccy/app
sudo bash /srv/tsspeccy/app/deploy/install.sh
```

Update from inside the LXC:

```bash
sudo update                               # main by default
sudo env TSSPECCY_VERSION=v0.1.0 update    # fixed tag (when releases exist)
sudo env TSSPECCY_VERSION=latest update    # newest vX.Y.Z tag, or main if none
```

The update script rebuilds into a staging directory and atomically swaps the
published files, keeping the previous version if the build fails. Files live
in `/srv/tsspeccy/app` (checkout), `/var/www/tsspeccy` (published site) and
`/srv/tsspeccy/roms` (ROMs: `system/` and `games/`, mount or copy your folder
there; Nginx serves it with JSON autoindex).

## Where to find games

- [World of Spectrum](https://worldofspectrum.org) — `.tap`, `.tzx`, `.z80`, `.sna`
- [Speccy.pl](https://speccy.pl) — large archive of snapshots
- [Archive.org ZX Spectrum collection](https://archive.org/details/softwarelibrary_zx_spectrum)
