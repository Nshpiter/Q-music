import { useEffect, useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import Button from '@/components/common/Button'
import Text from '@/components/common/Text'
import Image from '@/components/common/Image'
import Skeleton from '@/components/common/Skeleton'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { getPopularArtists } from '@/core/popularArtists'
import { useHorizontalCarouselProps } from '@/core/homePagerLock'
import type { PopularArtist } from '@/utils/popularArtists'

export default ({ onSearch }: { onSearch: (keyword: string) => void }) => {
  const theme = useTheme()
  const t = useI18n()
  const carouselProps = useHorizontalCarouselProps()
  const [artists, setArtists] = useState<PopularArtist[]>([])
  const [loading, setLoading] = useState(true)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    setLoading(true)
    void getPopularArtists().then(list => { if (active) setArtists(list) }).catch(() => {}).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [retry])

  return (
    <View style={styles.section}>
      <View style={styles.heading}>
        <Text size={18} style={styles.title} color={theme['q-text-primary']}>{t('home_hot_artists')}</Text>
        <Text size={12} color={theme['q-text-secondary']} numberOfLines={1}>{t('home_hot_artists_source')}</Text>
      </View>
      {artists.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.carousel} decelerationRate="normal" {...carouselProps}>
          {artists.map(artist => (
            <Button
              key={artist.id}
              pressScale={0.96}
              onPress={() => { onSearch(artist.name) }}
              style={[
                styles.card,
                {
                  backgroundColor: theme['q-surface-raised'],
                  borderColor: theme['q-outline'],
                },
              ]}
            >
              <View style={[styles.avatarWrap, { borderColor: theme['q-outline'], backgroundColor: theme['q-surface-tint'] }]}>
                <Image url={artist.picture} style={styles.avatar} />
              </View>
              <Text size={12} style={styles.name} color={theme['q-text-primary']} numberOfLines={1}>{artist.name}</Text>
            </Button>
          ))}
        </ScrollView>
      ) : loading ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.carousel}>
          {[0, 1, 2, 3, 4].map(index => (
            <View key={index} style={[styles.card, { backgroundColor: theme['q-surface-raised'], borderColor: theme['q-outline'] }]}>
              <Skeleton width={68} height={68} radius={34} />
              <Skeleton width={52} height={11} />
            </View>
          ))}
        </ScrollView>
      ) : (
        <Button
          onPress={() => { setRetry(value => value + 1) }}
          style={[styles.retry, { backgroundColor: theme['q-surface-tint'] }]}
        >
          <Text size={12} style={styles.title} color={theme['q-accent-text']}>{t('discovery_failed')} · {t('list_retry')}</Text>
        </Button>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  section: {
    gap: 12,
  },
  heading: {
    gap: 2,
  },
  title: {
    fontWeight: '700',
  },
  carousel: {
    gap: 10,
    paddingBottom: 6,
  },
  card: {
    width: 96,
    paddingVertical: 11,
    paddingHorizontal: 8,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    gap: 8,
  },
  avatarWrap: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  avatar: {
    width: 68,
    height: 68,
  },
  name: {
    fontWeight: '600',
    textAlign: 'center',
  },
  retry: {
    minHeight: 40,
    alignSelf: 'flex-start',
    justifyContent: 'center',
    borderRadius: 20,
    paddingHorizontal: 16,
  },
})
