const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { Readable } = require('node:stream')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')
const ts = require('typescript')

const source = fs.readFileSync(path.join(__dirname, '../src/common/utils/download/Downloader.ts'), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText
const flush = () => new Promise(resolve => setImmediate(resolve))
const error = code => Object.assign(new Error(code), { code })
const response = (statusCode, length, range, parts) => Object.assign(Readable.from(parts.map(p => Buffer.from(p))), {
  statusCode,
  headers: { 'content-length': String(length), 'content-range': range, 'accept-ranges': 'none' },
  complete: true,
})

// 只允许访问内存里的模拟文件及 HTTP 响应，检查真实下载器的打开方式、进度和任务事件。
const setup = ({ existing, resume, replies, write, forceResume, onCreate } = {}) => {
  let bytes = existing == null ? null : Buffer.from(existing)
  const events = [], ranges = [], opens = [], progress = []
  let closes = 0
  const stat = async() => {
    if (bytes == null) throw error('ENOENT')
    return { size: bytes.length, nlink: 1, dev: 1, ino: 10, isFile: () => true }
  }
  const memoryFs = {
    constants: fs.constants,
    promises: {
      lstat: stat,
      async open(name, flags) {
        opens.push(flags)
        if (flags === 'wx+') {
          if (bytes != null) throw error('EEXIST')
          bytes = Buffer.alloc(0)
          onCreate?.()
        } else {
          assert.ok(flags & fs.constants.O_APPEND)
          assert.equal(flags & (fs.constants.O_TRUNC | fs.constants.O_CREAT), 0)
          if (bytes == null) throw error('ENOENT')
        }
        return {
          stat,
          read: async(buf, dest, size, offset) => ({ bytesRead: bytes.copy(buf, dest, offset, offset + size) }),
          async write(chunk) {
            const n = write ? await write(chunk) : chunk.length
            bytes = Buffer.concat([bytes, chunk.subarray(0, n)])
            return { bytesWritten: n }
          },
          async close() { closes++ },
        }
      },
    },
  }
  const request = (url, { headers }) => {
    ranges.push(headers.range)
    const req = new EventEmitter()
    req.destroy = () => req.emit('close')
    req.end = () => setImmediate(() => {
      const reply = replies.shift()
      req.emit(reply instanceof Error ? 'error' : 'response', reply)
    })
    return req
  }
  const modules = {
    fs: memoryFs, path, events: require('node:events'), perf_hooks: require('node:perf_hooks'),
    './request': { request }, './util': { STATUS: new Proxy({}, { get: (_, name) => name }) },
  }
  const context = { setTimeout, clearTimeout, URL, Buffer, exports: {}, require(id) {
    assert.ok(Object.hasOwn(modules, id), id)
    return modules[id]
  } }
  vm.runInNewContext(compiled, context)
  const task = new context.exports.default('https://audio.test/song', 'memory', 'track.mp3', { resume, forceResume })
  for (const key of ['completed', 'fail', 'error', 'stop']) task.on(key, value => { events.push(value?.code ?? value?.statusCode ?? key) })
  task.on('progress', value => { progress.push(value.downloaded) })
  return { task, ranges, events, opens, progress, read: () => bytes?.toString(), closed: () => closes }
}

test('首次下载只独占创建，首块写完立即上报，已有空文件和同名文件都不能被替换', async() => {
  for (const existing of [undefined, '', 'another']) {
    const f = setup({ existing, replies: [response(200, 5, undefined, ['a', 'bcde'])] })
    await f.task.start()
    assert.deepEqual(f.opens, ['wx+'])
    assert.deepEqual(f.events, [existing == null ? 'completed' : 'EEXIST'])
    assert.equal(f.read(), existing ?? 'abcde')
    assert.deepEqual(f.progress, existing == null ? [1, 5] : [])
  }
})

test('新文件没有有效长度时不创建；已有明确归属的空分段可以继续下载', async() => {
  const fresh = setup({ replies: [response(200, undefined, undefined, [])] })
  await fresh.task.start()
  assert.deepEqual(fresh.events, ['error'])
  assert.deepEqual(fresh.opens, [])
  const partial = setup({ existing: '', resume: { downloaded: 0, total: 3 }, replies: [response(200, 3, undefined, ['abc'])] })
  await partial.task.start()
  assert.deepEqual(partial.events, ['completed'])
  assert.equal(partial.read(), 'abc')
})

test('独占创建时恰好暂停，首块进度仍可交给下一次续传', async() => {
  let stopped
  const f = setup({
    replies: [response(200, 6, undefined, ['abc', 'def'])],
    onCreate() { stopped = f.task.stop() },
  })
  await f.task.start()
  await stopped
  assert.deepEqual(f.events, ['stop'])
  assert.equal(f.closed(), 1)
  assert.equal(f.task.progress.downloaded, 3)
  assert.equal(f.task.progress.total, 6)
  assert.equal(f.read(), 'abc')
})

test('记录比磁盘略短、尾部重叠跨多个分片时仅追加新字节，短写也不漏写', async() => {
  for (const size of [1, 7, 10, 5000]) {
    const existing = 'a'.repeat(size)
    const start = Math.max(0, size - 4096)
    const total = size + 3
    const parts = [existing.substring(start, start + 1), existing.substring(start + 1), 'xyz']
    const f = setup({
      existing, resume: { downloaded: Math.max(1, size - 2), total },
      replies: [response(206, total - start, 'bytes ' + start + '-' + (total - 1) + '/' + total, parts)],
      write: () => 1,
    })
    await f.task.start()
    assert.deepEqual(f.ranges, ['bytes=' + start + '-'])
    assert.deepEqual(f.events, ['completed'])
    assert.equal(f.closed(), 1)
    assert.equal(f.read(), existing + 'xyz')
    assert.equal(f.progress.at(-1), total)
  }
})

test('拒绝 416、忽略 Range、越界、总长或 Content-Length 错误及分片内容不匹配，不重试或删除', async() => {
  for (const forceResume of [undefined, true]) {
    for (const reply of [
      response(416, 0, 'bytes */2', []),
      response(200, 6, undefined, ['abcxyz']),
      response(206, 6, undefined, ['abcxyz']),
      response(206, 5, 'bytes 1-5/6', ['bcxyz']),
      response(206, 5, 'bytes 0-4/6', ['abcxy']),
      response(206, 6, 'bytes 0-5/7', ['abcxyz']),
      response(206, 5, 'bytes 0-5/6', ['abcxy']),
      response(206, 6, 'bytes 0-5/6', ['a', 'x', 'cxyz']),
      response(206, 6, 'bytes 0-5/6', ['abcxyz!']),
    ]) {
      const f = setup({ existing: 'abc', resume: { downloaded: 3, total: 6 }, replies: [reply], forceResume })
      await f.task.start()
      await flush()
      assert.deepEqual(f.events, ['ERESUME'])
      assert.equal(f.closed(), 1)
      assert.equal(f.read(), 'abc')
      assert.equal(f.ranges.length, 1)
      assert.deepEqual(f.progress, [])
    }
  }
})

test('已完成分段只核对重叠，不重复写入；磁盘更短或超过总长时不发请求', async() => {
  for (const existing of ['ab', 'abc', 'abcd']) {
    const f = setup({ existing, resume: { downloaded: 3, total: 3 }, replies: [response(206, 3, 'bytes 0-2/3', ['ab', 'c'])] })
    await f.task.start()
    assert.deepEqual(f.events, [existing == 'abc' ? 'completed' : 'ERESUME'])
    assert.equal(f.ranges.length, existing == 'abc' ? 1 : 0)
    assert.equal(f.closed(), 1)
    assert.equal(f.read(), existing)
  }
})

test('写入错误关闭文件，不删除分段、不自动重新发请求', async() => {
  const f = setup({
    existing: 'abc', resume: { downloaded: 3, total: 6 },
    replies: [response(206, 6, 'bytes 0-5/6', ['abc', 'xyz'])],
    write: () => { throw error('ENOSPC') },
  })
  await f.task.start()
  assert.deepEqual(f.events, ['EWRITE'])
  assert.equal(f.closed(), 1)
  assert.equal(f.ranges.length, 1)
  assert.equal(f.read(), 'abc')
})

test('暂停等待正在写入的块落盘与关闭，重启只续写，不让旧响应完成新任务', async() => {
  let unblock, entered
  const started = new Promise(resolve => { entered = resolve })
  const f = setup({
    replies: [response(200, 6, undefined, ['abc', 'xyz']), response(206, 6, 'bytes 0-5/6', ['abcxyz'])],
    write: async chunk => {
      if (chunk.toString() === 'abc') await new Promise(resolve => { unblock = resolve; entered() })
      return chunk.length
    },
  })
  const pending = f.task.start()
  await started
  const stopped = f.task.stop()
  await flush()
  assert.deepEqual(f.events, [])
  unblock()
  await Promise.all([pending, stopped])
  assert.equal(f.closed(), 1)
  assert.equal(f.read(), 'abc')
  assert.deepEqual(f.events, ['stop'])
  await f.task.start()
  assert.deepEqual(f.events, ['stop', 'completed'])
  assert.equal(f.closed(), 2)
  assert.equal(f.read(), 'abcxyz')
})

test('刷新过期链接后沿用原断点，网络错误只触发一次失败回调', async() => {
  const f = setup({
    existing: 'abc', resume: { downloaded: 3, total: 6 },
    replies: [error('ENOTFOUND'), response(403, 0, undefined, []), response(206, 6, 'bytes 0-5/6', ['abcxyz'])],
  })
  await f.task.start()
  await f.task.start()
  f.task.refreshUrl('https://audio.test/renewed')
  await f.task.start()
  assert.deepEqual(f.events, ['ENOTFOUND', 403, 'completed'])
  assert.equal(f.read(), 'abcxyz')
  assert.equal(f.closed(), 3)
})
