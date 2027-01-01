import tips from './Tips'

let instance
let timer
let prevX = 0
let prevY = 0
let isDraging = false

const showTips = event => {
  if (isDraging || !event.target.isConnected) return
  const target = event.target.closest('[aria-label]:not([ignore-tip])')
  const msg = target?.getAttribute('aria-label')?.trim()
  if (!msg) return
  instance = tips({
    message: msg,
    autoCloseTime: 10000,
    position: {
      top: event.y + 12,
      left: event.x + 8,
    },
  }, {
    beforeClose(closeInstance) {
      if (instance !== closeInstance) return
      instance = null
    },
  })
}

const hideTips = () => {
  clearTimeout(timer)
  instance?.cancel()
}

setTimeout(() => {
  document.body.addEventListener('mousemove', event => {
    if ((event.x == prevX && event.y == prevY) || isDraging) return
    prevX = event.x
    prevY = event.y
    hideTips()
    if (!event.buttons) timer = setTimeout(showTips, 400, event)
  })

  // 列表项可能在按下后被移除或复用，等待中的提示也要一并取消。
  document.addEventListener('pointerdown', hideTips, true)
  document.addEventListener('scroll', hideTips, true)
  document.addEventListener('keydown', hideTips, true)
  document.body.addEventListener('mouseleave', hideTips)
  window.addEventListener('blur', hideTips)
  window.app_event.on('focus', hideTips)
  window.app_event.on('dragStart', () => {
    isDraging = true
    hideTips()
  })
  window.app_event.on('dragEnd', () => {
    isDraging = false
  })
})
