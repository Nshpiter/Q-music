export const getDownloadExt = (source: LX.Source, quality: LX.Quality): LX.Download.FileExt => {
  if (source == 'bi') return 'm4a'
  switch (quality) {
    case 'ape':
    case 'wav': return quality
    case 'flac':
    case 'flac24bit': return 'flac'
    default: return 'mp3'
  }
}
