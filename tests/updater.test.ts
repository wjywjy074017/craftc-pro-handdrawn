import { createHash } from 'node:crypto'
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UpdateClient, type LaunchScriptOptions } from '../electron/core/UpdateClient'
import {
  buildGitHubMirrorUrls,
  compareVersions,
  isNewerVersion,
  normalizeSha256,
  parseChecksum,
  parseManifestPayload,
  parseReleasePayload,
  type GitHubReleasePayload,
  UPDATE_HELPER_SPAWN_OPTIONS,
  UPDATE_MIRROR_PREFIXES,
} from '../electron/core/updater'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'craftc-updater-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

const installerBytes = new TextEncoder().encode('fake-installer')
const installerSha = createHash('sha256').update(installerBytes).digest('hex')
const firstMirrorPrefix = UPDATE_MIRROR_PREFIXES[0]!.endsWith('/')
  ? UPDATE_MIRROR_PREFIXES[0]!
  : `${UPDATE_MIRROR_PREFIXES[0]}/`
const firstMirrorHost = new URL(firstMirrorPrefix).hostname
const directInstallerUrl =
  'https://github.com/wjywjy074017/craftc-pro/releases/download/v0.5.5/CraftC-Pro-0.5.5-Setup-x64.exe'
const mirrorInstallerUrl = `${firstMirrorPrefix}${directInstallerUrl}`

function releasePayload(): GitHubReleasePayload {
  return {
    tag_name: 'v0.5.5',
    name: 'CraftC Pro 0.5.5',
    body: '## 新增\n- 检查更新弹窗',
    html_url: 'https://github.com/wjywjy074017/craftc-pro/releases/tag/v0.5.5',
    published_at: '2026-12-23T08:00:00Z',
    draft: false,
    prerelease: false,
    assets: [
      {
        name: 'CraftC-Pro-0.5.5-Setup-x64.exe',
        browser_download_url: directInstallerUrl,
        size: installerBytes.length,
      },
      {
        name: 'SHA256SUMS.txt',
        browser_download_url:
          'https://github.com/wjywjy074017/craftc-pro/releases/download/v0.5.5/SHA256SUMS.txt',
        size: 120,
      },
    ],
  }
}

