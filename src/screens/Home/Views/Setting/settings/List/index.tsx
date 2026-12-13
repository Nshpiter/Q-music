import { memo } from 'react'

import Section from '../../components/Section'
import AddMusicLocationType from './AddMusicLocationType'
import IsShowAlbumName from './IsShowAlbumName'
import IsShowInterval from './IsShowInterval'
import SinglePlayMode from './SinglePlayMode'
import HistoryLimit from './HistoryLimit'
import FavoriteTarget from './FavoriteTarget'


export default memo(() => {
  return (
    <Section>
      <SinglePlayMode />
      <HistoryLimit />
      <FavoriteTarget />
      <IsShowAlbumName />
      <IsShowInterval />
      <AddMusicLocationType />
    </Section>
  )
})
