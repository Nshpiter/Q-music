import { View } from 'react-native'
import Text from '@/components/common/Text'
import { useI18n } from '@/lang'
import { filterAuditionList, useHasAuditionMusic, useMyList } from '@/store/list/hook'
import { LIST_IDS } from '@/config/constant'
import { useSettingValue } from '@/store/setting/hook'
import { updateSetting } from '@/core/common'
import { getFavoriteListId } from '@/core/localFavorite'
import CheckBoxItem from '../../components/CheckBoxItem'

export default () => {
  const t = useI18n()
  const allLists = useMyList()
  const hasAuditionMusic = useHasAuditionMusic()
  useSettingValue('list.favoriteTargetId')
  const id = getFavoriteListId()
  // 老用户若把收藏目标设成了空的试听列表，仍保留这一项，否则设置页会一个都不勾选。
  const lists = filterAuditionList(allLists, hasAuditionMusic || id == LIST_IDS.DEFAULT)
  return <View style={{ marginTop: 16 }}>
    <Text size={14}>{t('favorite_default_target')}</Text>
    {lists.filter(list => !('source' in list) || !list.source).map(list => <CheckBoxItem key={list.id} check={list.id == id} label={list.name} onChange={() => { updateSetting({ 'list.favoriteTargetId': list.id }) }} />)}
    <Text size={12}>{t('favorite_default_tip')}</Text>
  </View>
}
