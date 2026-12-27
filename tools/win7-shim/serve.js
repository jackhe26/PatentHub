// Minimal static file server used to move build artefacts into the Win7 VM
// (guest reaches the host through VirtualBox NAT at 10.0.2.2).
// Usage: node tools/win7-shim/serve.js [rootDir] [port]
const http = require('http')
const fs = require('fs')
const path = require('path')

const root = path.resolve(process.argv[2] || '.')
const port = Number(process.argv[3] || 8899)

const types = {
  '.html': 'text/html; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.zip': 'application/zip',
  '.exe': 'application/octet-stream',
  '.dll': 'application/octet-stream',
  '.iso': 'application/octet-stream',
  '.msu': 'application/octet-stream',
}

http
  .createServer((req, res) => {
    // request log (helps diagnose guest connectivity without a GUI)
    try {
      fs.appendFileSync(path.join(root, 'requests.log'), new Date().toISOString() + ' ' + req.method + ' ' + req.url + '\n')
    } catch {
      /* ignore */
    }

    // --- upload channel: guest POSTs text, host stores it under <root>/upload ---
    if (req.method === 'POST' && req.url.startsWith('/upload')) {
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        try {
          const dir = path.join(root, 'upload')
          fs.mkdirSync(dir, { recursive: true })
          const name = new Date().toISOString().replace(/[:.]/g, '-') + '-' + Math.random().toString(36).slice(2, 6) + '.txt'
          fs.writeFileSync(path.join(dir, name), Buffer.concat(chunks))
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end('ok ' + name)
          console.log('uploaded -> ' + name)
        } catch (e) {
          res.writeHead(500)
          res.end('err ' + e.message)
        }
      })
      return
    }

    let rel = decodeURIComponent(req.url.split('?')[0])
    if (rel === '/') {
      const items = fs.readdirSync(root, { withFileTypes: true })
      const rows = items
        .map((d) => {
          const name = d.name
          const size = d.isFile() ? fs.statSync(path.join(root, name)).size : 0
          return `<li><a href="/${encodeURIComponent(name)}">${name}</a>${d.isFile() ? ' (' + (size / 1048576).toFixed(1) + ' MB)' : '/'}</li>`
        })
        .join('\n')
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(`<html><meta charset="utf-8"><body><h3>${root}</h3><ul>${rows}</ul></body></html>`)
      return
    }
    const file = path.join(root, rel)
    if (!file.startsWith(root)) {
      res.writeHead(403)
      return res.end('forbidden')
    }
    let st
    try {
      st = fs.statSync(file)
    } catch {
      res.writeHead(404)
      return res.end('not found')
    }
    const type = types[path.extname(file).toLowerCase()] || 'application/octet-stream'
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size })
    fs.createReadStream(file).pipe(res)
  })
  .listen(port, '0.0.0.0', () => {
    console.log(`serving ${root} on http://0.0.0.0:${port}/  (guest: http://10.0.2.2:${port}/)`)
  })
