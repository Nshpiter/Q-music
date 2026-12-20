export type DownloadStatus = 'waiting' | 'run' | 'error' | 'completed'

export interface DownloadTaskInfo {
  id: string
  status: DownloadStatus
  statusText: string
  reason?: 'download_interrupted' | 'download_cancelled' | 'download_incomplete'
  saving?: boolean
  createdAt: number
  /** 0 - 100 */
  progress: number
  downloaded: number
  total: number
  speed: string
  musicInfo: LX.Music.MusicInfoOnline
  /** 重试按用户选择的档位，落盘后 quality 只表示实际命中档位。 */
  requestedQuality: LX.Quality
  quality: LX.Quality
  fileName: string
  filePath: string | null
}
