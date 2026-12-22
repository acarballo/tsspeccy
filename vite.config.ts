import { defineConfig, type Plugin } from 'vite'
import { promises as fs } from 'node:fs'
import path from 'node:path'

const MIME_TYPES: Record<string, string> = {
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
}

function romsAutoIndex(): Plugin {
  return {
    name: 'tsspeccy-roms-autoindex',
    configureServer(server) {
      const romsRoot = path.resolve(server.config.root, 'roms')

      server.middlewares.use((req, res, next) => {
        const requestUrl = req.url?.split('?')[0] ?? ''
        if (requestUrl !== '/roms' && !requestUrl.startsWith('/roms/')) return next()
        if (req.method !== 'GET' && req.method !== 'HEAD') return next()

        if (requestUrl === '/roms') {
          res.statusCode = 302
          res.setHeader('Location', '/roms/')
          res.end()
          return
        }

        let relative: string
        try {
          relative = decodeURIComponent(requestUrl.slice('/roms/'.length))
        } catch {
          res.statusCode = 400
          res.end('Bad request')
          return
        }

        const target = path.resolve(romsRoot, relative)
        if (target !== romsRoot && !target.startsWith(`${romsRoot}${path.sep}`)) {
          res.statusCode = 403
          res.end('Forbidden')
          return
        }

        void fs.stat(target).then(async stats => {
          if (stats.isDirectory()) {
            const entries = await fs.readdir(target, { withFileTypes: true })
            const listing = await Promise.all(
              entries
                .filter(entry => !entry.name.startsWith('.'))
                .map(async entry => {
                  const entryStat = await fs.stat(path.join(target, entry.name))
                  return {
                    name: entry.name,
                    type: entry.isDirectory() ? 'directory' : 'file',
                    mtime: entryStat.mtime.toISOString(),
                    size: entryStat.size,
                  }
                }),
            )
            res.statusCode = 200
            res.setHeader('Content-Type', 'application/json; charset=utf-8')
            res.setHeader('Cache-Control', 'no-store')
            res.end(JSON.stringify(listing))
            return
          }

          if (!stats.isFile()) {
            res.statusCode = 404
            res.end('Not found')
            return
          }

          const data = await fs.readFile(target)
          res.statusCode = 200
          res.setHeader('Content-Type', MIME_TYPES[path.extname(target).toLowerCase()] ?? 'application/octet-stream')
          res.setHeader('Content-Length', String(data.length))
          res.setHeader('Cache-Control', 'no-store')
          res.end(req.method === 'HEAD' ? undefined : data)
        }).catch((error: unknown) => {
          if ((error as { code?: string }).code === 'ENOENT') {
            res.statusCode = 404
            res.end('Not found')
          } else {
            next(error)
          }
        })
      })
    },
  }
}

export default defineConfig({
  plugins: [romsAutoIndex()],
  test: {
    include: ['tests/**/*.test.ts'],
  },
})
