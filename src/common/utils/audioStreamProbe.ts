/**
 * 轻量二进制音频头嗅探器：仅读取流媒体起始 <= 192 字节与响应头（Range: bytes=0-191），
 * 从 FLAC STREAMINFO / WAV fmt / MPEG 帧头 / MP4 ftyp / OggS 识别真实物理格式、采样率、位深与码率，
 * 解决无后缀代理链接（如 /api/stream?id=xxx）无法判断真假无损与真实位深的问题。
 */

export interface AudioStreamInspection {
  format: 'FLAC' | 'WAV' | 'APE' | 'MP3' | 'AAC' | 'ALAC' | 'OGG' | 'OPUS'
  quality: LX.Quality
  sampleRate?: number
  bitDepth?: number
  bitrateKbps?: number
  spec: string
}

const MPEG1_L3_BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
const MPEG2_L3_BITRATES = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]

const ascii = (bytes: Uint8Array, start: number, length: number): string => {
  if (start < 0 || start + length > bytes.length) return ''
  let out = ''
  for (let i = 0; i < length; i++) out += String.fromCharCode(bytes[start + i])
  return out
}

const formatKhz = (hz?: number): string => {
  if (!hz || hz <= 0) return ''
  const khz = hz / 1000
  return Number.isInteger(khz) ? `${khz}kHz` : `${Number(khz.toFixed(1))}kHz`
}

const lossyTierFromKbps = (kbps?: number, fallback: LX.Quality = '320k'): LX.Quality => {
  if (!kbps || !Number.isFinite(kbps) || kbps <= 0) {
    return ['128k', '192k', '320k'].includes(fallback) ? fallback : '320k'
  }
  if (kbps >= 256) return '320k'
  if (kbps >= 160) return '192k'
  return '128k'
}

const estimateKbps = (totalBytes?: number, durationSec?: number): number | undefined => {
  if (!totalBytes || !durationSec || totalBytes <= 0 || durationSec <= 1) return undefined
  const kbps = Math.round((totalBytes * 8) / durationSec / 1000)
  return kbps >= 24 && kbps <= 12_000 ? kbps : undefined
}

const snapLossyDisplayKbps = (kbps?: number): number | undefined => {
  if (!kbps) return undefined
  for (const std of [128, 192, 256, 320]) {
    if (Math.abs(kbps - std) <= 18) return std
  }
  return kbps
}

const parseMpegFrameKbps = (bytes: Uint8Array, startOffset: number): number | undefined => {
  for (let i = startOffset; i + 3 < bytes.length; i++) {
    if (bytes[i] !== 0xff || (bytes[i + 1] & 0xe0) !== 0xe0) continue
    const versionBits = (bytes[i + 1] >> 3) & 0x03
    const layerBits = (bytes[i + 1] >> 1) & 0x03
    const bitrateIdx = (bytes[i + 2] >> 4) & 0x0f
    const srIdx = (bytes[i + 2] >> 2) & 0x03
    if (versionBits === 0x01 || layerBits !== 0x01 || bitrateIdx === 0 || bitrateIdx === 0x0f || srIdx === 0x03) continue
    const table = versionBits === 0x03 ? MPEG1_L3_BITRATES : MPEG2_L3_BITRATES
    const kbps = table[bitrateIdx]
    if (kbps > 0) return kbps
  }
  return undefined
}

export const parseContentRangeTotal = (contentRange?: string | null, contentLength?: string | null, status?: number): number | undefined => {
  if (contentRange) {
    const match = /\/(\d+)\s*$/.exec(contentRange)
    if (match) {
      const total = Number(match[1])
      if (Number.isFinite(total) && total > 0) return total
    }
  }
  if (status === 200 && contentLength && /^\d+$/.test(contentLength.trim())) {
    const total = Number(contentLength.trim())
    if (Number.isFinite(total) && total > 0) return total
  }
  return undefined
}

