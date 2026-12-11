import { memo, useContext } from 'react'

import { StyleSheet, Switch, View } from 'react-native'

import CheckBox, { type CheckBoxProps } from '@/components/common/CheckBox'
import { useTheme } from '@/store/theme/hook'
import { createStyle, tipDialog } from '@/utils/tools'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import { Icon } from '@/components/common/Icon'
import { InsideSubTitleContext } from './SubTitle'


export interface CheckBoxItemProps extends CheckBoxProps {
  description?: string
  secondaryDescription?: string
}

export default memo((props: CheckBoxItemProps) => {
  const theme = useTheme()
  const insideSubTitle = useContext(InsideSubTitleContext)
  if (!props.label || props.need) {
    return (
      <View style={[styles.container, insideSubTitle && styles.insideSubTitle]}>
        <CheckBox {...props} />
      </View>
    )
  }

  return (
    <View
      style={[
        styles.wrapper,
        insideSubTitle ? styles.wrapperInsideSubTitle : { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme['q-outline'] },
        props.marginBottom ? { marginBottom: props.marginBottom } : null,
      ]}
    >
      <View style={styles.rowContainer}>
        <Button
          pressScale={0.99}
          accessibilityRole="switch"
          accessibilityLabel={props.label}
          accessibilityState={{ checked: props.check, disabled: props.disabled }}
          disabled={props.disabled}
          style={styles.row}
          onPress={() => { props.onChange(!props.check) }}
        >
          <Text style={styles.label} size={14 * (props.size ?? 1)} color={theme['q-text-primary']}>{props.label}</Text>
          <View pointerEvents="none" importantForAccessibility="no-hide-descendants">
            <Switch
              accessible={false}
              value={props.check}
              disabled={props.disabled}
              trackColor={{ false: theme['q-outline'], true: theme['q-accent'] }}
              thumbColor={props.check ? '#ffffff' : theme['q-text-secondary']}
            />
          </View>
        </Button>
        {(props.helpTitle ?? props.helpDesc) ? (
          <Button
            accessibilityLabel={props.helpTitle ?? `${props.label} · ${global.i18n.t('help')}`}
            style={styles.help}
            onPress={() => { void tipDialog({ title: props.helpTitle ?? props.label, message: props.helpDesc, btnText: global.i18n.t('understand') }) }}
          >
            <Icon name="help" rawSize={18} color={theme['q-text-secondary']} />
          </Button>
        ) : null}
      </View>
      {props.description ? (
        <Text size={12} color={theme['q-text-secondary']} style={styles.description}>
          {props.description}
        </Text>
      ) : null}
      {props.secondaryDescription ? (
        <Text accessibilityLiveRegion="polite" size={12} color={theme['q-text-secondary']} style={styles.description}>
          {props.secondaryDescription}
        </Text>
      ) : null}
    </View>
  )
})

const styles = createStyle({
  container: {
    marginHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
  },
  insideSubTitle: {
    marginHorizontal: 0,
  },
  wrapper: {
    marginHorizontal: 16,
  },
  wrapperInsideSubTitle: {
    marginHorizontal: 0,
  },
  rowContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  row: {
    flex: 1,
    minHeight: 52,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  label: { flex: 1, lineHeight: 20, fontWeight: '500' },
  help: { width: 38, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  description: {
    marginTop: -2,
    paddingBottom: 12,
    lineHeight: 19,
  },
})
