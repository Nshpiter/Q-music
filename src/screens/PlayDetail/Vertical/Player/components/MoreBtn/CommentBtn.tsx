import Btn from './Btn'
import { navigations } from '@/navigation'
import commonState from '@/store/common/state'


export default ({ iconOnly = false, iconSize, color }: { iconOnly?: boolean, iconSize?: number, color?: string }) => {
  const handleShowCommentScreen = () => {
    navigations.pushCommentScreen(commonState.componentIds.playDetail!)
  }

  return <Btn icon="comment" iconSize={iconSize} color={color} label={iconOnly ? undefined : global.i18n.t('mobile_comments')} accessibilityLabel={global.i18n.t('comment_show_text')} onPress={handleShowCommentScreen} />
}
