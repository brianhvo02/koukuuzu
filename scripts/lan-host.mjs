// Dev-only LAN host: serves the built app (dist/), reverse-proxies /api/* (REST + WebSocket upgrade)
// to X-Plane's web API, which binds to 127.0.0.1 only, and relays airport weather (/wx). Stdlib only.
// Usage: npm run build && npm run lan   (PORT / --port, XPLANE_HOST, XPLANE_PORT override defaults)
import http from 'node:http'
import net from 'node:net'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {relayWx, WX_PATH} from 'kyouyuu/wx/upstream'

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.wasm': 'application/wasm', '.woff': 'font/woff',
  '.woff2': 'font/woff2', '.map': 'application/json', '.webmanifest': 'application/manifest+json',
}

const isApi = (url) => url === '/api' || url.startsWith('/api/') || url.startsWith('/api?')

export function createHost({distDir, upstreamHost = '127.0.0.1', upstreamPort = 8086, wxFetch = fetch}) {
  const root = path.resolve(distDir)

  function serveStatic(req, res) {
    let pathname
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    } catch {
      res.writeHead(400).end('Bad request')
      return
    }
    let file = path.join(root, pathname)
    if (file !== root && !file.startsWith(root + path.sep)) {
      res.writeHead(403).end('Forbidden')
      return
    }
    let stat = fs.existsSync(file) ? fs.statSync(file) : null
    if (stat?.isDirectory()) {
      file = path.join(file, 'index.html')
      stat = fs.existsSync(file) ? fs.statSync(file) : null
    }
    if (!stat?.isFile()) {
      // SPA fallback for extension-less paths; a missing asset is a real 404.
      if (path.extname(pathname)) {
        res.writeHead(404).end('Not found')
        return
      }
      file = path.join(root, 'index.html')
      if (!fs.existsSync(file)) {
        res.writeHead(404).end('Not found')
        return
      }
    }
    res.writeHead(200, {'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream'})
    if (req.method === 'HEAD') res.end()
    else fs.createReadStream(file).on('error', () => res.destroy()).pipe(res)
  }

  const server = http.createServer((req, res) => {
    // The airport-weather relay, as the deployed site's Pages Function serves it.
    const url = new URL(req.url ?? '', 'http://x')
    if (url.pathname === WX_PATH && req.method === 'GET') {
      void relayWx(url.search, wxFetch).then(({status, body}) => {
        res.writeHead(status, {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store'})
        res.end(body)
      })
      return
    }
    if (!isApi(req.url)) return serveStatic(req, res)
    const up = http.request(
      {host: upstreamHost, port: upstreamPort, method: req.method, path: req.url, headers: {...req.headers, host: `${upstreamHost}:${upstreamPort}`}},
      (ur) => {
        res.writeHead(ur.statusCode ?? 502, ur.headers)
        ur.pipe(res)
      },
    )
    up.on('error', () => {
      if (!res.headersSent) res.writeHead(502, {'content-type': 'text/plain'})
      res.end('X-Plane is not reachable')
    })
    req.pipe(up)
  })

  // Upgraded sockets are detached from the http server's bookkeeping, so track them and destroy
  // them explicitly on close (net.Server 'close' would wait for them forever).
  const tunnels = new Set()
  const close = server.close.bind(server)
  server.close = (cb) => {
    tunnels.forEach((s) => s.destroy())
    tunnels.clear()
    server.closeAllConnections()
    return close(cb)
  }

  // WebSocket: open a raw TCP socket to X-Plane, replay the upgrade request, then pipe both ways.
  server.on('upgrade', (req, socket, head) => {
    if (!isApi(req.url)) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
      return
    }
    const up = net.connect(upstreamPort, upstreamHost)
    tunnels.add(socket).add(up)
    const drop = () => {
      socket.destroy()
      up.destroy()
    }
    up.on('error', drop)
    socket.on('error', drop)
    up.on('connect', () => {
      let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const name = req.rawHeaders[i]
        const value = name.toLowerCase() === 'host' ? `${upstreamHost}:${upstreamPort}` : req.rawHeaders[i + 1]
        raw += `${name}: ${value}\r\n`
      }
      up.write(raw + '\r\n')
      if (head?.length) up.write(head)
      up.pipe(socket)
      socket.pipe(up)
    })
    up.on('close', () => {
      tunnels.delete(up)
      socket.destroy()
    })
    socket.on('close', () => {
      tunnels.delete(socket)
      up.destroy()
    })
  })

  return server
}

export function lanUrls(port) {
  const urls = []
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) urls.push(`http://${a.address}:${port}`)
  }
  return urls
}

function main() {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const distDir = path.resolve(here, '..', 'dist')
  const argi = process.argv.indexOf('--port')
  const rawPort = argi >= 0 ? process.argv[argi + 1] : (process.env.PORT ?? '8080')
  const port = /^\d+$/.test(rawPort ?? '') ? Number(rawPort) : NaN
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`Invalid port "${rawPort ?? ''}": use an integer from 1 to 65535 (PORT env or --port).`)
    process.exit(1)
  }
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    console.error(`No built app found at ${distDir}.\nRun "npm run build" first, then "npm run lan".`)
    process.exit(1)
  }
  const upstreamHost = process.env.XPLANE_HOST ?? '127.0.0.1'
  const upstreamPort = Number(process.env.XPLANE_PORT ?? 8086)
  const server = createHost({distDir, upstreamHost, upstreamPort})
  server.on('error', (e) => {
    console.error(`Cannot listen on port ${port}: ${e.message}`)
    process.exit(1)
  })
  server.listen(port, '0.0.0.0', () => {
    console.log(`Kokuzu LAN host: bridging /api to X-Plane at ${upstreamHost}:${upstreamPort}`)
    console.log('Open on any device on this network:')
    const urls = lanUrls(port)
    for (const u of urls) console.log(`  ${u}`)
    console.log(`  http://localhost:${port}  (this machine)`)
  })
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
