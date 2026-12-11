import { useCallback, useEffect, useRef } from 'react'

type Listener = (locked: boolean) => void

let lockCount = 0
const listeners = new Set<Listener>()

const notify = () => {
  const locked = lockCount > 0
  for (const listener of listeners) listener(locked)
}

export const subscribeHomePagerLock = (listener: Listener) => {
  listeners.add(listener)
  listener(lockCount > 0)
  return () => {
    listeners.delete(listener)
  }
}

export const acquireHomePagerLock = () => {
  let released = false
  const prevLocked = lockCount > 0
  lockCount++
  if (!prevLocked) notify()
  // 兜底自动释放：防止系统手势打断导致未收到 onTouchCancel 而长期锁死主页横滑
  const safetyTimer = setTimeout(() => {
    release()
  }, 1500)
  const release = () => {
    if (released) return
    released = true
    clearTimeout(safetyTimer)
    lockCount = Math.max(0, lockCount - 1)
    if (lockCount == 0) notify()
  }
  return release
}

export const isHomePagerLocked = () => lockCount > 0

export const useHorizontalCarouselProps = () => {
  const releaseRef = useRef<(() => void) | null>(null)
  const releaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearReleaseTimer = useCallback(() => {
    if (releaseTimerRef.current) {
      clearTimeout(releaseTimerRef.current)
      releaseTimerRef.current = null
    }
  }, [])

  const lock = useCallback(() => {
    clearReleaseTimer()
    if (!releaseRef.current) {
      releaseRef.current = acquireHomePagerLock()
    }
  }, [clearReleaseTimer])

  const unlock = useCallback((delayMs = 0) => {
    clearReleaseTimer()
    if (delayMs > 0) {
      releaseTimerRef.current = setTimeout(() => {
        releaseTimerRef.current = null
        releaseRef.current?.()
        releaseRef.current = null
      }, delayMs)
      return
    }
    releaseRef.current?.()
    releaseRef.current = null
  }, [clearReleaseTimer])

  useEffect(() => () => {
    clearReleaseTimer()
    releaseRef.current?.()
    releaseRef.current = null
  }, [clearReleaseTimer])

  return {
    nestedScrollEnabled: true,
    directionalLockEnabled: true,
    overScrollMode: 'never' as const,
    onTouchStart: lock,
    onScrollBeginDrag: lock,
    onTouchEnd: () => { unlock(120) },
    onTouchCancel: () => { unlock(0) },
    onScrollEndDrag: () => { unlock(80) },
    onMomentumScrollEnd: () => { unlock(0) },
  }
}
