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
        <Text style={styles.title} color={theme['q-text-secondary']} size={12.5}>{title}</Text>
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
  title: {
    marginBottom: 10,
    fontWeight: '700',
    letterSpacing: 0.2,
    lineHeight: 18,
  },
})
