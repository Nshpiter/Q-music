// 仅调整酷我官网的桌面登录框，不操作协议、验证码或第三方授权按钮。
export const KW_LOGIN_SCRIPT = `(function(){
  if (location.origin !== 'https://www.kuwo.cn' || location.pathname !== '/' || window.__qmusicKwLogin) return;
  window.__qmusicKwLogin = true;
  var viewport = document.querySelector('meta[name="viewport"]');
  if (!viewport) {
    viewport = document.createElement('meta');
    viewport.name = 'viewport';
    document.head.appendChild(viewport);
  }
  viewport.content = 'width=device-width,initial-scale=1';
  var style = document.createElement('style');
  style.textContent = 'html,body{min-width:0!important;overflow-x:hidden!important}' +
    '.reg_login{position:fixed!important;inset:0!important;width:100%!important;height:100%!important;min-width:0!important;overflow:auto!important}' +
    '.reg_login .inner{position:absolute!important;right:auto!important;bottom:auto!important;margin:0!important;transform-origin:0 0!important}';
  document.head.appendChild(style);
  function visible(el) {
    if (!el || !el.getClientRects().length) return false;
    var css = window.getComputedStyle(el);
    return css.visibility !== 'hidden' && css.opacity !== '0';
  }
  function fit() {
    var panel = document.querySelector('.reg_login .inner');
    if (!visible(panel)) return;
    // 桌面页面会撑大 WebView 的 innerWidth；软键盘也只会缩小实际可见区域。
    var viewport = window.visualViewport;
    var w = viewport ? viewport.width : document.documentElement.clientWidth || window.innerWidth;
    var h = viewport ? viewport.height : document.documentElement.clientHeight || window.innerHeight;
    var width = Math.max(panel.offsetWidth, panel.scrollWidth);
    var height = Math.max(panel.offsetHeight, panel.scrollHeight);
    if (!width || !height || w <= 24 || h <= 24) return;
    // 软键盘弹出或横屏时允许纵向滚动，避免把整个表单缩得无法操作。
    var scale = Math.min(1, (w - 24) / width, Math.max(0.75, (h - 24) / height));
    panel.style.setProperty('left', Math.max(12, (w - width * scale) / 2) + 'px', 'important');
    panel.style.setProperty('top', Math.max(12, (h - height * scale) / 2) + 'px', 'important');
    panel.style.setProperty('transform', 'scale(' + scale + ')', 'important');
  }
  var tries = 0;
  var interacted = false;
  var timer = setInterval(function() {
    var modal = document.querySelector('.reg_login');
    var panel = document.querySelector('.reg_login .inner');
    if (visible(modal) && visible(panel)) {
      clearInterval(timer);
      fit();
      window.addEventListener('resize', fit);
      if (window.visualViewport) window.visualViewport.addEventListener('resize', fit);
      if (window.ResizeObserver) new window.ResizeObserver(fit).observe(panel);
      return;
    }
    if (++tries >= 40) { clearInterval(timer); return; }
    // 首屏可能只有占位节点，等网站绑定点击事件后再试。用户操作优先。
    var button = document.querySelector('.reg_text');
    if (!interacted && tries <= 9 && tries % 4 === 1 && !visible(modal) && visible(button)) button.click();
  }, 250);
  document.addEventListener('click', function(event) {
    if (event.isTrusted) interacted = true;
  }, true);
})(); true;`
