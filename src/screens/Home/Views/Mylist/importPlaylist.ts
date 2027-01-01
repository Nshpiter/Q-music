import { LIST_IDS } from '@/config/constant'
import { addListMusics, createList } from '@/core/list'
import { getListDetail } from '@/core/songlist'
import { getKuwoPlaylistDetail } from '@/core/musicAccount/kuwo'
import settingState from '@/store/setting/state'
import { filterMusicList, toNewMusicInfo } from '@/utils'
import { bilibiliClient } from '@/utils/musicSdk/bi'

export type ExternalImportSource = 'tx' | 'wy' | 'kg' | 'bi' | 'kw'
export type ExternalImportTarget = 'new' | 'current' | 'love'

export type ExternalImportErrorCode = 'invalid_link' | 'no_match' | 'cancelled' | 'login_required' | 'verification_required' | 'playlist_incomplete'

export class ExternalImportError extends Error {
  code: ExternalImportErrorCode

  constructor(code: ExternalImportErrorCode, message?: string) {
    super(message ?? code)
    this.code = code
  }
}

export interface ExternalImportParams {
  source: ExternalImportSource
  text: string
  listName: string
  target: ExternalImportTarget
  currentListId: string
  neteaseToken?: string
}

export interface ExternalImportProgress {
  stage: 'fetch' | 'save'
  current: number
  total: number
}

export interface ExternalImportResult {
  total: number
  sourceTotal: number
  imported: number
  unmatched: number
  listName: string
}

export type ShouldCancel = () => boolean

const SOURCE_NAMES: Record<ExternalImportSource, string> = {
  tx: 'QQ音乐',
  wy: '网易云音乐',
  kg: '酷狗音乐',
  bi: '哔哩哔哩',
  kw: '酷我音乐',
}

const NATIVE_MAX_FETCH_PAGES = 500

export const getDefaultImportListName = (source: ExternalImportSource) => {
  return `${SOURCE_NAMES[source]}导入歌单`
}

const normalizeToken = (token = '') => token.trim().replace(/^Bearer\s+/i, '')

const assertNotCancelled = (shouldCancel?: ShouldCancel) => {
  if (shouldCancel?.()) throw new ExternalImportError('cancelled')
}

const getNeteaseInput = (text: string, token?: string) => {
  const trimmedToken = normalizeToken(token)
  if (!trimmedToken || text.includes('###')) return text
  return `${text}###${trimmedToken}`
}