export const inspectAudioStreamBytes = (
  bytes: Uint8Array,
  meta: {
    contentType?: string | null
    totalBytes?: number
    durationSec?: number
    fallbackQuality?: LX.Quality
  } = {},
): AudioStreamInspection | null => {
  let offset = 0
  let hasId3 = false
  if (bytes.length >= 10 && ascii(bytes, 0, 3) === 'ID3') {
    hasId3 = true
    const tagSize = ((bytes[6] & 0x7f) << 21) | ((bytes[7] & 0x7f) << 14) | ((bytes[8] & 0x7f) << 7) | (bytes[9] & 0x7f)
    const afterId3 = 10 + tagSize
    if (afterId3 < bytes.length) offset = afterId3
  }

  const avgKbps = estimateKbps(meta.totalBytes, meta.durationSec)

  // 1. FLAC: 'fLaC' + STREAMINFO block
  if (bytes.length >= offset + 4 && ascii(bytes, offset, 4) === 'fLaC') {
    let sampleRate: number | undefined
    let bitDepth: number | undefined
    if (bytes.length >= offset + 26 && (bytes[offset + 4] & 0x7f) === 0) {
      const b18 = bytes[offset + 18]
      const b19 = bytes[offset + 19]
      const b20 = bytes[offset + 20]
      const b21 = bytes[offset + 21]
      const sr = (b18 << 12) | (b19 << 4) | (b20 >> 4)
      const bps = (((b20 & 0x01) << 4) | (b21 >> 4)) + 1
      if (sr >= 8000 && sr <= 384000) sampleRate = sr
      if (bps >= 8 && bps <= 32) bitDepth = bps
    }
    const isHiRes = (bitDepth != null && bitDepth > 16) || (sampleRate != null && sampleRate > 48000)
    const quality: LX.Quality = isHiRes ? 'flac24bit' : 'flac'
    const parts = ['FLAC']
    if (bitDepth && sampleRate) parts.push(`${bitDepth}-bit / ${formatKhz(sampleRate)}`)
    else if (bitDepth) parts.push(`${bitDepth}-bit`)
    else if (sampleRate) parts.push(formatKhz(sampleRate))
    return { format: 'FLAC', quality, sampleRate, bitDepth, bitrateKbps: avgKbps, spec: parts.join(' · ') }
  }

  // 2. WAV: 'RIFF'....'WAVE'
  if (bytes.length >= offset + 12 && ascii(bytes, offset, 4) === 'RIFF' && ascii(bytes, offset + 8, 4) === 'WAVE') {
    let sampleRate: number | undefined
    let bitDepth: number | undefined
    if (bytes.length >= offset + 36 && ascii(bytes, offset + 12, 4) === 'fmt ') {
      const sr = bytes[offset + 24] | (bytes[offset + 25] << 8) | (bytes[offset + 26] << 16) | (bytes[offset + 27] << 24)
      const bps = bytes[offset + 34] | (bytes[offset + 35] << 8)
      if (sr >= 8000 && sr <= 384000) sampleRate = sr
      if (bps >= 8 && bps <= 32) bitDepth = bps
    }
    const parts = ['WAV']
    if (bitDepth && sampleRate) parts.push(`${bitDepth}-bit / ${formatKhz(sampleRate)}`)
    return { format: 'WAV', quality: 'wav', sampleRate, bitDepth, bitrateKbps: avgKbps, spec: parts.join(' · ') }
  }

  // 3. APE: 'MAC '
  if (bytes.length >= offset + 4 && ascii(bytes, offset, 4) === 'MAC ') {
    return { format: 'APE', quality: 'ape', bitrateKbps: avgKbps, spec: avgKbps ? `APE · ${avgKbps} kbps` : 'APE' }
  }

  // 4. Ogg container: Vorbis / Opus / Ogg FLAC
  if (bytes.length >= offset + 36 && ascii(bytes, offset, 4) === 'OggS') {
    const codecChunk = ascii(bytes, offset + 28, 8)
    if (codecChunk.includes('FLAC')) {
      return { format: 'FLAC', quality: 'flac', bitrateKbps: avgKbps, spec: 'FLAC (Ogg)' }
    }
    const isOpus = codecChunk.startsWith('OpusHead')
    const format = isOpus ? 'OPUS' : 'OGG'
    const displayKbps = snapLossyDisplayKbps(avgKbps)
    const quality = lossyTierFromKbps(displayKbps, meta.fallbackQuality)
    return {
      format,
      quality,
      bitrateKbps: displayKbps,
      spec: displayKbps ? `${format} · ${displayKbps} kbps` : format,
    }
  }

  // 5. MP4 / M4A container ('ftyp' at +4)
  if (bytes.length >= offset + 12 && ascii(bytes, offset + 4, 4) === 'ftyp') {
    const headerText = ascii(bytes, offset, Math.min(bytes.length - offset, 128)).toLowerCase()
    if (headerText.includes('alac')) {
      return { format: 'ALAC', quality: 'flac', bitrateKbps: avgKbps, spec: 'ALAC' }
    }
    if (!headerText.includes('mp4a')) return null
    const displayKbps = snapLossyDisplayKbps(avgKbps)
    const quality = lossyTierFromKbps(displayKbps, meta.fallbackQuality)
    return {
      format: 'AAC',
      quality,
      bitrateKbps: displayKbps,
      spec: displayKbps ? `AAC · ${displayKbps} kbps` : 'AAC / M4A',
    }
  }

  // 6. MP3 (ID3 tag or MPEG Layer III frame sync)
  const frameKbps = parseMpegFrameKbps(bytes, hasId3 && offset > 0 ? offset : 0)
  if (hasId3 || frameKbps != null) {
    const displayKbps = snapLossyDisplayKbps(avgKbps ?? frameKbps)
    const quality = lossyTierFromKbps(displayKbps, meta.fallbackQuality)
    return {
      format: 'MP3',
      quality,
      bitrateKbps: displayKbps,
      spec: displayKbps ? `MP3 · ${displayKbps} kbps` : 'MP3',
    }
  }

  // 7. Fallback to HTTP Content-Type + Content-Length bitrate when body bytes unavailable
  const ct = (meta.contentType ?? '').toLowerCase()
  if (ct.includes('flac')) {
    return { format: 'FLAC', quality: meta.fallbackQuality === 'flac24bit' ? 'flac24bit' : 'flac', bitrateKbps: avgKbps, spec: 'FLAC' }
  }
  if (ct.includes('wav')) {
    return { format: 'WAV', quality: 'wav', bitrateKbps: avgKbps, spec: 'WAV' }
  }
  if (ct.includes('ape') || ct.includes('monkeys-audio')) {
    return { format: 'APE', quality: 'ape', bitrateKbps: avgKbps, spec: 'APE' }
  }
  if (ct.includes('mpeg') || ct.includes('mp3')) {
    const displayKbps = snapLossyDisplayKbps(avgKbps)
    const quality = lossyTierFromKbps(displayKbps, meta.fallbackQuality)
    return { format: 'MP3', quality, bitrateKbps: displayKbps, spec: displayKbps ? `MP3 · ${displayKbps} kbps` : 'MP3' }
  }
  if (ct.includes('aac')) {
    const displayKbps = snapLossyDisplayKbps(avgKbps)
    const quality = lossyTierFromKbps(displayKbps, meta.fallbackQuality)
    return { format: 'AAC', quality, bitrateKbps: displayKbps, spec: displayKbps ? `AAC · ${displayKbps} kbps` : 'AAC / M4A' }
  }
  if (ct.includes('ogg') || ct.includes('opus')) {
    const format = ct.includes('opus') ? 'OPUS' : 'OGG'
    const displayKbps = snapLossyDisplayKbps(avgKbps)
    const quality = lossyTierFromKbps(displayKbps, meta.fallbackQuality)
    return { format, quality, bitrateKbps: displayKbps, spec: displayKbps ? `${format} · ${displayKbps} kbps` : format }
  }

  return null
}

