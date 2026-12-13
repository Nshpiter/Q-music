import { createStyle } from '@/utils/tools'
import { View } from 'react-native'
import MusicAddBtn from './MusicAddBtn'
import CommentBtn from './CommentBtn'
import { SongMoreButton } from '../../../../components/SongActions'
import GridSlot from '../GridSlot'

const ACTION_ICON_SIZE = 22

export default () => {
  return (
    <View style={styles.container}>
      {/* 与上方播放控制行共用 5 列网格：收藏、评论、更多分别对齐循环、播放、列表。 */}
      <GridSlot><MusicAddBtn iconOnly iconSize={ACTION_ICON_SIZE} /></GridSlot>
      <GridSlot />
      <GridSlot><CommentBtn iconOnly iconSize={ACTION_ICON_SIZE} /></GridSlot>
      <GridSlot />
      <GridSlot><SongMoreButton iconSize={ACTION_ICON_SIZE} /></GridSlot>
    </View>
  )
}


const styles = createStyle({
  container: {
    // flexShrink: 0,
    // flexGrow: 0,
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    // backgroundColor: 'rgba(0,0,0,0.1)',
  },
})
