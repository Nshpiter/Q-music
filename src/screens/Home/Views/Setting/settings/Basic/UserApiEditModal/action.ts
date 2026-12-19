import { importUserApis } from '@/core/userApi'
import { USER_API_SOURCE_FILE_EXT_RXP } from '@/config/constant'
import { readFile, stat } from '@/utils/fs'
import { toast } from '@/utils/tools'
import { type UserApiImportEntry } from '@/utils/userApiImport'

const importScripts = async(entries: UserApiImportEntry[], unreadable = 0) => {
  const t = global.i18n.t.bind(global.i18n)
  try {
    const result = await importUserApis(entries)
    const failed = result.failed + unreadable
    if (result.added + result.updated + result.skipped + failed === 1) {
      if (failed) toast(t('user_api_import_failed_tip', { message: result.firstError ?? t('user_api_read_failed') }), 'long')
      else if (result.skipped) toast(t('user_api_import_unchanged'))
      else toast(t(result.updated ? 'user_api_status_updated' : 'user_api_import_success_tip'))
      return
    }
    toast(t('user_api_import_summary', { ...result, failed }), 'long')
  } catch {
    toast(t('user_api_import_failed_tip', { message: t('user_api_read_failed') }), 'long')
  }
}

export const handleImportScript = async(script: string, sourceUrl?: string) => importScripts([{ script, sourceUrl }])

export const handleImportLocalFiles = async(paths: string[]) => {
  if (!paths.length) return
  const entries: UserApiImportEntry[] = []
  for (const path of paths) {
    try {
      // 系统选择器返回的 content URI 不一定包含扩展名，按文档原名检查，避免复制同名文件。
      const info = await stat(path)
      if (!info || info.size > 9_000_000 || !USER_API_SOURCE_FILE_EXT_RXP.some(ext => info.name.toLowerCase().endsWith('.' + ext))) continue
      const script = await readFile(path)
      if (script && script.length <= 9_000_000) entries.push({ script })
    } catch {
      // 单个文件失效不影响本批其他文件。
    }
  }
  await importScripts(entries, paths.length - entries.length)
}

