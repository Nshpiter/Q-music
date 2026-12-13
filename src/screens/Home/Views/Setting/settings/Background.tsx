import Section from '../components/Section'
import BackgroundPlayback from './Player/BackgroundPlayback'
import IsShowNotificationImage from './Player/IsShowNotificationImage'
import IsHandleAudioFocus from './Player/IsHandleAudioFocus'
import IsEnableAudioOffload from './Player/IsEnableAudioOffload'

export default () => {
  return <Section><BackgroundPlayback /><IsShowNotificationImage /><IsHandleAudioFocus /><IsEnableAudioOffload /></Section>
}
