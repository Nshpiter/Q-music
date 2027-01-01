// 无设备的授权路由回归检查：node scripts/verify-music-login.cjs
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const source = fs.readFileSync(path.join(__dirname, '../src/core/musicAccount/login.ts'), 'utf8')
const context = { exports: {} }
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, context)
const { LOGIN_URLS, QQ_CALLBACK, QQ_RETURN, isQQCallback, getQQCallbackUrl, getLoginAppUrl, normalizeLoginNavigation } = context.exports

const entry = new URL(LOGIN_URLS.tx)
assert.equal(entry.hostname, 'graph.qq.com')
assert.equal(entry.searchParams.get('response_type'), 'code')
const redirect = new URL(entry.searchParams.get('redirect_uri'))
assert.equal(redirect.origin, 'https://y.qq.com')
assert.equal(redirect.pathname, '/portal/wx_redirect.html')
assert.equal(redirect.searchParams.get('login_type'), '1')

const target = 'https://ssl.ptlogin2.qq.com/jump?ticket=a%2Bb%3D&u1=https%3A%2F%2Fy.qq.com%2F'
assert.equal(getQQCallbackUrl(QQ_CALLBACK + target), target)
assert.equal(getQQCallbackUrl(QQ_CALLBACK + encodeURIComponent(target)), target)
for (const rejected of [
  'http://y.qq.com/', 'https://qq.com.evil.example/', 'https://evil.example/?qq.com',
  'https://qq.com@evil.example/', 'https://y.qq.com:444/', 'javascript:alert(1)',
  'file:///sdcard/private', 'intent://ptlogin/', '%E0%A4%A',
  'https://qq.com\\@evil.example/', 'https://qq.com\n.evil.example/',
]) assert.equal(getQQCallbackUrl(QQ_CALLBACK + rejected), null, rejected)
assert.equal(getQQCallbackUrl('qmusic://music/play?url=' + target), null)
const netease = 'https://music.163.com/back/qq?code=test%2Bcode&state=xyz'
assert.equal(getQQCallbackUrl(QQ_CALLBACK + encodeURIComponent(netease), 'wy'), netease)
assert.equal(getQQCallbackUrl(QQ_CALLBACK + netease, 'tx'), null)
assert.equal(normalizeLoginNavigation(netease.replace('https:', 'http:'), 'wy'), netease)
assert.equal(getQQCallbackUrl(QQ_CALLBACK + encodeURIComponent(netease.replace('https:', 'http:')), 'wy'), netease)
for (const rejected of ['http://music.163.com.evil.test/back/qq', 'http://music.163.com@evil.test/back/qq', 'http://music.163.com/back/qq-extra', 'http://music.163.com/back/qq\\evil']) {
  assert.equal(normalizeLoginNavigation(rejected, 'wy'), rejected)
}
assert.equal(normalizeLoginNavigation(netease.replace('https:', 'http:'), 'tx'), netease.replace('https:', 'http:'))
for (const rejected of ['https://music.163.com.evil.test/', 'https://music.163.com@evil.test/', 'https://music.163.com:444/', 'http://music.163.com/', 'https://music.163.com\\@evil.test/']) {
  assert.equal(getQQCallbackUrl(QQ_CALLBACK + encodeURIComponent(rejected), 'wy'), null)
}

