export type MusicAccountProvider = 'tx' | 'wy' | 'kg' | 'bi' | 'kw'

export type MusicAccountConnectionState = 'connected' | 'expired' | 'disconnected'

export interface MusicAccountUrlResult {
  provider: MusicAccountProvider
  status: 'available' | 'login_required' | 'unavailable' | 'error'
  url: string
  quality: LX.Quality
}
