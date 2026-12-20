import fs from 'fs'
import path from 'path'
import { EventEmitter } from 'events'
import { performance } from 'perf_hooks'
import { STATUS } from './util'
import type http from 'http'
import { request, type Options as RequestOptions } from './request'

export interface Options {
  forceResume: boolean
  resume?: { downloaded: number, total: number }
  timeout: number
  requestOptions: RequestOptions
}

const resumeError = () => Object.assign(new Error('Download range or existing file does not match'), { code: 'ERESUME' })
const writeError = (error: unknown) => Object.assign(new Error((error as Error).message), { code: 'EWRITE' })

// 服务器可能忽略 Range，甚至返回另一首歌。不以 Accept-Ranges 或 forceResume 代替实际校验。
const responseSize = (response: http.IncomingMessage, offset: number, resume?: Options['resume']) => {
  const length = Number(response.headers['content-length'])
  if (!Number.isSafeInteger(length) || length <= 0) {
    if (!resume && response.statusCode == 200) throw new Error('Invalid download content length')
    throw resumeError()
  }
  const range = response.headers['content-range']
  if (response.statusCode == 200 && !resume?.downloaded && !range) return length
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(range ?? '')
  if (response.statusCode != 206 || !match) throw resumeError()
  const total = Number(match[3])
  if (!Number.isSafeInteger(total) || Number(match[1]) != offset || Number(match[2]) != total - 1 ||
      length != total - offset || (resume?.total && total != resume.total)) throw resumeError()
  return total
}

class Task extends EventEmitter {
  downloadUrl: string
  private filePath: string
  status: typeof STATUS[keyof typeof STATUS] = STATUS.idle
  private readonly options: Partial<Options>
  private running?: Promise<void>
  private interrupt?: (error: Error) => void
  private timeout?: NodeJS.Timeout
  private downloaded = 0
  private total = 0
  private lastReport = 0
  private lastBytes = 0

  constructor(url: string, savePath: string, filename: string, options: Partial<Options> = {}) {
    super()
    this.downloadUrl = url
    this.filePath = path.join(savePath, filename)
    this.options = { ...options }
  }

  private get stopped() { return this.status == STATUS.stopped }

  get progress() {
    return { downloaded: this.downloaded, total: this.total }
  }

  private resetTimeout() {
    clearTimeout(this.timeout)
    this.timeout = setTimeout(() => { this.interrupt?.(new Error('download timeout')) }, this.options.timeout ?? 20_000)
  }

