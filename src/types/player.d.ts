import type { Track as RNTrack } from 'react-native-track-player'

declare global {
  namespace LX {
    namespace Player {
      interface MusicInfo {
        id: string | null
        pic: string | null | undefined
        lrc: string | null
        tlrc: string | null
        rlrc: string | null
        lxlrc: string | null
        rawlrc: string | null
        // url: string | null
        name: string
        singer: string
        album: string
        quality?: LX.Quality | null
        requestedQuality?: LX.Quality | null
        initialRequestedQuality?: LX.Quality | null
        resolvedSource?: LX.Source | null
        resolvedSongName?: string
        resolvedSinger?: string
        isOfficialRoute?: boolean
        isFromCache?: boolean
        streamUrl?: string
        streamSpec?: string
        routeLookupMs?: number | null
        routeBufferMs?: number | null
        apiSourceId?: string
        apiSourceUrl?: string
      }

      interface LyricInfo extends LX.Music.LyricInfo {
        retrySourceTranslation?: boolean
        rawlrcInfo: LX.Music.LyricInfo
      }

      type PlayMusic = LX.Music.MusicInfo | LX.Download.ListItem

      type PlayMusicInfo = Readonly<{
        /**
         * 当前播放歌曲的列表 id
         */
        musicInfo: PlayMusic
        /**
          * 当前播放歌曲的列表 id
          */
        listId: string | null
        /**
          * 是否属于 “稍后播放”
          */
        isTempPlay: boolean
        tempId?: number
        isTop?: boolean
      }>

      interface PlayInfo {
        /**
         * 当前正在播放歌曲 index
         */
        playIndex: number
        /**
        * 播放器的播放列表 id
        */
        playerListId: string | null
        /**
        * 播放器播放歌曲 index
        */
        playerPlayIndex: number
      }

      interface TempPlayListItem {
        /**
         * 播放列表id
         */
        listId: string | null
        /**
         * 歌曲信息
         */
        musicInfo: PlayMusic
        /**
         * 是否添加到列表顶部
         */
        isTop?: boolean
      }

      interface SavedPlayInfo {
        time: number
        maxTime: number
        listId: string
        index: number
      }

      interface Track extends RNTrack {
        musicId: string
        // original: PlayMusic
        // quality: LX.Quality
      }

    }
  }
}
