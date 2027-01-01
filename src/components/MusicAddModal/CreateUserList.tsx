import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Keyboard, StyleSheet, View } from 'react-native'
import Input, { type InputType } from '@/components/common/Input'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import { confirmDialog, createStyle } from '@/utils/tools'
import { useI18n } from '@/lang'
import { useTheme } from '@/store/theme/hook'
import { createUserList } from '@/core/list'
import listState from '@/store/list/state'
import { Q_UI } from '@/theme/ui'

export default ({ disabled = false, onBusyChange, onCreated }: {
  disabled?: boolean
  onBusyChange?: (busy: boolean) => void
  onCreated?: (list: LX.List.UserListInfo) => void
}) => {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const busyRef = useRef(false)
  const mountedRef = useRef(true)
  const inputRef = useRef<InputType>(null)
  const t = useI18n()
  const theme = useTheme()
  const createLabel = t(onCreated ? 'queue_create_save' : 'list_create')

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])
  useEffect(() => {
    if (!editing) return
    const frame = requestAnimationFrame(() => inputRef.current?.focus())
    return () => { cancelAnimationFrame(frame) }
  }, [editing])

  const cancel = () => {
    if (busyRef.current) return
    Keyboard.dismiss()
    setEditing(false)
    setText('')
    setError('')
  }
  const save = async() => {
    const name = text.trim()
    if (!name || disabled || busyRef.current) return
    busyRef.current = true
    setSaving(true)
    setError('')
    onBusyChange?.(true)
    const list = { id: 'userlist_' + Date.now(), name, locationUpdateTime: null }
    try {
      if (listState.userList.some(list => list.name == name) && !(await confirmDialog({ message: t('list_duplicate_tip') }))) return
      if (!mountedRef.current) return
      await createUserList(listState.userList.length, [list])
      if (!mountedRef.current) return
      Keyboard.dismiss()
      setEditing(false)
      setText('')
    } catch {
      if (mountedRef.current) setError(t('list_create_failed'))
      return
    } finally {
      busyRef.current = false
      if (mountedRef.current) { setSaving(false); onBusyChange?.(false) }
    }
    onCreated?.(list)
  }

  return editing
    ? <View style={[styles.editor, { backgroundColor: theme['q-surface-tint'], borderColor: theme['q-outline'] }]}>
        <Input
          accessibilityLabel={t('list_create_input_placeholder')}
          placeholder={t('list_create_input_placeholder')}
          value={text}
          onChangeText={value => { setText(value); setError('') }}
          ref={inputRef}
          editable={!disabled && !saving}
          returnKeyType="done"
          onSubmitEditing={() => { void save() }}
          containerStyle={styles.input}
        />
        {error ? <Text accessibilityRole="alert" size={12} color={theme['q-text-secondary']}>{error}</Text> : null}
        <View style={styles.actions}>
          <Button pressScale={0.96} accessibilityLabel={t('cancel')} disabled={saving} style={styles.action} onPress={cancel}>
            <Text size={13.5} color={theme['q-text-secondary']}>{t('cancel')}</Text>
          </Button>
          <Button
            pressScale={0.96}
            accessibilityLabel={createLabel}
            accessibilityState={{ busy: saving }}
            disabled={disabled || saving || !text.trim()}
            style={[styles.action, { backgroundColor: theme['q-surface-base'], borderWidth: StyleSheet.hairlineWidth, borderColor: theme['q-outline'] }]}
            onPress={() => { void save() }}
          >
            {saving ? <ActivityIndicator size="small" color={theme['q-accent-text']} /> : null}
            <Text size={13.5} style={styles.createText} color={theme['q-accent-text']}>{saving ? t('list_create_saving') : createLabel}</Text>
          </Button>
        </View>
      </View>
    : <Button
        pressScale={0.985}
        accessibilityLabel={createLabel}
        disabled={disabled}
        style={[styles.create, { borderColor: theme['q-outline'], backgroundColor: theme['q-surface-base'] }]}
        onPress={() => { setEditing(true) }}
      >
        <View style={[styles.createIcon, { backgroundColor: theme['q-surface-tint'] }]}>
          <Icon accessible={false} name="add_folder" rawSize={17} color={theme['q-accent-text']} />
        </View>
        <Text size={14} style={styles.createText} color={theme['q-accent-text']}>{createLabel}</Text>
      </Button>
}

const styles = createStyle({
  create: { minHeight: 56, borderWidth: 1, borderStyle: 'dashed', borderRadius: Math.max(Q_UI.radius.control, 14), paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 11 },
  createIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  createText: { fontWeight: '600' },
  editor: { padding: 13, borderWidth: StyleSheet.hairlineWidth, borderRadius: Math.max(Q_UI.radius.control, 14), gap: 10 },
  input: { flexGrow: 0 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 },
  action: { minHeight: 40, paddingHorizontal: 15, borderRadius: 11, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
})