export const parseIntervalSeconds = (interval?: string | number | null): number | undefined => {
  if (typeof interval === 'number') return interval > 0 ? interval : undefined
  if (!interval || typeof interval !== 'string') return undefined
  const parts = interval.trim().split(':').map(Number)
  if (!parts.length || parts.some(n => !Number.isFinite(n) || n < 0)) return undefined
  const total = parts.reduce((acc, n) => acc * 60 + n, 0)
  return total > 0 ? total : undefined
}

export const probeRemoteAudioStream = async(
  url: string,
  options: {
    durationSec?: number
    fallbackQuality?: LX.Quality
    signal?: AbortSignal
    timeoutMs?: number
    fetchImpl?: typeof fetch
  } = {},
): Promise<AudioStreamInspection | null> => {
  if (!/^https?:\/\//i.test(url) || typeof (options.fetchImpl ?? globalThis.fetch) !== 'function') return null
  if (options.signal?.aborted) return null
  const fetchFn = options.fetchImpl ?? globalThis.fetch
  const controller = new AbortController()
  const abort = () => { controller.abort() }
  options.signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, options.timeoutMs ?? 3_500)
  try {
    const response = await fetchFn(url, {
      method: 'GET',
      headers: { Range: 'bytes=0-191' },
      signal: controller.signal,
    })
    if (response.status < 200 || response.status >= 300) return null
    const contentType = response.headers.get('content-type')
    const contentRange = response.headers.get('content-range')
    const contentLength = response.headers.get('content-length')
    const totalBytes = parseContentRangeTotal(contentRange, contentLength, response.status)

    let bytes = new Uint8Array(0)
    const reader = (response.body as ReadableStream<Uint8Array> | null | undefined)?.getReader?.()
    if (reader) {
      const chunks: Uint8Array[] = []
      let collected = 0
      while (collected < 192) {
        const { done, value } = await reader.read()
        if (done || !value?.length) break
        chunks.push(value)
        collected += value.length
      }
      abort()
      const merged = new Uint8Array(Math.min(192, collected))
      let pos = 0
      for (const chunk of chunks) {
        const slice = chunk.subarray(0, Math.min(chunk.length, merged.length - pos))
        merged.set(slice, pos)
        pos += slice.length
        if (pos >= merged.length) break
      }
      bytes = merged
    } else if (response.status === 206 || (contentLength && Number(contentLength) > 0 && Number(contentLength) <= 4096)) {
      const buf = await response.arrayBuffer()
      bytes = new Uint8Array(buf.slice(0, 192))
    } else {
      // 服务端忽略 Range 返回完整 200 流且无流式 Reader 时，立即中止下载以免浪费流量，仅依据响应头判定。
      abort()
    }

    return inspectAudioStreamBytes(bytes, {
      contentType,
      totalBytes,
      durationSec: options.durationSec,
      fallbackQuality: options.fallbackQuality,
    })
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', abort)
  }
}
