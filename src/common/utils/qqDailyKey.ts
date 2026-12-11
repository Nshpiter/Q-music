export const QQ_DAILY_KEY_PATTERN = /\bqmk-[A-Za-z0-9_-]{12,1024}\b/

export const extractQQDailyApiKey = (value: unknown): string => {
  if (typeof value !== 'string' || !value) return ''
  return value.match(QQ_DAILY_KEY_PATTERN)?.[0] ?? ''
}

export const maskQQDailyApiKey = (apiKey: string): string => {
  const clean = extractQQDailyApiKey(apiKey)
  if (!clean) return ''
  if (clean.length <= 10) return `${clean.slice(0, 4)}••••`
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`
}

// 注入到 QQ 音乐官方 Skills 授权页的轻量多通道捕获脚本：
// 覆盖页面可见文本 / code / input / clipboard.writeText / copy 事件 / fetch / XHR / Storage，
// 即使页面对已生成过的 Key 做了星号隐藏，点一次“复制”或接口返回即可即时自动捕获。
export const QQ_DAILY_CAPTURE_SCRIPT = `(() => {
  const KEY_RE = /\\bqmk-[A-Za-z0-9_-]{12,1024}\\b/;
  const isQQHost = (raw) => {
    try {
      if (!raw || typeof raw !== 'string') return true;
      if (raw.startsWith('/')) return true;
      return /^https:\\/\\/(?:[a-z0-9-]+\\.)*qq\\.com(?::443)?(?:[/?#]|$)/i.test(raw);
    } catch {
      return false;
    }
  };
  const record = (raw) => {
    if (typeof raw !== 'string' || !raw) return '';
    const found = raw.match(KEY_RE)?.[0] || '';
    if (found) window.__qmusicCapturedDailyKey = found;
    return found;
  };
  if (window.__qmusicDailyKeyHooksInstalled) {
    return window.__qmusicCapturedDailyKey || '';
  }
  window.__qmusicDailyKeyHooksInstalled = true;

  try {
    if (navigator?.clipboard && typeof navigator.clipboard.writeText === 'function') {
      const origWriteText = navigator.clipboard.writeText.bind(navigator.clipboard);
      navigator.clipboard.writeText = function(text) {
        record(String(text || ''));
        return origWriteText(text);
      };
    }
  } catch {}

  try {
    document.addEventListener('copy', (event) => {
      try {
        const clip = event?.clipboardData?.getData?.('text/plain') || '';
        if (record(clip)) return;
        const sel = typeof window.getSelection === 'function' ? String(window.getSelection() || '') : '';
        record(sel);
      } catch {}
    }, true);
  } catch {}

  try {
    if (typeof document.execCommand === 'function') {
      const origExec = document.execCommand.bind(document);
      document.execCommand = function(cmd, showUI, value) {
        if (String(cmd || '').toLowerCase() === 'copy') {
          try {
            const sel = typeof window.getSelection === 'function' ? String(window.getSelection() || '') : '';
            record(sel);
          } catch {}
        }
        return origExec(cmd, showUI, value);
      };
    }
  } catch {}

  try {
    if (typeof window.fetch === 'function') {
      const origFetch = window.fetch.bind(window);
      window.fetch = function(input, init) {
        try {
          const auth = init?.headers && typeof init.headers === 'object'
            ? (typeof init.headers.get === 'function' ? init.headers.get('Authorization') : (init.headers.Authorization || init.headers.authorization))
            : '';
          if (auth) record(String(auth));
        } catch {}
        const reqUrl = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : '');
        const promise = origFetch(input, init);
        if (isQQHost(reqUrl) && promise && typeof promise.then === 'function') {
          promise.then(res => {
            if (!res || typeof res.clone !== 'function') return;
            return res.clone().text().then(text => { record(text); }).catch(() => {});
          }).catch(() => {});
        }
        return promise;
      };
    }
  } catch {}

  try {
    if (typeof XMLHttpRequest !== 'undefined' && XMLHttpRequest.prototype) {
      const origOpen = XMLHttpRequest.prototype.open;
      const origSend = XMLHttpRequest.prototype.send;
      const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
      XMLHttpRequest.prototype.open = function(method, url) {
        this.__qmusicUrl = typeof url === 'string' ? url : '';
        return origOpen.apply(this, arguments);
      };
      XMLHttpRequest.prototype.setRequestHeader = function(name, value) {
        if (String(name || '').toLowerCase() === 'authorization') record(String(value || ''));
        return origSetHeader.apply(this, arguments);
      };
      XMLHttpRequest.prototype.send = function() {
        if (typeof this.addEventListener === 'function' && isQQHost(this.__qmusicUrl)) {
          this.addEventListener('load', () => {
            try {
              if (typeof this.responseText === 'string') record(this.responseText);
            } catch {}
          });
        }
        return origSend.apply(this, arguments);
      };
    }
  } catch {}

  return window.__qmusicCapturedDailyKey || '';
})()`

export const QQ_DAILY_DETECT_SCRIPT = `(() => {
  const KEY_RE = /\\bqmk-[A-Za-z0-9_-]{12,1024}\\b/;
  const check = (raw) => typeof raw === 'string' && raw ? (raw.match(KEY_RE)?.[0] || '') : '';
  const captured = check(window.__qmusicCapturedDailyKey);
  if (captured) return captured;
  try {
    const nodes = Array.from(document.querySelectorAll('input, textarea, code, pre, [data-clipboard-text]'));
    const values = [
      document.body?.innerText ?? '',
      ...nodes.map(el => el.value || el.getAttribute?.('data-clipboard-text') || el.textContent || ''),
    ];
    const fromDom = check(values.join('\\n'));
    if (fromDom) return fromDom;
  } catch {}
  try {
    for (const store of [window.localStorage, window.sessionStorage]) {
      if (!store) continue;
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        const found = check(k ? store.getItem(k) : '');
        if (found) return found;
      }
    }
  } catch {}
  return '';
})()`
