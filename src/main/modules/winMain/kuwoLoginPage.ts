import type { BrowserWindow, Cookie, WebContents } from 'electron'
import { isKuwoLoginCallback, upgradeAccountLoginNavigation } from './accountLoginNavigation'
import type { MusicAccountConnectionState } from './musicAccount'

// 酷我首页有时忽略 login=open。仅展开登录面板，不勾选协议或发起授权。
const openLoginPanel = `(() => {
  if (location.origin !== 'https://www.kuwo.cn' || location.pathname !== '/' || location.search !== '?login=open') return
  let tries = 0
  const timer = setInterval(() => {
    const button = document.querySelector('.reg_text')
    if (document.querySelector('.reg_login') || ++tries >= 24) return clearInterval(timer)
    if (!button || !/^登录(?:\\s*\\/\\s*注册)?$/.test(button.textContent.trim())) return
    clearInterval(timer)
    button.click()
  }, 250)
})()`

export const watchKuwoLogin = (window: BrowserWindow, title: string) => {
  let startedAt = 0
  let retryAt = 0
  let callbackStarted = false
  const status = (message: string) => {
    if (!window.isDestroyed()) window.setTitle(message ? `${title} · ${message}` : title)
  }
  const waiting = () => {
    startedAt = Date.now()
    retryAt = 0
    status('正在核对官网登录状态…')
  }
  const observe = (contents: WebContents) => {
    const checkUrl = (_: Electron.Event, url: string) => {
      if (!isKuwoLoginCallback(upgradeAccountLoginNavigation('kw', url))) return
      callbackStarted = true
      waiting()
    }
    contents.on('did-start-navigation', checkUrl)
    contents.on('will-navigate', checkUrl)
    contents.on('will-redirect', checkUrl)
    contents.on('did-fail-load', (_, code, _description, url) => {
      if (code == -3 || !isKuwoLoginCallback(url)) return
      startedAt = 0
      status('授权回调加载失败，请重新登录')
    })
  }
  window.on('page-title-updated', event => { event.preventDefault() })
  window.webContents.on('dom-ready', () => {
    if (window.webContents.getURL() == 'https://www.kuwo.cn/?login=open') {
      void window.webContents.executeJavaScript(openLoginPanel).catch(() => {})
    }
  })
  observe(window.webContents)
  return {
    get callbackStarted() { return callbackStarted },
    observe,
    canCheck: (cookie?: Cookie) => {
      if (cookie && /(^|\.)kuwo\.cn$/i.test(cookie.domain ?? '') && ['userid', 'uid', 't3', 'sid', 'websid'].includes(cookie.name) &&
          cookie.value?.trim() && cookie.value.trim() != '0') waiting()
      return Date.now() >= retryAt
    },
    report: (state: MusicAccountConnectionState) => {
      if (state == 'unavailable' || state == 'expired') {
        retryAt = Date.now() + 6000
        status(state == 'unavailable' ? '歌单服务暂时无法验证，稍后自动重试' : '登录已失效，请重新登录')
      } else if (startedAt && Date.now() - startedAt >= 6000) {
        status('未收到有效登录信息，请在官网重新登录')
      }
    },
  }
}
