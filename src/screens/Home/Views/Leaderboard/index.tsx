import Vertical from './Vertical'
import Horizontal from './Horizontal'
import useAdaptiveLayout from '@/utils/hooks/useAdaptiveLayout'
// import { AppColors } from '@/theme'

export default ({ active = true }: { active?: boolean }) => {
  const { splitLibrary } = useAdaptiveLayout()
  return splitLibrary ? <Horizontal /> : <Vertical active={active} />
}
