const platformDomain = /(?:^|\.)(?:kugou\.com|kgimg\.com|kuwo\.cn|music\.163\.com|music\.126\.net|qq\.com|gtimg\.(?:cn|com)|migu\.cn|bilibili\.com|hdslb\.com|bilivideo\.com)$/i
const kugouRouters = new Set(['media.store.kugou.com', 'everydayrec.service.kugou.com', 'm.comment.service.kugou.com', 'comment.service.kugou.com'])

// 使用平台已有的 HTTPS 入口，保留包含签名的路径和原始查询串。
export function secureCatalogRequest(url: string): { url: string, router?: string } {
  const parts = /^http:\/\/([\w.-]+)(?::(\d+))?(?=\/|\?|#|$)/i.exec(url)
  if (!parts) return { url }
  const host = parts[1].toLowerCase()
  if (!platformDomain.test(host)) return { url }
  const port = parts[2]
  if (port && port != '80' && !(host == 'jadeite.migu.cn' && port == '7090')) return { url }
  const path = url.slice(parts[0].length)
  if (kugouRouters.has(host)) return { url: 'https://gateway.kugou.com' + path, router: host }
  if (host == 'mobilecdnbj.kugou.com') return { url: 'https://mobiles.kugou.com' + path }
  if (host == 'www2.kugou.kugou.com') return { url: 'https://www2.kugou.com' + path }
  return { url: 'https://' + host + path }
}
