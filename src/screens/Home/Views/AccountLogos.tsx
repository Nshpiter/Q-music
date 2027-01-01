import { StyleSheet, View } from 'react-native'
import SourceLogo from '@/components/SourceLogo'
import type { MusicAccountProvider } from '@/core/musicAccount'

// 账号和歌单入口共用顺序，推荐与云收藏只展示各自支持的平台。
export const ACCOUNT_PROVIDERS = ['tx', 'wy', 'kg', 'kw', 'bi'] as const satisfies readonly MusicAccountProvider[]

export default () => (
  <View style={styles.logos}>
    {ACCOUNT_PROVIDERS.map(provider => <SourceLogo key={provider} source={provider} size={16} />)}
  </View>
)

const styles = StyleSheet.create({
  logos: { flexDirection: 'row', alignItems: 'center', gap: 5 },
})
