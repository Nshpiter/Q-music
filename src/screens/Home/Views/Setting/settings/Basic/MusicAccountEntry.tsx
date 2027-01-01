import { memo, useEffect, useState } from 'react'
import { View } from 'react-native'
import Button from '@/components/common/Button'

import Text from '@/components/common/Text'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import { createStyle } from '@/utils/tools'
import commonState from '@/store/common/state'
import { pushMusicAccountScreen } from '@/navigation/navigation'
import { subscribeMusicAccountChange, verifyMusicAccountConnection } from '@/core/musicAccount'

const MusicAccountEntry = memo(() => {
  const theme = useTheme()
  const t = useI18n()
  const [connected, setConnected] = useState<boolean | null>(null)

  useEffect(() => {
    let revision = 0
    const refresh = () => {
      const check = ++revision
      const providers = ['tx', 'wy', 'kg', 'kw', 'bi'] as const
      let remaining: number = providers.length
      for (const provider of providers) {
        void verifyMusicAccountConnection(provider).then(ok => {
          if (check !== revision) return
          remaining--
          if (!ok && remaining) return
          revision++
          setConnected(ok)
        })
      }
    }
    refresh()
    const unsubscribe = subscribeMusicAccountChange(refresh)
    return () => { revision++; unsubscribe() }
  }, [])

  return (
    <View style={styles.content}>
      <Button
        style={styles.row}
        onPress={() => {
          if (commonState.componentIds.home) pushMusicAccountScreen(commonState.componentIds.home)
        }}
      >
        <View style={styles.labelWrap}>
          <Text style={styles.label}>{t('setting_music_account_title')}</Text>
          <Text size={11} color={theme['q-text-secondary']}>
            {connected == null ? '' : connected ? t('setting_music_account_connected') : t('setting_music_account_disconnected')}
          </Text>
        </View>
        <Text size={14} color={theme['q-text-secondary']}>{'›'}</Text>
      </Button>
    </View>
  )
})

const styles = createStyle({
  content: {
    marginTop: 5,
    paddingHorizontal: 10,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
  },
  labelWrap: {
    flexShrink: 1,
  },
  label: {
    fontSize: 14,
  },
})

export default MusicAccountEntry
