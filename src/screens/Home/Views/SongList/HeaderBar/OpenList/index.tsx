import { useRef, forwardRef, useImperativeHandle } from 'react'
import { StyleSheet } from 'react-native'
import { Icon } from '@/components/common/Icon'
import Button from '@/components/common/Button'
import Modal, { type ModalType } from './Modal'
import { type Source } from '@/store/songlist/state'
import Text from '@/components/common/Text'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import { navigations } from '@/navigation'
import commonState from '@/store/common/state'

export interface OpenListType {
  setInfo: (source: Source) => void
}

export default forwardRef<OpenListType, {}>((props, ref) => {
  const t = useI18n()
  const theme = useTheme()
  const modalRef = useRef<ModalType>(null)
  const songlistInfoRef = useRef<{ source: Source }>({ source: 'kw' })

  useImperativeHandle(ref, () => ({
    setInfo(source) {
      songlistInfoRef.current.source = source
    },
  }))

  const handleOpenSonglist = (id: string) => {
    navigations.pushSonglistDetailScreen(commonState.componentIds.home!, {
      play_count: undefined,
      id,
      author: '',
      name: '',
      img: undefined,
      desc: undefined,
      source: songlistInfoRef.current.source,
    })
  }

  return (
    <>
      <Button
        accessibilityRole="button"
        style={[
          styles.button,
          {
            backgroundColor: theme['q-surface-raised'],
            borderColor: theme['q-outline'],
          },
        ]}
        onPress={() => modalRef.current?.show(songlistInfoRef.current.source)}
      >
        <Icon accessible={false} name="add" rawSize={13} color={theme['q-text-secondary']} />
        <Text size={12} color={theme['q-text-primary']} style={styles.label}>{t('songlist_open')}</Text>
      </Button>
      <Modal ref={modalRef} onOpenId={handleOpenSonglist} />
    </>
  )
})

const styles = StyleSheet.create({
  button: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 13,
    borderRadius: 17,
    borderWidth: StyleSheet.hairlineWidth,
  },
  label: {
    fontWeight: '500',
  },
})
