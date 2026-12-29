import { memo, useState, useEffect, useRef } from 'react'

import { View, Keyboard } from 'react-native'
import type { InputType, InputProps } from '@/components/common/Input'
import Input from '@/components/common/Input'
import { useTheme } from '@/store/theme/hook'
import Text from '@/components/common/Text'
import { createStyle } from '@/utils/tools'


export interface InputItemProps extends InputProps {
  value: string
  label: string
  onChanged: (text: string, callback: (vlaue: string) => void) => void
  immediate?: boolean
}

export default memo(({ value, label, onChanged, immediate, ...props }: InputItemProps) => {
  const [text, setText] = useState(value)
  const [passwordVisible, setPasswordVisible] = useState(false)
  const textRef = useRef(value)
  const isMountRef = useRef(false)
  const inputRef = useRef<InputType>(null)
  const theme = useTheme()
  const saveValue = () => {
    onChanged?.(text, (value: string) => {
      if (!isMountRef.current) return
      const newValue = String(value)
      setText(newValue)
      textRef.current = newValue
    })
  }
  useEffect(() => {
    isMountRef.current = true
    return () => {
      isMountRef.current = false
    }
  }, [])
  useEffect(() => {
    // 云端表单按键即更新，横屏键盘切换或收起时不要再次提交旧输入。
    if (immediate) return
    const handleKeyboardDidHide = () => {
      if (!inputRef.current?.isFocused()) return
      onChanged?.(textRef.current, value => {
        if (!isMountRef.current) return
        const newValue = String(value)
        setText(newValue)
        textRef.current = newValue
      })
    }
    const keyboardDidHide = Keyboard.addListener('keyboardDidHide', handleKeyboardDidHide)

    return () => {
      keyboardDidHide.remove()
    }
  }, [immediate, onChanged])
  useEffect(() => {
    if (immediate) return
    if (value != text) {
      const newValue = String(value)
      setText(newValue)
      textRef.current = newValue
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [immediate, value])
  const handleSetSelectMode = (text: string) => {
    if (immediate) {
      onChanged(text, () => {})
      return
    }
    setText(text)
    textRef.current = text
  }
  return (
    <View style={styles.container}>
      <Text style={styles.label} color={theme['q-text-secondary']} size={12}>{label}</Text>
      <Input
        value={immediate ? value : text}
        ref={inputRef}
        onChangeText={handleSetSelectMode}
        containerStyle={styles.input}
        disableFullscreenUI={immediate}
        autoCorrect={props.secureTextEntry ? false : undefined}
        {...props}
        secureTextEntry={props.secureTextEntry && !passwordVisible}
        actionIcon={props.actionIcon ?? (props.secureTextEntry ? passwordVisible ? 'eye-off' : 'eye' : undefined)}
        onActionPress={props.onActionPress ?? (props.secureTextEntry ? () => { setPasswordVisible(visible => !visible) } : undefined)}
        actionAccessibilityLabel={props.actionAccessibilityLabel ?? (props.secureTextEntry ? `${passwordVisible ? '隐藏' : '显示'}${label}` : undefined)}
        accessibilityLabel={props.accessibilityLabel ?? label}
        onBlur={immediate ? undefined : saveValue}
       />
    </View>
  )
})

const styles = createStyle({
  container: {
    paddingLeft: 16,
    paddingRight: 16,
    marginBottom: 16,
  },
  label: {
    marginBottom: 8,
    fontWeight: '700',
    lineHeight: 17,
  },
  input: {
    width: '100%',
    maxWidth: 480,
    flexGrow: 0,
  },
})