  private async fetch(url: string, offset: number) {
    const options = this.options.requestOptions
    const headers = { ...options?.headers, range: `bytes=${offset}-` }
    for (let redirects = 0; ; redirects++) {
      const req = request(url, { ...options, headers })
      this.resetTimeout()
      const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
        this.interrupt = error => {
          reject(error)
          req.destroy()
        }
        req.once('error', reject)
        req.once('response', resolve)
        req.once('close', () => { reject(new Error('Download connection closed')) })
        req.end()
      })
      // 在等待文件操作时也可能断开；异步迭代器会在下次读取时抛出该错误。
      response.on('error', () => {})
      this.interrupt = error => { response.destroy(error) }
      if (this.stopped) {
        response.destroy()
        throw new Error('Download stopped')
      }
      if ((response.statusCode != 301 && response.statusCode != 302) || !response.headers.location || redirects >= 2) return response
      response.destroy()
      url = new URL(response.headers.location, url).href
    }
  }

  private report(force = false) {
    const now = performance.now()
    const elapsed = now - this.lastReport
    if (!force && elapsed < 1000) return
    const speed = this.lastReport && elapsed > 0 ? (this.downloaded - this.lastBytes) * 1000 / elapsed : 0
    this.lastReport = now
    this.lastBytes = this.downloaded
    this.emit('progress', {
      total: this.total,
      downloaded: this.downloaded,
      progress: this.downloaded / this.total * 100,
      speed,
      writeQueue: 0,
    })
  }

  // 持有同一文件句柄进行尾部校验和追加，不重新按路径打开或截断文件。
  private async openPartial() {
    const resume = this.options.resume
    if (!resume) return
    const entry = await fs.promises.lstat(this.filePath).catch((error: NodeJS.ErrnoException) => {
      if (error.code != 'ENOENT') throw error
      return null
    })
    if (!entry) return
    if (!entry.isFile() || entry.nlink > 1) throw resumeError()
    const { O_APPEND, O_RDWR, O_NOFOLLOW } = fs.constants
    const file = await fs.promises.open(this.filePath, O_RDWR | O_APPEND | (O_NOFOLLOW ?? 0))
    try {
      const stat = await file.stat()
      // 进度每秒上报一次；暂停时文件可能比记录稍长，但绝不应更短或超过总长度。
      if (stat.ino != entry.ino || stat.dev != entry.dev || !stat.isFile() || stat.size < resume.downloaded ||
          (resume.total > 0 && stat.size > resume.total)) throw resumeError()
      const overlap = Buffer.alloc(Math.min(4096, stat.size))
      const offset = stat.size - overlap.length
      if (overlap.length && (await file.read(overlap, 0, overlap.length, offset)).bytesRead != overlap.length) throw resumeError()
      return { file, overlap, offset, size: stat.size, total: resume.total }
    } catch (error) {
      await file.close()
      throw error
    }
  }

  private async transfer() {
    const partial = await this.openPartial()
    let file = partial?.file
    let response: http.IncomingMessage | undefined
    try {
      if (this.stopped) return
      this.status = STATUS.running
      const offset = partial?.offset ?? 0
      const pending = this.fetch(this.downloadUrl, offset)
      this.emit('start')
      response = await pending
      if (this.stopped) return
      if (response.statusCode == 416) throw resumeError()
      if (response.statusCode != 200 && response.statusCode != 206) return response
      this.emit('response', response)
      let overlap = partial?.overlap ?? Buffer.alloc(0)
      this.downloaded = partial?.size ?? 0
      this.total = responseSize(response, offset, partial && { downloaded: this.downloaded, total: partial.total })
      this.lastReport = 0
      let firstWrite = true
      // 串行写入提供背压，只有真正落盘的字节才可用于重试和进度上报。
      for await (const data of response) {
        if (this.stopped) return
        this.resetTimeout()
        let chunk: Buffer = data
        if (overlap.length) {
          const count = Math.min(chunk.length, overlap.length)
          if (!chunk.subarray(0, count).equals(overlap.subarray(0, count))) throw resumeError()
          overlap = overlap.subarray(count)
          chunk = chunk.subarray(count)
        }
        if (!chunk.length) continue
        if (this.downloaded + chunk.length > this.total) throw resumeError()
        if (!file) file = await fs.promises.open(this.filePath, 'wx+')
        if (firstWrite && (await file.stat()).size != this.downloaded) throw resumeError()
        while (chunk.length) {
          // 暂停与独占创建恰好并发时先写完首块，避免留下没有进度、无法确认归属的空文件。
          if (this.stopped && (partial != null || !firstWrite)) return
          const { bytesWritten } = await file.write(chunk).catch((error: Error) => { throw writeError(error) })
          if (!bytesWritten) throw writeError(new Error('Download write failed'))
          this.downloaded += bytesWritten
          this.options.resume = { downloaded: this.downloaded, total: this.total }
          this.report(firstWrite || this.downloaded == this.total)
          firstWrite = false
          chunk = chunk.subarray(bytesWritten)
        }
      }
      if (!response.complete || overlap.length || this.downloaded != this.total) throw resumeError()
      if (firstWrite) this.report(true)
    } finally {
      clearTimeout(this.timeout)
      this.interrupt = undefined
      response?.destroy()
      if (file) await file.close().catch((error: Error) => { throw writeError(error) })
    }
  }

  async start() {
    if (this.running) return this.running
    this.status = STATUS.init
    this.running = this.transfer().then(response => {
      this.running = undefined
      if (this.stopped) return
      if (response) {
        this.status = STATUS.failed
        this.emit('fail', response)
      } else {
        this.status = STATUS.completed
        this.emit('completed')
      }
    }, (error: Error) => {
      this.running = undefined
      if (this.stopped) return
      this.status = STATUS.error
      this.emit('error', error)
    })
    return this.running
  }

  async stop() {
    if (this.stopped || this.status == STATUS.completed) return this.running
    this.status = STATUS.stopped
    this.interrupt?.(new Error('Download stopped'))
    await this.running
    this.emit('stop')
  }

  refreshUrl(url: string) {
    this.downloadUrl = url
  }

  updateSaveInfo(filePath: string, fileName: string) {
    this.filePath = path.join(filePath, fileName)
    this.options.resume = undefined
  }
}

export default Task
