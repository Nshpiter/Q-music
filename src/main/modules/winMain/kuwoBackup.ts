import { session } from 'electron'
import { kuwoAccountFields } from '@common/utils/cloudSnapshot'
import { KUWO_PARTITION, parseKuwoSession, readKuwoCookies } from './kuwoAccount'

const url = 'https://nplserver.kuwo.cn/pl.svc'

export const exportKuwoAccount = async() => {
  const cookies = await readKuwoCookies()
  if (parseKuwoSession(cookies)) return cookies
}

export const restoreKuwoAccount = async(data: Record<string, string>) => {
  const expected = parseKuwoSession(data)
  if (!expected) throw new Error('login_required')
  const store = session.fromPartition(KUWO_PARTITION).cookies
  const previous = (await store.get({ url })).filter(cookie => kuwoAccountFields.includes(cookie.name))
  const clear = async() => {
    for (const cookie of await store.get({ url })) {
      if (kuwoAccountFields.includes(cookie.name)) await store.remove(url, cookie.name)
    }
  }
  try {
    await clear()
    if (Object.keys(await readKuwoCookies()).length) throw new Error('credential_storage')
    for (const [name, value] of Object.entries(data)) {
      await store.set({ url, name, value, path: '/', secure: true, httpOnly: true, expirationDate: Date.now() / 1000 + 30 * 86400 })
    }
    const saved = await readKuwoCookies()
    if (parseKuwoSession(saved)?.uid !== expected.uid || Object.keys(saved).length !== Object.keys(data).length ||
      Object.keys(data).some(key => saved[key] !== data[key])) throw new Error('credential_storage')
    await store.flushStore()
  } catch (error) {
    // 保留原 Cookie 的域和过期时间，避免恢复失败后旧账号也无法使用。
    await clear()
    for (const { name, value, path, domain, hostOnly, secure, httpOnly, sameSite, expirationDate } of previous) {
      await store.set({ url, name, value, path, domain: hostOnly ? undefined : domain, secure, httpOnly, sameSite, expirationDate })
    }
    await store.flushStore()
    throw error
  }
}
