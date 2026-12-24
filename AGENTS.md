# AGENTS.md

ZX Spectrum 48K/128K emulator in TypeScript (browser, Vite). All emulation logic lives in `src/`; `index.html` + `src/main.ts` are the browser UI.

## Commands

- `npm test` — run all Vitest tests (`vitest run`; config is inside `vite.config.ts`, include `tests/**/*.test.ts`).
- `npx vitest run tests/cpu/cpu-alu.test.ts` — single test file; add `-t "name"` to filter a test.
- `npm run typecheck` — `tsc --noEmit`. `npm run build` = `tsc && vite build`.
- `npm run dev` — Vite dev server at http://localhost:5173.
- No lint script exists.
- `npm run tape:to-tzx -- <input.blk|tap> [output.tzx]` converts TAP/BLK to TZX standard-speed blocks (`scripts/tape-to-tzx.mjs`).

## Conventions & gotchas

- Requires Node.js 24+ (`engines.node` >=24; Vite 8 / Vitest 5).
- Imports inside `src/` and `tests/` must use `.js` extensions for `.ts` files (e.g. `import { CPU } from '../cpu/CPU.js'`). Keep this even in tests.
- `tsconfig.json` only includes `src/**/*`; strict flags include `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`. `!` non-null assertions are used throughout `src/` for indexed access.
- Vitest runs in Node (no jsdom/DOM/rAF/canvas/localStorage). Stub browser globals per test with `vi.stubGlobal` or mock objects; don't expect a DOM environment.
- Commit messages follow Spanish conventional commits (e.g. `feat: mejora carga rom`, `fix turboload`).
- `README.md` is largely the user-facing manual; keep its test count and deployment notes in sync with the code.

## Architecture

- `src/Spectrum.ts` wires `Memory`, `CPU`, `ULA`, `Renderer`, `FrameLoop`, `Keyboard`, `Kempston`, `IOBus`, `Beeper`, `TapePlayer`. UI in `main.ts` talks only to `Spectrum`.
- `CPU` takes `Memory` plus an optional `IIOBus` (defaults to `NullIOBus` returning `0xFF`), so unit tests can construct `new CPU(mem)` standalone. `step()` returns T-states consumed.
- Audio (`Beeper` + AY on 128K) is muted outside ×1 speed to avoid out-of-sync synthesis; speed changes reset the audio/emulation timing debt.
- Timing is per-model (`TIMING_48K`: 312×224 T / ~50.08 Hz; `TIMING_128K`: 311×228 T / ~50.02 Hz; constant exports remain 48K values). `FrameLoop` drives emulation at the active model rate: asserts the maskable interrupt, runs CPU until `TSTATES_PER_FRAME`, renders, then `requestAnimationFrame`. `speedFactor` resets frame debt on change; catch-up is capped (4 frames per tick, 8 above ×4). `turboLoad` runs tape loading without rendering/audio. It also handles automatic `LOAD ""` key macros, pauses tape in ROM keyboard-wait/PAUSE (title) loops, and resumes only when the ROM `LD-BYTES` loader is waiting for the next tape block (covers POKE menus and multi-load games such as Outrun).
- `Memory` is banked for both models: 1×16K ROM + fixed banks 5/2/0 for 48K; 2×16K ROM pages + 8×16K RAM banks, `0x7FFD` paging (bits 0-2 bank, bit3 screen 5/7, bit4 ROM, bit5 lock) and `readScreen()`. Model is inferred from ROM size (16K=48K, 32K=128K). `write()` silently drops ROM writes while `poke()`/`load()` bypass protection for snapshots/tests.
- Tape and snapshots require a ROM to be loaded in the UI (`loadROM` fast-boots past RAM test). Snapshot formats: `.z80` v1/v2/v3 and `.sna` (48K and 128K; v2/v3 hardware IDs; 128K pages 3-10 map to banks 0-7); saving writes v1 for 48K and v3 for 128K. Tape: `.tap`, `.tzx` and `.blk` (TAP alias). See `src/tape/TapeLoader.ts` and `src/snapshot/SnapshotLoader.ts` for dispatch/format detection.
- ULA palette/attribute decoding lives in `src/ula/palette.ts`; `Renderer` draws the 320×240 (border + 256×192) canvas. Internal resolution stays fixed; UI scaling is CSS only. `ULA` captures border colour per scanline and reads screen memory via `Memory.readScreen()` (bank 5/7 in 128K).
- 128K `IOBus` decodes `0x7FFD` and AY ports (`0xFFFD` select / `0xBFFD` data); `AY38912` handles registers and basic tone/noise/envelope synthesis mixed into `Beeper` on 128K. Known limits: no cycle-exact memory contention, floating bus or precise /INT timing.
- Snapshot history and ROM persistence use `localStorage` (`tsspeccy_rom_*` keys in `main.ts`; history module is `src/snapshot/SnapshotHistory.ts`).
- UI has two hash-routed views: `#/` lists ROMs/games and `#/lab` (or `#/lab/<gameId>`) opens the manual emulator/lab. Discovery lives in `src/roms/RomScanner.ts` + `src/roms/RomService.ts`, consuming Nginx `autoindex_format json` from `/roms/games/` and shared ROMs from `/roms/system/`. Local `npm run dev` emulates that autoindex via the Vite plugin in `vite.config.ts`.
- Game loading resets memory/CPU/ULA/keyboard/Kempston/tape/AY before loading (`Spectrum.loadGame`); `game.json` is optional metadata (`name`, `description`, `model`, `rom`, `snapshot`, `tape`, `cover`, `autostart`, `autoplay`). Use `"rom": "128-es.rom"` to select the 128K model; model follows ROM size. Tape-only 128K rooms boot ROM page 1 (48 BASIC) before typing `LOAD ""` so 48K BASIC loaders work. Files ending in `.inicio.z80` are quick-start snapshots (preferred over normal snapshots/tape, tape autoplay forced off). Do not commit `roms/` content (ROMs/games); it is ignored and bind-mounted at deploy.

