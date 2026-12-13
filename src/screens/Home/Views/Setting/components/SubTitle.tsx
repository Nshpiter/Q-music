import { createContext, memo } from 'react'

import { StyleSheet, View } from 'react-native'
import { createStyle } from '@/utils/tools'
import Text from '@/components/common/Text'
import { useTheme } from '@/store/theme/hook'

export const InsideSubTitleContext = createContext(false)

export default memo(({ title, children }: {
  title: string
  children: React.ReactNode | React.ReactNode[]
}) => {
  const theme = useTheme()

  return (
    <InsideSubTitleContext.Provider value={true}>
      <View style={[styles.container, { borderBottomColor: theme['q-outline'] }]}>
        <Text style={styles.title} color={theme['q-text-primary']} size={14}>{title}</Text>
        {children}
      </View>
    </InsideSubTitleContext.Provider>
  )
})


const styles = createStyle({
  container: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  // 与开关行的标签同级：卡片内只有“设置项名称”一种标题，分组名统一放在卡片外
  title: {
    marginBottom: 10,
    fontWeight: '500',
    lineHeight: 20,
  },
})
