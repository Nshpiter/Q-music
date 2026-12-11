import { StyleSheet, View } from 'react-native'

import { createStyle } from '@/utils/tools'
import { useTheme } from '@/store/theme/hook'
import Text from '@/components/common/Text'


interface Props {
  title: string
  children: React.ReactNode | React.ReactNode[]
}

export default ({ title, children }: Props) => {
  const theme = useTheme()

  return (
    <View style={styles.container}>
      <View
        style={{
          ...styles.card,
          backgroundColor: theme['q-surface-raised'],
          borderColor: theme['q-outline'],
        }}
      >
        <View style={[styles.header, { borderBottomColor: theme['q-outline'] }]}>
          <View style={{ ...styles.titleAccent, backgroundColor: theme['q-accent'] }} />
          <Text
            style={styles.title}
            color={theme['q-text-primary']}
            size={15.5}
          >
            {title}
          </Text>
        </View>
        <View style={styles.content}>
          {children}
        </View>
      </View>
    </View>
  )
}


const styles = createStyle({
  container: {
    marginBottom: 16,
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    paddingBottom: 8,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 46,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  titleAccent: {
    width: 3.5,
    height: 15,
    borderRadius: 2,
    marginRight: 9,
  },
  title: {
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  content: {
    paddingTop: 4,
  },
})
