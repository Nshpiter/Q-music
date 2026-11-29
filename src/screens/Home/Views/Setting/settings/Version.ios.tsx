import { Linking } from 'react-native'
import { useI18n } from '@/lang'
import Section from '../components/Section'
import SubTitle from '../components/SubTitle'
import Button from '../components/Button'

export default () => {
  const t = useI18n()
  return <Section title={t('setting_version')}>
    <SubTitle title={t('version_label_current_ver') + process.versions.app}>
      <Button onPress={() => { void Linking.openURL('https://github.com/Nshpiter/Q-music/releases') }}>GitHub Releases</Button>
    </SubTitle>
  </Section>
}
