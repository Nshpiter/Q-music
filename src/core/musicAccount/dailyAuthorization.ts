export const QQ_DAILY_PAGE = 'https://y.qq.com/n/ryqq_v2/qqmusic_skills'
// QQ 音乐对移动 UA 返回 App 下载页，API Key 只在桌面版 Skills 页面提供。
export const QQ_DAILY_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
export const QQ_DAILY_KEY_PATTERN = /\bqmk-[A-Za-z0-9_-]{12,1024}\b/
export const extractQQDailyKey = (value: string): string => value.match(QQ_DAILY_KEY_PATTERN)?.[0] ?? ''
// 只接收 QQ 音乐页面发来的凭证；授权页使用独立 WebView，不修改已有登录链路。
export const isQQDailyOrigin = (url: string) => /^https:\/\/(?:y|a)\.qq\.com(?::443)?(?:[/?#]|$)/i.test(url) && !/[\s\\]/.test(url)
export const QQ_DAILY_BRIDGE = `(() => {
  if (!/^https:\\/\\/(?:y|a)\\.qq\\.com(?::443)?(?:[/?#]|$)/i.test(location.href)) return;
  if (window.__qmusicDailyTimer) return;
  let previous = '';
  const submitFromText = (raw) => {
    if (typeof raw !== 'string' || !raw) return false;
    const key = raw.match(/\\bqmk-[A-Za-z0-9_-]{12,1024}\\b/)?.[0];
    if (!key || previous === key) return false;
    previous = key;
    try {
      window.ReactNativeWebView?.postMessage(JSON.stringify({ type: 'qq-daily-key', key }));
    } catch {}
    return true;
  };
  const inspect = () => {
    try {
      const nodes = typeof document.querySelectorAll === 'function'
        ? Array.from(document.querySelectorAll('input,textarea,code,pre'))
        : [];
      const values = [
        document.body?.innerText || '',
        ...nodes.map(element => (element && (element.value || element.textContent)) || ''),
      ];
      submitFromText(values.join('\\n'));
    } catch {}
  };
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function' && !navigator.clipboard.__qmusicHooked) {
      const origWriteText = navigator.clipboard.writeText.bind(navigator.clipboard);
      navigator.clipboard.writeText = function(text) {
        submitFromText(String(text || ''));
        return origWriteText(text);
      };
      navigator.clipboard.__qmusicHooked = true;
    }
  } catch {}
  try {
    if (typeof document.addEventListener === 'function' && !window.__qmusicCopyHooked) {
      document.addEventListener('copy', (event) => {
        try {
          const clip = event?.clipboardData?.getData?.('text/plain') || '';
          if (submitFromText(clip)) return;
          const sel = typeof window.getSelection === 'function' ? String(window.getSelection() || '') : '';
          submitFromText(sel);
        } catch {}
      }, true);
      window.__qmusicCopyHooked = true;
    }
    if (typeof document.execCommand === 'function' && !document.__qmusicExecHooked) {
      const origExec = document.execCommand.bind(document);
      document.execCommand = function(cmd, showUI, value) {
        if (String(cmd || '').toLowerCase() === 'copy') {
          try {
            const sel = typeof window.getSelection === 'function' ? String(window.getSelection() || '') : '';
            submitFromText(sel);
            inspect();
          } catch {}
        }
        return origExec(cmd, showUI, value);
      };
      document.__qmusicExecHooked = true;
    }
  } catch {}
  const isSameQQApi = (input) => {
    try {
      const raw = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : '');
      if (!raw || raw.startsWith('/')) return true;
      return /^https:\\/\\/(?:[a-z0-9-]+\\.)*qq\\.com(?::443)?(?:[/?#]|$)/i.test(raw);
    } catch { return false; }
  };
  try {
    if (typeof window.fetch === 'function' && !window.__qmusicFetchHooked) {
      const origFetch = window.fetch.bind(window);
      window.fetch = function(input, init) {
        const promise = origFetch(input, init);
        if (isSameQQApi(input) && promise && typeof promise.then === 'function') {
          promise.then(res => {
            if (!res || typeof res.clone !== 'function') return;
            return res.clone().text().then(text => { submitFromText(text); }).catch(() => {});
          }).catch(() => {});
        }
        return promise;
      };
      window.__qmusicFetchHooked = true;
    }
  } catch {}
  try {
    if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype && !XMLHttpRequest.prototype.__qmusicHooked) {
      const origOpen = XMLHttpRequest.prototype.open;
      const origSend = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function(method, url) {
        this.__qmusicUrl = typeof url === 'string' ? url : '';
        return origOpen.apply(this, arguments);
      };
      XMLHttpRequest.prototype.send = function() {
        if (typeof this.addEventListener === 'function' && isSameQQApi(this.__qmusicUrl)) {
          this.addEventListener('load', () => {
            try {
              if (typeof this.responseText === 'string') submitFromText(this.responseText);
            } catch {}
          });
        }
        return origSend.apply(this, arguments);
      };
      XMLHttpRequest.prototype.__qmusicHooked = true;
    }
  } catch {}
  window.__qmusicDailyTimer = setInterval(inspect, 1200);
  inspect();
})(); true;`