const login = 'wtloginmqq://ptlogin/qlogin?p=appid%3D716027609%26nonce%3Da%253Db&schemacallback=googlechrome%3A%2F%2F'
const routed = new URL(getLoginAppUrl(login, 'tx'))
assert.equal(routed.searchParams.get('p'), new URL(login).searchParams.get('p'))
assert.equal(routed.searchParams.get('schemacallback'), QQ_CALLBACK)
assert.equal(routed.searchParams.getAll('schemacallback').length, 1)
const qr = new URL(getLoginAppUrl('wtloginmqq://ptlogin/qlogin?qrcode=test%2Bticket&schemacallback=weixin%3A%2F%2F&schemacallback=googlechrome%3A%2F%2F', 'tx'))
assert.equal(qr.searchParams.get('qrcode'), 'test+ticket')
assert.equal(qr.searchParams.get('schemacallback'), QQ_RETURN)
assert.equal(qr.searchParams.getAll('schemacallback').length, 1)
assert.equal(isQQCallback(QQ_RETURN), true)
assert.equal(isQQCallback(QQ_RETURN + '-other'), false)
// 网易云官方页也提供 QQ 登录，应继续走同一套客户端回跳逻辑。
assert.equal(getLoginAppUrl(login, 'wy'), getLoginAppUrl(login, 'tx'))
assert.equal(getLoginAppUrl('orpheus://login', 'tx'), null)
assert.equal(getLoginAppUrl('intent://arbitrary#Intent;end', 'tx'), null)
assert.equal(getLoginAppUrl('wtloginmqq://other/action?p=1', 'tx'), null)
assert.equal(getLoginAppUrl('orpheus://login', 'wy'), 'orpheus://login')
assert.equal(LOGIN_URLS.kw, 'https://www.kuwo.cn/?login=open')
assert.equal(new URL(LOGIN_URLS.kw).pathname, '/')
assert.equal(new URL(LOGIN_URLS.kw).searchParams.get('login'), 'open')
assert.equal(getQQCallbackUrl(QQ_CALLBACK + encodeURIComponent(target), 'kw'), null)
assert.equal(normalizeLoginNavigation('http://i.kuwo.cn/US/platform/qq.jsp?state=x', 'kw'), 'https://i.kuwo.cn/US/platform/qq.jsp?state=x')
assert.equal(normalizeLoginNavigation('http://www.kuwo.cn/callback?state=x', 'kw'), 'https://www.kuwo.cn/callback?state=x')
assert.equal(normalizeLoginNavigation('http://www.kuwo.cn.evil.test/callback', 'kw'), 'http://www.kuwo.cn.evil.test/callback')
const { isKuwoCallbackUrl, isKuwoLoginPage, normalizeKuwoQQAuthUrl } = context.exports
const kuwoAuth = 'https://graph.qq.com/oauth2.0/show?client_id=100243533&redirect_uri=https%3A%2F%2Fi.kuwo.cn%2FUS%2Fplatform%2Fqq.jsp'
const mobileAuth = new URL(normalizeKuwoQQAuthUrl(kuwoAuth + '&state=test%2Bvalue#kept'))
assert.equal(mobileAuth.searchParams.get('response_type'), 'code')
assert.equal(mobileAuth.searchParams.has('scope'), false)
assert.equal(mobileAuth.searchParams.get('state'), 'test+value')
assert.equal(mobileAuth.hash, '#kept')
assert.equal(normalizeKuwoQQAuthUrl(mobileAuth.href), null)
assert.equal(normalizeKuwoQQAuthUrl(kuwoAuth + '&display=mobile&state=kept'), null)
assert.equal(normalizeKuwoQQAuthUrl(kuwoAuth.replace('100243533', '1234')), null)
assert.equal(normalizeKuwoQQAuthUrl(kuwoAuth.replace('i.kuwo.cn', 'i.kuwo.cn.example')), null)
assert.ok(isKuwoCallbackUrl('https://www.kuwo.cn/callback?state=test'))
assert.ok(isKuwoLoginPage('https://www.kuwo.cn/?next=test&login=open'))
for (const url of ['https://www.kuwo.cn/callback-fake', 'https://www.kuwo.cn.evil.test/callback', 'https://www.kuwo.cn@evil.test/callback']) {
  assert.equal(isKuwoCallbackUrl(url), false)
  assert.equal(isKuwoLoginPage(url), false)
}
console.log('PASS: official OAuth entry, callback encoding, origin restrictions, app routing and session preservation')