const getKuwoInput = (text: string) => {
  const trimmed = text.trim()
  const url = trimmed.match(/https?:\/\/[^\s<>"'，。！）】]+/i)?.[0]
  if (/^[1-9]\d{0,19}$/.test(trimmed)) return trimmed
  if (url && /^https?:\/\/(?:[\w-]+\.)*kuwo\.cn\//i.test(url) && !url.includes('\\')) {
    const [path, query] = url.split('#')[0].split('?')
    if (/\/bodian\//i.test(path)) throw new ExternalImportError('invalid_link')
    const pathId = path.match(/\/(?:playlist_detail|playlist)\/([1-9]\d{0,19})\/?$/i)?.[1]
    const ids = new Set((query ?? '').split('&').filter(pair => /^(?:pid|playlistId)=/.test(pair)).map(pair => pair.slice(pair.indexOf('=') + 1)))
    if (pathId) ids.add(pathId)
    const [id] = ids
    if (ids.size === 1 && /^[1-9]\d{0,19}$/.test(id)) return id
  }
  throw new ExternalImportError('invalid_link')
}

const fetchNativeList = async(
  params: ExternalImportParams,
  onProgress?: (progress: ExternalImportProgress) => void,
  shouldCancel?: ShouldCancel,
) => {
  const source = params.source
  if (source == 'bi') {
    const result = await bilibiliClient.importCollection(params.text, (current, total) => onProgress?.({ stage: 'fetch', current, total }), shouldCancel).catch((error: Error) => {
      if (error.message == 'invalid_link' || error.message == 'cancelled') throw new ExternalImportError(error.message)
      if (error.message == 'incomplete') throw new ExternalImportError('playlist_incomplete')
      throw error
    })
    return { sourceListId: params.text.trim(), listName: result.name, list: result.list.map(item => toNewMusicInfo(item as unknown as LX.Music.MusicInfoOnline)), unmatched: 0, sourceTotal: result.total }
  }
  if (source == 'kw') {
    const id = getKuwoInput(params.text)
    const result = await getKuwoPlaylistDetail(id, undefined, undefined, (current, total) => {
      onProgress?.({ stage: 'fetch', current, total })
    }, shouldCancel).catch((error: Error) => {
      if (error.message == 'incomplete') throw new ExternalImportError('playlist_incomplete')
      if (error.message == 'cancelled' || error.message == 'invalid_link') throw new ExternalImportError(error.message)
      throw error
    })
    return { sourceListId: id, listName: result.name || getDefaultImportListName(source), list: result.tracks, unmatched: 0, sourceTotal: result.tracks.length }
  }
  const text = source == 'wy' ? getNeteaseInput(params.text, params.neteaseToken) : params.text
  const readPage = async(page: number) => getListDetail(text, source, page, page == 1).catch((error: unknown) => {
    const code = error instanceof Error ? error.message : ''
    if (code == 'invalid_link' || code == 'login_required' || code == 'verification_required' || code == 'cancelled') throw new ExternalImportError(code)
    if (code == 'incomplete') throw new ExternalImportError('playlist_incomplete')
    throw error
  })
  const detail = await readPage(1)
  const list: LX.Music.MusicInfo[] = [...detail.list]
  const total = typeof detail.total == 'number' && detail.total > 0 ? detail.total : list.length
  const limit = typeof detail.limit == 'number' && detail.limit > 0 ? detail.limit : Math.max(list.length, 1)
  const maxPage = Math.min(Math.ceil(total / limit), NATIVE_MAX_FETCH_PAGES)

  onProgress?.({
    stage: 'fetch',
    current: Math.min(list.length, total),
    total,
  })

  for (let page = 2; page <= maxPage; page++) {
    assertNotCancelled(shouldCancel)
    const pageDetail = await readPage(page)
    list.push(...pageDetail.list)
    onProgress?.({
      stage: 'fetch',
      current: Math.min(list.length, total),
      total,
    })
  }

  return {
    sourceListId: detail.id || text.split('###')[0].trim(),
    listName: detail.info?.name ?? getDefaultImportListName(source),
    list: filterMusicList(list),
    unmatched: 0,
    sourceTotal: Math.max(total, list.length),
  }
}

const writeMusicList = async(
  params: ExternalImportParams,
  list: LX.Music.MusicInfo[],
  sourceListId: string,
  onProgress?: (progress: ExternalImportProgress) => void,
) => {
  const musicInfos = filterMusicList(list)
  if (!musicInfos.length) throw new ExternalImportError('no_match')

  onProgress?.({
    stage: 'save',
    current: 0,
    total: musicInfos.length,
  })

  switch (params.target) {
    case 'new':
      await createList({
        name: params.listName || getDefaultImportListName(params.source),
        list: musicInfos,
        source: params.source,
        sourceListId,
      })
      break
    case 'love':
      await addListMusics(
        LIST_IDS.LOVE,
        musicInfos,
        settingState.setting['list.addMusicLocationType'],
      )
      break
    case 'current':
    default:
      await addListMusics(
        params.currentListId,
        musicInfos,
        settingState.setting['list.addMusicLocationType'],
      )
      break
  }

  onProgress?.({
    stage: 'save',
    current: musicInfos.length,
    total: musicInfos.length,
  })
  return musicInfos.length
}

export const importExternalPlaylist = async(
  params: ExternalImportParams,
  onProgress?: (progress: ExternalImportProgress) => void,
  shouldCancel?: ShouldCancel,
): Promise<ExternalImportResult> => {
  assertNotCancelled(shouldCancel)
  const result = await fetchNativeList(params, onProgress, shouldCancel)
  const listName = params.listName || result.listName
  const { list, sourceTotal, unmatched } = result
  const total = list.length

  assertNotCancelled(shouldCancel)
  const imported = await writeMusicList({
    ...params,
    listName,
  }, list, result.sourceListId, onProgress)

  return {
    total,
    sourceTotal,
    imported,
    unmatched,
    listName,
  }
}
