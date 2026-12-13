import { StyleSheet, View } from 'react-native'

import { createStyle } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import Text from '@/components/common/Text'


interface Props {
  // 与页面标题重复时可省略，避免“页面名 + 同名卡片标题”的冗余层级
  title?: string
  description?: string
  children: React.ReactNode | React.ReactNode[]
}

export default ({ title, description, children }: Props) => {
  const theme = useTheme()

  // 分组标题放在卡片外侧，卡片只承载设置项，层级更清楚
  return (
    <View style={styles.container}>
      {title ? <Text style={styles.title} color={theme['q-text-secondary']} size={13}>{title}</Text> : null}
      {description ? <Text style={styles.description} color={theme['q-text-secondary']} size={12}>{description}</Text> : null}
      <View
        style={{
          ...styles.card,
          backgroundColor: theme['q-surface-raised'],
          borderColor: theme['q-outline'],
        }}
      >
        {/* 负边距让最后一行的分隔线落到卡片圆角外被裁掉，卡片底部不再多出一条线 */}
        <View style={styles.content}>{children}</View>
      </View>
    </View>
  )
}


const styles = createStyle({
  container: {
    marginBottom: 22,
  },
  title: {
    fontWeight: '600',
    letterSpacing: 0.3,
    paddingHorizontal: 6,
    marginBottom: 8,
  },
  description: {
    paddingHorizontal: 6,
    marginTop: -4,
    marginBottom: 10,
    lineHeight: 17,
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 20,
    paddingTop: 4,
    overflow: 'hidden',
  },
  content: {
    marginBottom: -1,
  },
})
