// 保留原文标签供播放器精确配对。两位小数表示百分之一秒，三位表示毫秒。
const timedRows = value => (value || '').split(/\r?\n/).flatMap(line => {
  const match = /^((?:\[\d+:\d+(?:[.:]\d{1,3})?\])+)(.*)$/.exec(line.trim())
  if (!match || !match[2].trim()) return []
  const text = match[2].trim()
  return Array.from(match[1].matchAll(/\[(\d+):(\d+)(?:[.:](\d{1,3}))?\]/g), tag => ({
    tag: tag[0],
    time: Number(tag[1]) * 60000 + Number(tag[2]) * 1000 + Number((tag[3] || '').padEnd(3, '0')),
    text,
  }))
})

const comparable = text => text.normalize('NFKC').replace(/[\s.,?!:;，。！？、：；"'“”‘’…]/g, '').toLowerCase()

// 只检查带时间的正文，避免歌名、制作人员或 LRC 标签触发中文歌补译。
export const needsTranslation = lyric => timedRows(lyric).some(({ text }) =>
  !/[:：]|\s[-–—]\s/.test(text) && /[a-z]{3,}|[\u3040-\u30ff\uac00-\ud7af]/i.test(text),
)

const alignRows = (lyric, extras, translation) => {
  const rows = timedRows(lyric)
  const exact = new Map(rows.map(row => [row.time, row]))
  const matches = new Map()
  for (const extra of extras) {
    const aligned = new Map()
    for (const row of timedRows(extra)) {
      let target = exact.get(row.time)
      if (!target) {
        // 遇到连唱、对唱时只接受唯一的邻近行。
        const near = rows.filter(other => Math.abs(other.time - row.time) <= 120)
        if (near.length !== 1) continue
        target = near[0]
      }
      if (matches.has(target.time) || (translation && comparable(row.text) === comparable(target.text))) continue
      const distance = Math.abs(target.time - row.time)
      const previous = aligned.get(target.time)
      if (!previous || distance < previous.distance) aligned.set(target.time, { distance, text: row.text })
    }
    for (const [time, row] of aligned) matches.set(time, row.text)
  }
  return Array.from(exact.values()).filter(row => matches.has(row.time))
    .map(row => row.tag + matches.get(row.time)).join('\n')
}

export const alignLyricExtras = (lyric, ...extras) => alignRows(lyric, extras, false)
export const alignTranslation = (lyric, ...extras) => alignRows(lyric, extras, true)