function manifestPayload(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    version: '0.5.5',
    tagName: 'v0.5.5',
    name: 'CraftC Pro 0.5.5',
    notes: '## 新增\n- 国内镜像更新',
    publishedAt: '2026-12-23T08:00:00Z',
    htmlUrl: 'https://wjywjy074017.github.io/craftc-pro/',
    githubUrl:
      'https://github.com/wjywjy074017/craftc-pro/releases/tag/v0.5.5',
    installer: {
      name: 'CraftC-Pro-0.5.5-Setup-x64.exe',
      size: installerBytes.length,
      sha256: installerSha,
      urls: [mirrorInstallerUrl, directInstallerUrl],
    },
    checksums: {
      urls: [
        'https://github.com/wjywjy074017/craftc-pro/releases/download/v0.5.5/SHA256SUMS.txt',
      ],
    },
    ...overrides,
  }
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}
describe('updater version helpers', () => {
  it('比较版本并识别更新', () => {
    expect(compareVersions('0.5.5', '0.5.4')).toBe(1)
    expect(compareVersions('0.5.4', '0.5.5')).toBe(-1)
    expect(compareVersions('v0.5.5', '0.5.5')).toBe(0)
    expect(compareVersions('0.5.10', '0.5.9')).toBe(1)
    expect(compareVersions('0.6.0', '0.6.0-beta')).toBe(1)
    expect(isNewerVersion('0.5.4', '0.5.5')).toBe(true)
    expect(isNewerVersion('0.5.5', '0.5.5')).toBe(false)
  })

  it('解析正式发布、资产与校验信息', () => {
    const release = parseReleasePayload(releasePayload(), 'x64')
    expect(release).toMatchObject({
      version: '0.5.5',
      tagName: 'v0.5.5',
      installerName: 'CraftC-Pro-0.5.5-Setup-x64.exe',
      installerSize: installerBytes.length,
      downloadUrl: directInstallerUrl,
    })
    expect(release?.downloadUrls[0]).toBe(mirrorInstallerUrl)
    expect(release?.checksumUrls[0]).toContain(firstMirrorHost)
    expect(release?.notes).toContain('检查更新弹窗')
    expect(
      parseChecksum(
        'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  CraftC-Pro-0.5.5-Setup-x64.exe\r\n',
        'CraftC-Pro-0.5.5-Setup-x64.exe',
      ),
    ).toHaveLength(64)
  })

  it('解析 GitHub Pages 更新清单并拒绝不安全内容', () => {
    const release = parseManifestPayload(manifestPayload(), 'x64')
    expect(release).toMatchObject({
      version: '0.5.5',
      installerName: 'CraftC-Pro-0.5.5-Setup-x64.exe',
      installerSize: installerBytes.length,
      sha256: installerSha,
      htmlUrl: 'https://wjywjy074017.github.io/craftc-pro/',
    })
    expect(release?.downloadUrls[0]).toBe(mirrorInstallerUrl)
    expect(parseManifestPayload(manifestPayload({ schemaVersion: 2 }))).toBeNull()
    expect(
      parseManifestPayload(
        manifestPayload({
          installer: {
            ...manifestPayload().installer,
            urls: ['javascript:alert(1)'],
          },
        }),
      ),
    ).toBeNull()
    expect(
      parseManifestPayload(
        manifestPayload({
          installer: {
            ...manifestPayload().installer,
            name: '../CraftC-Pro-0.5.5-Setup-x64.exe',
          },
        }),
      ),
    ).toBeNull()
    expect(normalizeSha256('not-a-sha')).toBe('')
  })

  it('拒绝草稿、预发布和缺少安装包的发布', () => {
    expect(parseReleasePayload({ ...releasePayload(), draft: true })).toBeNull()
    expect(parseReleasePayload({ ...releasePayload(), prerelease: true })).toBeNull()
    expect(parseReleasePayload({ ...releasePayload(), assets: [] })).toBeNull()
  })

  it('为 GitHub 资源生成镜像候选顺序', () => {
    const urls = buildGitHubMirrorUrls(directInstallerUrl, [
      'https://gh-proxy.com/',
      'https://gh-proxy.org/',
    ])
    expect(urls).toEqual([
      `https://gh-proxy.com/${directInstallerUrl}`,
      `https://gh-proxy.org/${directInstallerUrl}`,
      directInstallerUrl,
    ])
    expect(buildGitHubMirrorUrls('https://example.com/file.exe')).toEqual([
      'https://example.com/file.exe',
    ])
  })
})
describe('UpdateClient', () => {
  it('优先读取 Pages 清单，下载校验并生成安装脚本', async () => {
    const dir = makeTempDir()
    let apiCalls = 0
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/updates/latest.json')) {
        return jsonResponse(manifestPayload())
      }
      if (url.includes('/releases/latest')) {
        apiCalls += 1
        return jsonResponse(releasePayload())
      }
      if (url.endsWith('SHA256SUMS.txt')) {
        return new Response(
          `${installerSha}  CraftC-Pro-0.5.5-Setup-x64.exe\n`,
        )
      }
      if (url.includes('CraftC-Pro-0.5.5-Setup-x64.exe')) {
        return new Response(installerBytes, {
          status: 200,
          headers: { 'content-length': String(installerBytes.length) },
        })
      }
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch
    let launched: LaunchScriptOptions | null = null
    const onQuit = vi.fn()
    const client = new UpdateClient({
      currentVersion: '0.5.4',
      updatesDir: dir,
      fetchImpl,
      arch: 'x64',
      appExe: 'D:\\Apps\\CraftC Pro\\CraftC Pro.exe',
      installDir: 'D:\\Apps\\CraftC Pro',
      ownerPid: 4321,
      launchScript: (options) => {
        launched = options
      },
      onQuit,
    })

    const checked = await client.check(true)
    expect(apiCalls).toBe(0)
    expect(checked.status).toBe('available')
    expect(checked.release?.version).toBe('0.5.5')
    expect(checked.release?.downloadUrls[0]).toBe(mirrorInstallerUrl)
    expect(
      fetchImpl.mock.calls.some(([input]) => String(input).includes('latest.json?t=')),
    ).toBe(true)

    const downloaded = await client.download()
    expect(downloaded.status).toBe('downloaded')
    expect(downloaded.progress).toBe(1)
    expect(downloaded.downloadedBytes).toBe(installerBytes.length)
    expect(
      readFileSync(path.join(dir, 'CraftC-Pro-0.5.5-Setup-x64.exe')),
    ).toEqual(Buffer.from(installerBytes))

    const installing = await client.install()
    expect(installing.status).toBe('installing')
    expect(launched).not.toBeNull()
    expect(launched!.readyPath).toBe(`${launched!.scriptPath}.ready`)
    const scriptBytes = readFileSync(launched!.scriptPath)
    expect([...scriptBytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const script = scriptBytes.toString('utf8')
    expect(script).toContain('Start-Process -FilePath $installer')
    expect(script).toContain("$argLine = '/S /D=' + $installDir")
    expect(script).toContain('Start-Process -FilePath $installer -ArgumentList $argLine')
    expect(script).not.toContain('@(\'/S\'')
    // owner 存活守卫不能写成「Wait-Process 后再 Get-Process」：进程退出瞬间会被误判为仍存活。
    expect(script).toContain('[System.Diagnostics.Process]::GetProcessById(4321)')
    expect(script).toContain('$ownerProc.WaitForExit(45000)')
    expect(script).not.toContain('Get-Process -Id 4321')
    expect(script).not.toContain('Wait-Process')
    // 安装脚本必须显示进度窗、写日志、等待安装进程（不能 -Wait 阻塞界面线程），并在失败时提示
    expect(script).toContain("$version = '0.5.5'")
    expect(script).toContain('Add-Type -AssemblyName System.Windows.Forms')
    expect(script).toContain('ProgressBarStyle]::Marquee')
    expect(script).toContain("'install-update-' + $version + '.log'")
    expect(script).toContain('while ($proc -and $waited -lt 72000)')
    expect(script).not.toContain('-PassThru -Wait')
    expect(script).toContain('$code = -2')
    expect(script).toContain('$code = $proc.ExitCode')
    expect(script).toContain('MessageBox]::Show')
    expect(script).toContain('CraftC Pro 手绘版 更新')
    expect(script).toContain('Start-Process -FilePath $appExe -WorkingDirectory $installDir')
    expect(script).toContain('param([switch]$Launched)')
    expect(script).toContain("$readyPath = $launcherPath + '.ready'")
    expect(script).toContain('Start-Process -FilePath $psExe')
    expect(script).toContain('-Launched')
    // BUG-03：成功判定必须校验安装后版本（exe FileVersion/ProductVersion 或注册表 DisplayVersion），
    // 不能只看 exe 是否存在。
    expect(script).toContain("$productName = 'CraftC Pro 手绘版'")
    expect(script).toContain('$installedVersion')
    expect(script).toContain('$versionMatched')
    expect(script).toContain('FileVersion')
    expect(script).toContain('DisplayVersion')
    expect(script).toContain('version check: target=$version installedVersion=$installedVersion matched=$versionMatched')
    expect(script).toContain('$code -eq 0 -and $installed -and $versionMatched')
    // BUG-04：失败弹窗包含目标/实际版本与日志路径，异常路径也清理 .ready 与 .ps1。
    expect(script).toContain('Show-UpdateFailure')
    expect(script).toContain('目标版本：')
    expect(script).toContain('当前版本：')
    expect(script).toContain('日志：')
    expect(script).toContain('helper error:')
    expect(script).toContain('} finally {')
    expect(script).toContain("Remove-Item -LiteralPath ($scriptPath + '.ready') -Force")
    // 应用未退出（握手超时等）时助手不得继续安装：owner 进程仍存活则中止并清理。
    expect(script).toContain('$ownerStillRunning')
    expect(script).toContain('still running after 90s wait; aborting install (app still alive)')
    expect(script).toContain('aborting install (app still alive)')
    await new Promise((resolve) => setTimeout(resolve, 750))
    expect(onQuit).toHaveBeenCalledTimes(1)
  })

  it('更新助手启动器保持非 detached 并隐藏控制台', () => {
    // Windows 11 + PowerShell 5.1 上 detached: true 会让 powershell.exe 静默退出（码 0）；
    // 普通子进程又会在主进程退出时被 Node/Electron 的 Job 终止，所以脚本必须用
    // Start-Process 重新拉起独立进程（见安装脚本断言），启动器自身只隐藏控制台。
    expect(UPDATE_HELPER_SPAWN_OPTIONS).toEqual({
      detached: false,
      stdio: 'ignore',
      windowsHide: true,
    })
  })

  it('启动器失败时保留旧版并提示错误，不退出应用', async () => {
    const dir = makeTempDir()
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/updates/latest.json')) {
        return jsonResponse(manifestPayload())
      }
      if (url.endsWith('SHA256SUMS.txt')) {
        return new Response(
          `${installerSha}  CraftC-Pro-0.5.5-Setup-x64.exe\n`,
        )
      }
      if (url.includes('CraftC-Pro-0.5.5-Setup-x64.exe')) {
        return new Response(installerBytes, {
          status: 200,
          headers: { 'content-length': String(installerBytes.length) },
        })
      }
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch
    const onQuit = vi.fn()
    const client = new UpdateClient({
      currentVersion: '0.5.4',
      updatesDir: dir,
      fetchImpl,
      arch: 'x64',
      appExe: 'D:\\Apps\\CraftC Pro\\CraftC Pro.exe',
      installDir: 'D:\\Apps\\CraftC Pro',
      ownerPid: 4321,
      launchScript: async () => {
        throw new Error('无法启动更新安装脚本：测试失败')
      },
      onQuit,
    })
    await client.check(true)
    await client.download()
    const state = await client.install()
    expect(state.status).toBe('error')
    expect(state.error).toContain('测试失败')
    await new Promise((resolve) => setTimeout(resolve, 750))
    expect(onQuit).not.toHaveBeenCalled()
  })

  it('GitHub Pages 不可用时回退 GitHub API，并为资产附加镜像', async () => {
    const dir = makeTempDir()
    let apiCalls = 0
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/releases/latest')) {
        apiCalls += 1
        return jsonResponse(releasePayload())
      }
      return new Response('missing', { status: 404 })
    }) as unknown as typeof fetch
    const client = new UpdateClient({
      currentVersion: '0.5.4',
      updatesDir: dir,
      fetchImpl,
      arch: 'x64',
    })
    const result = await client.check(true)
    expect(apiCalls).toBe(1)
    expect(result.status).toBe('available')
    expect(result.release?.downloadUrls[0]).toBe(mirrorInstallerUrl)
    expect(result.release?.checksumUrls[0]).toContain(firstMirrorHost)
  })
  it('国内镜像失败时自动切换下一条线路', async () => {
    const dir = makeTempDir()
    const badMirror = 'https://gh-proxy.com/https://github.com/example/bad.exe'
    const goodMirror = 'https://gh-proxy.org/https://github.com/example/good.exe'
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/updates/latest.json')) {
        return jsonResponse(
          manifestPayload({
            installer: {
              name: 'CraftC-Pro-0.5.5-Setup-x64.exe',
              size: installerBytes.length,
              sha256: installerSha,
              urls: [badMirror, goodMirror],
            },
          }),
        )
      }
      if (url === badMirror) return new Response('unavailable', { status: 503 })
      if (url === goodMirror) return new Response(installerBytes)
      return new Response('missing', { status: 404 })
    }) as unknown as typeof fetch
    const client = new UpdateClient({
      currentVersion: '0.5.4',
      updatesDir: dir,
      fetchImpl,
      arch: 'x64',
    })
    expect((await client.check()).status).toBe('available')
    const downloaded = await client.download()
    expect(downloaded.status).toBe('downloaded')
    expect(
      fetchImpl.mock.calls.filter(([input]) => String(input) === badMirror),
    ).toHaveLength(1)
    expect(
      fetchImpl.mock.calls.filter(([input]) => String(input) === goodMirror),
    ).toHaveLength(1)
  })

  it('镜像内容校验失败时会尝试下一条线路', async () => {
    const dir = makeTempDir()
    const badMirror = 'https://gh-proxy.com/https://github.com/example/corrupt.exe'
    const goodMirror = 'https://gh-proxy.org/https://github.com/example/good.exe'
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/updates/latest.json')) {
        return jsonResponse(
          manifestPayload({
            installer: {
              name: 'CraftC-Pro-0.5.5-Setup-x64.exe',
              size: installerBytes.length,
              sha256: installerSha,
              urls: [badMirror, goodMirror],
            },
          }),
        )
      }
      if (url === badMirror) {
        return new Response(new TextEncoder().encode('bad-content'))
      }
      if (url === goodMirror) return new Response(installerBytes)
      return new Response('missing', { status: 404 })
    }) as unknown as typeof fetch
    const client = new UpdateClient({
      currentVersion: '0.5.4',
      updatesDir: dir,
      fetchImpl,
      arch: 'x64',
    })
    await client.check()
    const downloaded = await client.download()
    expect(downloaded.status).toBe('downloaded')
    expect(downloaded.error).toBe('')
    expect(
      readFileSync(path.join(dir, 'CraftC-Pro-0.5.5-Setup-x64.exe')),
    ).toEqual(Buffer.from(installerBytes))
  })

  it('下载后再次检查直接复用已校验安装包', async () => {
    const dir = makeTempDir()
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/updates/latest.json')) {
        return jsonResponse(manifestPayload())
      }
      if (url.includes('CraftC-Pro-0.5.5-Setup-x64.exe')) {
        return new Response(installerBytes)
      }
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch
    const client = new UpdateClient({
      currentVersion: '0.5.4',
      updatesDir: dir,
      fetchImpl,
      arch: 'x64',
    })
    await client.check()
    expect((await client.download()).status).toBe('downloaded')
    const rechecked = await client.check()
    expect(rechecked.status).toBe('downloaded')
    expect(rechecked.progress).toBe(1)
    expect(
      fetchImpl.mock.calls.filter(([input]) =>
        String(input).includes('CraftC-Pro-0.5.5-Setup-x64.exe'),
      ),
    ).toHaveLength(1)
  })
  it('校验失败时不保留安装包', async () => {
    const dir = makeTempDir()
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/updates/latest.json')) {
        return jsonResponse(
          manifestPayload({
            installer: {
              name: 'CraftC-Pro-0.5.5-Setup-x64.exe',
              size: installerBytes.length,
              sha256: '0'.repeat(64),
              urls: [mirrorInstallerUrl],
            },
          }),
        )
      }
      if (url === mirrorInstallerUrl) {
        return new Response(new TextEncoder().encode('corrupted-file'))
      }
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch
    const client = new UpdateClient({
      currentVersion: '0.5.4',
      updatesDir: dir,
      fetchImpl,
      arch: 'x64',
    })
    await client.check()
    const result = await client.download()
    expect(result.status).toBe('error')
    expect(result.error).toContain('SHA-256 校验失败')
    expect(readdirSync(dir)).toEqual([])
  })

  it('已是最新版本时不提示更新，并将网络错误转为中文文案', async () => {
    const dir = makeTempDir()
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/updates/latest.json')) {
        return jsonResponse(manifestPayload())
      }
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch
    const client = new UpdateClient({
      currentVersion: '0.5.5',
      updatesDir: dir,
      fetchImpl,
      arch: 'x64',
    })
    const latest = await client.check()
    expect(latest.status).toBe('up-to-date')
    expect(latest.release).toBeNull()

    const offline = new UpdateClient({
      currentVersion: '0.5.4',
      updatesDir: dir,
      fetchImpl: (async () => {
        throw new TypeError('Failed to fetch')
      }) as unknown as typeof fetch,
      arch: 'x64',
    })
    const failed = await offline.check()
    expect(failed.status).toBe('error')
    expect(failed.error).toContain('无法连接 GitHub')
  })
})
