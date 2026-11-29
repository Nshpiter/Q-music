const assert = require('node:assert/strict')
const { createHash, createHmac, pbkdf2Sync, createCipheriv, createDecipheriv, randomBytes } = require('node:crypto')
const http = require('node:http')
const fs = require('node:fs/promises')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { once } = require('node:events')

const header = Buffer.from([81, 77, 67, 69, 1])
const password = 'test-互通-12345'
const expected = Buffer.from('Q-music 云端备份')
const secret = 'local-fixture'
const folder = 'my/qmusic-cloud/config/v1/'
const file = folder + '1234567890123-abcdabcdabcdabcd.qmc'
const sha256 = data => createHash('sha256').update(data).digest('hex')
const aesKey = salt => pbkdf2Sync(password, salt, 250000, 32, 'sha256')

function encrypt() {
  const salt = randomBytes(16), iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', aesKey(salt), iv)
  return Buffer.concat([header, salt, iv, cipher.update(expected), cipher.final(), cipher.getAuthTag()])
}

function decodeIOS(data) {
  assert.deepEqual(data.subarray(0, 5), header)
  const decipher = createDecipheriv('aes-256-gcm', aesKey(data.subarray(5, 21)), data.subarray(21, 33))
  decipher.setAuthTag(data.subarray(-16))
  assert.deepEqual(Buffer.concat([decipher.update(data.subarray(33, -16)), decipher.final()]), expected)
}

function checkS3(req, url, body) {
  const time = req.headers['x-amz-date']
  assert.match(time, /^\d{8}T\d{6}Z$/)
  const date = time.slice(0, 8)
  const signingHeaders = ['host', 'x-amz-content-sha256', 'x-amz-date']
  const hash = sha256(body)
  assert.equal(req.headers['x-amz-content-sha256'], hash)
  const signingScope = date + '/us-east-1/s3/aws4_request'
  const headerLines = signingHeaders.map(key => key + ':' + req.headers[key]).join('\n') + '\n'
  const pairs = [...url.searchParams].map(([key, value]) => [encodeURIComponent(key), encodeURIComponent(value)].join('=')).sort()
  const canonical = [req.method, url.pathname, pairs.join('&'), headerLines, signingHeaders.join(';'), hash].join('\n')
  let key = Buffer.from('AWS4' + secret)
  for (const value of [date, 'us-east-1', 's3', 'aws4_request']) key = createHmac('sha256', key).update(value).digest()
  const signature = createHmac('sha256', key).update(['AWS4-HMAC-SHA256', time, signingScope, sha256(canonical)].join('\n')).digest('hex')
  assert.equal(req.headers.authorization,
    'AWS4-HMAC-SHA256 Credential=test/' + signingScope + ', SignedHeaders=' + signingHeaders.join(';') + ', Signature=' + signature)
}

async function verify(directory, executable) {
  const encrypted = encrypt()
  await fs.writeFile(path.join(directory, 'node.qmc'), encrypted)
  const files = new Map(), collections = new Set(['/']), operations = new Set()
  const errors = []
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1')
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const body = Buffer.concat(chunks)
      const isS3 = /^\/qmusic-test(?:\/|$)/.test(url.pathname)
      if (isS3) checkS3(req, url, body)
      else assert.equal(req.headers.authorization, 'Basic ' + Buffer.from('test:' + secret).toString('base64'))
      const provider = isS3 ? 's3' : 'webdav'
      if (!isS3 && req.method === 'MKCOL') {
        const dir = url.pathname.replace(/\/?$/, '/')
        assert.ok(collections.has(dir.slice(0, dir.slice(0, -1).lastIndexOf('/') + 1)))
        const status = collections.has(dir) ? 405 : 201
        collections.add(dir)
        res.writeHead(status).end()
      } else if (req.method === 'PUT') {
        assert.equal(url.pathname, (isS3 ? '/qmusic-test/' : '/') + file)
        if (!isS3) assert.ok(collections.has('/' + folder))
        assert.deepEqual(body, encrypted)
        files.set(url.pathname, body)
        operations.add(provider + '/put')
        res.writeHead(201).end()
      } else if (isS3 && url.searchParams.has('list-type')) {
        assert.equal(req.method, 'GET')
        assert.equal(url.searchParams.get('list-type'), '2')
        assert.equal(url.searchParams.get('prefix'), folder)
        const keys = [...files.keys()].filter(key => key.startsWith('/qmusic-test/' + folder))
        const rows = keys.map(key => '<Contents><Key>' + key.slice('/qmusic-test/'.length) + '</Key></Contents>')
        operations.add(provider + '/list')
        res.writeHead(200, { 'Content-Type': 'application/xml' }).end('<ListBucketResult>' + rows.join('') + '</ListBucketResult>')
      } else if (!isS3 && req.method === 'PROPFIND') {
        assert.equal(req.headers.depth, '1')
        assert.equal(url.pathname.replace(/\/?$/, '/'), '/' + folder)
        const entries = ['/' + folder, ...[...files.keys()].filter(key => key.startsWith('/' + folder))]
        const rows = entries.map(key => '<D:response><D:href>' + key + '</D:href></D:response>')
        operations.add(provider + '/list')
        res.writeHead(207, { 'Content-Type': 'application/xml' }).end('<D:multistatus xmlns:D="DAV:">' + rows.join('') + '</D:multistatus>')
      } else if (req.method === 'GET' && files.has(url.pathname)) {
        operations.add(provider + '/get')
        res.writeHead(200).end(files.get(url.pathname))
      } else {
        throw new Error('Unexpected request ' + req.method + ' ' + url.pathname)
      }
    } catch (error) {
      errors.push(error)
      console.error(error.message)
      res.writeHead(400).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const child = spawn(executable, [directory, 'http://127.0.0.1:' + server.address().port], { stdio: 'inherit' })
    const [code, signal] = await once(child, 'exit')
    if (errors.length) throw errors[0]
    assert.equal(code, 0, 'Swift cloud test failed: ' + (signal || code))
    decodeIOS(await fs.readFile(path.join(directory, 'ios.qmc')))
    assert.deepEqual([...operations].sort(), ['s3/get', 's3/list', 's3/put', 'webdav/get', 'webdav/list', 'webdav/put'])
    console.log('Swift ↔ Node encrypted backups, authenticated WebDAV and S3 round trips passed')
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
}

if (require.main === module) verify(...process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1 })
