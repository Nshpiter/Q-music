<template>
  <div :class="$style.container">
    <SongList
      ref="listRef" :list-info="listInfo" :visible-source="sourceId == 'all'"
      :retryable="listInfo.noItemLabel == $t('list__load_failed')"
      @toggle-page="togglePage" @retry="search(searchText, sourceId, page)"
    />
  </div>
</template>

<script setup lang="ts">
import { watch } from '@common/utils/vueTools'
import { searchText } from '@renderer/store/search/state'
import { useRouter, useRoute } from '@common/utils/vueRouter'
import useList, { type SearchSource } from './useList'
import SongList from '@renderer/views/songList/List/components/SongList.vue'

interface Props {
  sourceId: SearchSource
  page: number
}

const props = defineProps<Props>()
const router = useRouter()
const route = useRoute()

const {
  listRef,
  listInfo,
  search,
} = useList()

watch([searchText, () => props.sourceId, () => props.page], ([text, source, page]) => {
  search(text, source, page)
}, {
  immediate: true,
  flush: 'post',
})

const togglePage = (page: number) => {
  void router.replace({
    path: route.path,
    query: {
      ...route.query,
      page,
    },
  })
  // search(searchText.value, props.sourceId, page)
}


</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';
.container {
  position: absolute;
  inset: 0 0 calc(@height-player - 6px);
  box-sizing: border-box;
  padding-top: 5px;
}

// .list {
//   overflow: hidden;
//   height: 100%;
//   flex: auto;
// }

</style>