## Deploy

tsspeccy is a static SPA: build with `npm run build` and serve `dist/` with Nginx. There is no backend, database, env loading or persistent server storage; ROM/tape/snapshot data stays in the browser (`localStorage` is per browser). Vite `base` is `/`, so deploy at a domain root or configure `base` in `vite.config.ts` for subpaths.

- Docker: `Dockerfile` (Node 24 build -> `nginx:1.27-alpine`), `docker-compose.yml` (single `web` service, port `${WEB_PORT:-8080}:80`, `${ROMS_DIR:-./roms}:/roms:ro`), `deploy/docker/nginx.conf`, `docker.env.example`.
  - Start/update: `cp docker.env.example docker.env` then `bash deploy/docker/update.sh` (or `docker compose --env-file docker.env up -d --build`).
- Proxmox/LXC: `deploy/proxmox/tsspeccy.sh` creates an unprivileged Debian 13 LXC and runs `deploy/install.sh`; `deploy/nginx/tsspeccy.conf` serves `/var/www/tsspeccy` and `/srv/tsspeccy/roms/` (JSON autoindex); `deploy/tsspeccy-update.sh` is installed as `/usr/local/bin/tsspeccy-update` with an `update` symlink. Checkout lives in `/srv/tsspeccy/app`.
  - `sudo update` updates inside the LXC; override with `sudo env TSSPECCY_VERSION=vX.Y.Z update`.
- Version resolution in both update scripts (`TSSPECCY_VERSION`): defaults to `main`; `edge` is an alias; `latest` resolves the newest `vX.Y.Z` tag and falls back to `main` when no tags exist; `vX.Y.Z` checks out that tag. Scripts refuse to update with uncommitted local changes and write the chosen version to `docker.env` / `/srv/tsspeccy/app/.env`.
- LXC updates build in the checkout, copy `dist/` to a staging directory and atomically swap `/var/www/tsspeccy`, restoring the previous version if Nginx validation or the health check fails. Docker updates rebuild the `web` image.
- Do not commit `dist/`, `docker.env` or `.env`; `.dockerignore` excludes them plus `node_modules`/`tests`. There is no CI/GitHub Actions workflow in this repo; deploy scripts clone from GitHub by branch/tag.
- User-facing deploy docs are in `README.md` under **Deployment**.
