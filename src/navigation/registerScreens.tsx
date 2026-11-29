// @flow

import { Navigation } from 'react-native-navigation'
import { Platform, SafeAreaView } from 'react-native'

import {
  Home,
  PlayDetail,
  SonglistDetail,
  Comment,
  MusicAccount,
  // Setting,
} from '@/screens'
import { Provider } from '@/store/Provider'

import {
  HOME_SCREEN,
  PLAY_DETAIL_SCREEN,
  SONGLIST_DETAIL_SCREEN,
  COMMENT_SCREEN,
  MUSIC_ACCOUNT_SCREEN,
  VERSION_MODAL,
  PACT_MODAL,
  SYNC_MODE_MODAL,
  // SETTING_SCREEN,
} from './screenNames'
import VersionModal from './components/VersionModal'
import PactModal from './components/PactModal'
import SyncModeModal from './components/SyncModeModal'
import PlayHistory from '@/screens/PlayHistory'

function WrappedComponent(Component: any, overlay = false) {
  return function Screen(props: Record<string, any>) {
    const content = <Component {...props} />
    return (
      <Provider>
        {Platform.OS == 'ios' && !overlay
          ? <SafeAreaView style={{ flex: 1 }}>{content}</SafeAreaView>
          : content}
      </Provider>
    )
  }
}

export default () => {
  Navigation.registerComponent('lxm.PlayHistoryScreen', () => WrappedComponent(PlayHistory))
  Navigation.registerComponent(HOME_SCREEN, () => WrappedComponent(Home))
  Navigation.registerComponent(PLAY_DETAIL_SCREEN, () => WrappedComponent(PlayDetail))
  Navigation.registerComponent(SONGLIST_DETAIL_SCREEN, () => WrappedComponent(SonglistDetail))
  Navigation.registerComponent(COMMENT_SCREEN, () => WrappedComponent(Comment))
  Navigation.registerComponent(MUSIC_ACCOUNT_SCREEN, () => WrappedComponent(MusicAccount))
  Navigation.registerComponent(VERSION_MODAL, () => WrappedComponent(VersionModal, true))
  Navigation.registerComponent(PACT_MODAL, () => WrappedComponent(PactModal, true))
  Navigation.registerComponent(SYNC_MODE_MODAL, () => WrappedComponent(SyncModeModal, true))
  // Navigation.registerComponent(SETTING_SCREEN, () => WrappedComponent(Setting))

  console.info('All screens have been registered...')
}
