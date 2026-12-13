import { StyleSheet, View } from 'react-native'

/**
 * 播放页控制区的统一列宽：播放控制行和下方操作行都按 5 等分排布，
 * 两行按钮的中心线因此上下对齐。
 */
export const PLAYER_GRID_COLUMNS = 5

export default ({ children }: { children?: React.ReactNode }) => {
  return <View style={styles.slot}>{children}</View>
}

const styles = StyleSheet.create({
  slot: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
