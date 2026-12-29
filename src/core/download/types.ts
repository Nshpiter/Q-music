export type DownloadStatus = 'waiting' | 'run' | 'error' | 'completed'

export interface DownloadTaskInfo {
  id: string
  status: DownloadStatus
  statusText: string
  reason?: 'download_interrupted' | 'download_cancelled' | 'download_incomplete' |
  'download_no_url' | 'download_quality_unavailable' | 'download_access_denied' |
  'download_network_error' | 'download_invalid_response' | 'download_save_error' | 'download_no_space' | 'download_busy'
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
