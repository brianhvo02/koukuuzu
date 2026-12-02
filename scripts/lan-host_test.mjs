import {test, before, after} from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHost} from './lan-host.mjs'

let dist, upstream, host, hostPort
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)))
const get = (p) =>
  new Promise((resolve, reject) => {
    http.get({host: '127.0.0.1', port: hostPort, path: p, agent: false}, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolve({status: res.statusCode, body: Buffer.concat(chunks)}))
    }).on('error', reject)
  })

before(async () => {
  dist = fs.mkdtempSync(path.join(os.tmpdir(), 'lan-dist-'))
  fs.writeFileSync(path.join(dist, 'index.html'), '<h1>app</h1>')
  fs.writeFileSync(path.join(dist, 'a.js'), 'console.log(1)')
  upstream = http.createServer((req, res) => {
    res.writeHead(200, {'content-type': 'text/plain'})
    res.end(`pong ${req.url}`)
  })
  // Fake X-Plane WebSocket: answer the upgrade, then echo bytes back uppercased.
  upstream.on('upgrade', (req, socket) => {
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')
    socket.on('data', (d) => socket.write(d.toString().toUpperCase()))
  })
  const upPort = await listen(upstream)
  host = createHost({distDir: dist, upstreamHost: '127.0.0.1', upstreamPort: upPort})
  hostPort = await listen(host)
})

after(() => {
  host.closeAllConnections()
  upstream.closeAllConnections()
  host.close()
  upstream.close()
  fs.rmSync(dist, {recursive: true, force: true})
})

test('serves static files and SPA fallback', async () => {
  const js = await get('/a.js')
  assert.equal(js.status, 200)
  assert.equal(js.body.toString(), 'console.log(1)')
  const spa = await get('/some/route')
  assert.equal(spa.status, 200)
  assert.equal(spa.body.toString(), '<h1>app</h1>')
  assert.equal((await get('/missing.js')).status, 404)
})

test('forwards /api/* to the upstream', async () => {
  const r = await get('/api/ping')
  assert.equal(r.status, 200)
  assert.equal(r.body.toString(), 'pong /api/ping')
})

test('pipes a WebSocket upgrade both ways', async () => {
  const sock = net.connect(hostPort, '127.0.0.1')
  let buf = ''
  sock.on('data', (d) => (buf += d.toString()))
  sock.write('GET /api/v2 HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: abc\r\n\r\n')
  await waitFor(() => buf.includes('101 Switching Protocols'))
  sock.write('hello')
  await waitFor(() => buf.includes('HELLO'))
  sock.destroy()
})

test('traversal is rejected with 403', async () => {
  assert.equal((await get('/..%2fpackage.json')).status, 403)
  // URL parsing collapses %2e%2e dot segments inside the root, so this can only ever serve the app shell
  assert.equal((await get('/%2e%2e/%2e%2e/etc/passwd')).body.toString(), '<h1>app</h1>')
})

test('upstream down gives 502 and the host stays up', async () => {
  const tmp = net.createServer()
  await listen(tmp)
  const deadPort = tmp.address().port
  await new Promise((r) => tmp.close(r))
  const h = createHost({distDir: dist, upstreamHost: '127.0.0.1', upstreamPort: deadPort})
  const port = await listen(h)
  const fetchPath = (p) => new Promise((resolve, reject) => http.get({host: '127.0.0.1', port, path: p, agent: false}, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)) }).on('error', reject))
  assert.equal(await fetchPath('/api/ping'), 502)
  assert.equal(await fetchPath('/a.js'), 200)
  h.close()
})

test('close() tears down an open upgraded tunnel without hanging', async () => {
  const ups = new Set()
  const fake = http.createServer()
  fake.on('upgrade', (req, socket) => {
    ups.add(socket)
    socket.resume() // consume so the peer's close is observed
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')
  })
  const fakePort = await listen(fake)
  const h = createHost({distDir: dist, upstreamHost: '127.0.0.1', upstreamPort: fakePort})
  const port = await listen(h)
  const sock = net.connect(port, '127.0.0.1')
  let buf = ''
  sock.on('data', (d) => (buf += d.toString()))
  sock.write('GET /api/v2 HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')
  await waitFor(() => buf.includes('101'))
  const clientClosed = new Promise((r) => sock.on('close', r))
  await new Promise((r) => h.close(r)) // must resolve although the tunnel was open
  await clientClosed
  await waitFor(() => ups.size === 1 && [...ups].every((s) => s.destroyed || s.readableEnded))
  ups.forEach((s) => s.destroy())
  fake.close()
})

async function waitFor(fn) {
  const end = Date.now() + 3000
  while (!fn()) {
    if (Date.now() > end) assert.fail('timed out')
    await new Promise((r) => setTimeout(r, 10))
  }
}
