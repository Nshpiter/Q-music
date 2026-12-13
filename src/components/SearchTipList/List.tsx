import { FlatList, type FlatListProps } from 'react-native'

export type ListProps<T> = Pick<FlatListProps<T>,
| 'renderItem'
| 'maxToRenderPerBatch'
| 'windowSize'
| 'initialNumToRender'
| 'keyExtractor'
| 'getItemLayout'
| 'keyboardShouldPersistTaps'
>

export default function List<T>({ data, ...props }: ListProps<T> & { data: T[] }) {
  return <FlatList style={{ flexGrow: 0 }} keyboardShouldPersistTaps="always" {...props} data={data} />
}
