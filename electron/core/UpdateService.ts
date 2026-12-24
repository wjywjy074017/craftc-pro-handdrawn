import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { app, net, shell } from 'electron'
import type { UpdateState } from '../../shared/types'
import {
  UPDATE_HELPER_SPAWN_OPTIONS,
  UPDATE_PAGES_BASE,
  UPDATE_REPO,
} from './updater'
import { UpdateClient } from './UpdateClient'

export interface UpdateServiceOptions {
  emit: (state: UpdateState) => void
  onQuit: () => void
  manifestUrls?: string[]
  apiUrl?: string
  mirrorPrefixes?: string[]
  releasePagePrefixes?: string[]
  userAgentProduct?: string
  defaultAppExeName?: string
}

const DEFAULT_RELEASE_PAGE_PREFIXES = [
  `https://github.com/${UPDATE_REPO}/releases/`,
  `${UPDATE_PAGES_BASE}/`,
]

const HELPER_READY_TIMEOUT_MS = 15000
const HELPER_READY_POLL_MS = 40

/**
 * 等待启动器用 Start-Process 拉起真正的安装助手并写入 PID。
 * 必须确认独立进程已经创建后再 app.quit()，否则主进程退出会连同启动器一起被终止。
 */
async function waitForHelperReady(readyPath: string): Promise<void> {
  const deadline = Date.now() + HELPER_READY_TIMEOUT_MS
  while (Date.now() < deadline) {
    let content = ''
    try {
      content = readFileSync(readyPath, 'utf8').trim()
    } catch {
      content = ''
    }
    if (content.startsWith('error:')) {
      const detail = content.slice('error:'.length).trim()
      throw new Error(
        `无法启动更新安装脚本${detail ? `：${detail}` : '，请稍后重试。'}`,
      )
    }
    if (/^\d+$/u.test(content)) return
    await new Promise((resolve) => setTimeout(resolve, HELPER_READY_POLL_MS))
  }
  throw new Error('启动更新安装脚本超时，请稍后重试。')
}

export class UpdateService {
  private readonly client: UpdateClient
  private readonly releasePagePrefixes: string[]

  constructor(currentVersion: string, options: UpdateServiceOptions) {
    const appExe = app.getPath('exe')
    this.releasePagePrefixes =
      options.releasePagePrefixes ?? DEFAULT_RELEASE_PAGE_PREFIXES
    this.client = new UpdateClient({
      currentVersion,
      updatesDir: path.join(app.getPath('userData'), 'updates'),
      fetchImpl: ((input: string | URL | Request, init?: RequestInit) =>
        net.fetch(String(input), init as never)) as unknown as typeof fetch,
      platform: process.platform,
      arch: process.arch,
      appExe,
      installDir: path.dirname(appExe),
      ownerPid: process.pid,
      emit: options.emit,
      onQuit: options.onQuit,
      manifestUrls: options.manifestUrls,
      apiUrl: options.apiUrl,
      mirrorPrefixes: options.mirrorPrefixes,
      userAgentProduct: options.userAgentProduct,
      defaultAppExeName: options.defaultAppExeName,
      launchScript: ({ scriptPath, readyPath }) => {
        const helper = spawn(
          'powershell.exe',
          [
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-WindowStyle',
            'Hidden',
            '-File',
            scriptPath,
          ],
          UPDATE_HELPER_SPAWN_OPTIONS,
        )
        if (!helper.pid) {
          throw new Error('无法启动更新安装脚本，请稍后重试。')
        }
        helper.unref()
        return waitForHelperReady(readyPath)
      },
    })
  }

  getState(): UpdateState {
    return this.client.getState()
  }

  check(manual = false): Promise<UpdateState> {
    return this.client.check(manual)
  }

  download(): Promise<UpdateState> {
    return this.client.download()
  }

  cancelDownload(): Promise<UpdateState> {
    return this.client.cancelDownload()
  }

  install(): Promise<UpdateState> {
    return this.client.install()
  }

  dispose(): void {
    this.client.dispose()
  }

  private isAllowedReleaseUrl(url: string): boolean {
    try {
      const parsed = new URL(url)
      if (
        parsed.protocol !== 'https:' ||
        parsed.username ||
        parsed.password
      ) {
        return false
      }
      return this.releasePagePrefixes.some((prefix) => {
        const allowed = new URL(prefix)
        if (parsed.origin !== allowed.origin) return false
        const basePath = allowed.pathname.replace(/\/+$/u, '')
        return (
          parsed.pathname === basePath ||
          parsed.pathname.startsWith(`${basePath}/`)
        )
      })
    } catch {
      return false
    }
  }

  async openReleasePage(url: string): Promise<void> {
    if (!this.isAllowedReleaseUrl(url)) {
      throw new Error('仅支持打开官方发布页面。')
    }
    await shell.openExternal(url)
  }
}
