import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UpdateClient } from '../electron/core/UpdateClient'
import { waitForHelperReady } from '../electron/core/helperReady'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'craftc-updater-launcher-'))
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
const manifestUrl = 'https://wjywjy074017.github.io/craftc-pro-handdrawn/updates/latest.json'
const installerUrl = 'https://downloads.example/CraftC-Pro-Handdrawn-0.5.6-Setup-x64.exe'

function manifestPayload() {
  return {
    schemaVersion: 1,
    version: '0.5.6',
    tagName: 'v0.5.6',
    name: 'CraftC Pro 手绘版 0.5.6',
    notes: '- launcher test',
    publishedAt: '2026-12-25T08:00:00Z',
    htmlUrl: 'https://wjywjy074017.github.io/craftc-pro-handdrawn/',
    installer: {
      name: 'CraftC-Pro-Handdrawn-0.5.6-Setup-x64.exe',
      size: installerBytes.length,
      sha256: installerSha,
      urls: [installerUrl],
    },
  }
}

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

function makeClient(
  dir: string,
  launchScript: ConstructorParameters<typeof UpdateClient>[0]['launchScript'],
  onQuit = vi.fn(),
) {
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/updates/latest.json')) return jsonResponse(manifestPayload())
    if (url === installerUrl) return new Response(installerBytes)
    return new Response('not found', { status: 404 })
  }) as unknown as typeof fetch
  const client = new UpdateClient({
    currentVersion: '0.5.5',
    updatesDir: dir,
    fetchImpl,
    arch: 'x64',
    appExe: 'D:\\Apps\\CraftC Pro 手绘版\\CraftC Pro 手绘版.exe',
    installDir: 'D:\\Apps\\CraftC Pro 手绘版',
    ownerPid: 4321,
    manifestUrls: [manifestUrl],
    launchScript,
    onQuit,
  })
  return { client, fetchImpl, onQuit }
}

describe('waitForHelperReady (.ready 握手)', () => {
  it('接受启动器稍后写入的数字 PID', async () => {
    const dir = makeTempDir()
    const readyPath = path.join(dir, 'install-update-0.5.6.ps1.ready')
    setTimeout(() => writeFileSync(readyPath, '4321', 'utf8'), 60)
    await expect(waitForHelperReady(readyPath, 1000, 10)).resolves.toBeUndefined()
  })

  it('error: 前缀立即抛出可读错误', async () => {
    const dir = makeTempDir()
    const readyPath = path.join(dir, 'install-update-0.5.6.ps1.ready')
    writeFileSync(readyPath, 'error: access denied', 'utf8')
    await expect(waitForHelperReady(readyPath, 500, 10)).rejects.toThrow(
      '无法启动更新安装脚本：access denied',
    )
  })

  it('超时后抛出可读错误，调用方不得退出应用', async () => {
    const dir = makeTempDir()
    const readyPath = path.join(dir, 'install-update-0.5.6.ps1.ready')
    await expect(waitForHelperReady(readyPath, 80, 10)).rejects.toThrow(
      '启动更新安装脚本超时，请稍后重试。',
    )
  })
})

describe('UpdateClient launcher handshake', () => {
  it('写入 .ready 后才退出应用（不早于握手完成）', async () => {
    const dir = makeTempDir()
    let readyWrittenAt = 0
    const { client, onQuit } = makeClient(dir, async ({ readyPath }) => {
      await new Promise((resolve) => setTimeout(resolve, 80))
      writeFileSync(readyPath, '9999', 'utf8')
      readyWrittenAt = Date.now()
      await waitForHelperReady(readyPath, 500, 10)
    })
    await client.check()
    await client.download()
    const installing = await client.install()
    expect(installing.status).toBe('installing')
    expect(readyWrittenAt).toBeGreaterThan(0)
    await new Promise((resolve) => setTimeout(resolve, 350))
    expect(onQuit).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(onQuit).toHaveBeenCalledTimes(1), {
      timeout: 1500,
    })
  })

  it('启动失败时保持运行、清理 .ps1/.ready、写 launcher 日志并允许复用缓存重试', async () => {
    const dir = makeTempDir()
    let attempts = 0
    let launchedScript = ''
    const { client, fetchImpl, onQuit } = makeClient(
      dir,
      async ({ scriptPath, readyPath }) => {
        attempts += 1
        launchedScript = scriptPath
        if (attempts === 1) {
          await waitForHelperReady(readyPath, 120, 10)
          return
        }
        writeFileSync(readyPath, '7777', 'utf8')
        await waitForHelperReady(readyPath, 500, 10)
      },
    )
    await client.check()
    await client.download()
    const callsBeforeInstall = fetchImpl.mock.calls.length

    const failed = await client.install()
    expect(failed.status).toBe('error')
    expect(failed.failedStage).toBe('install')
    expect(failed.error).toContain('超时')
    expect(onQuit).not.toHaveBeenCalled()
    expect(existsSync(launchedScript)).toBe(false)
    expect(existsSync(`${launchedScript}.ready`)).toBe(false)
    const launcherLog = readFileSync(
      path.join(dir, 'update-launcher-0.5.6.log'),
      'utf8',
    )
    expect(launcherLog).toContain('启动更新安装脚本超时')

    // 安装失败后重试：安装包已通过校验，直接复用缓存，不重新下载。
    const retried = await client.download()
    expect(retried.status).toBe('downloaded')
    expect(retried.failedStage).toBeUndefined()
    expect(fetchImpl.mock.calls.length).toBe(callsBeforeInstall)

    const ok = await client.install()
    expect(ok.status).toBe('installing')
    await vi.waitFor(() => expect(onQuit).toHaveBeenCalledTimes(1), {
      timeout: 1500,
    })
  })

  it('下载校验失败标记 failedStage=download', async () => {
    const dir = makeTempDir()
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/updates/latest.json')) {
        return jsonResponse({
          ...manifestPayload(),
          installer: {
            ...manifestPayload().installer,
            sha256: '0'.repeat(64),
          },
        })
      }
      if (url === installerUrl) {
        return new Response(new TextEncoder().encode('corrupted-file'))
      }
      return new Response('not found', { status: 404 })
    }) as unknown as typeof fetch
    const client = new UpdateClient({
      currentVersion: '0.5.5',
      updatesDir: dir,
      fetchImpl,
      arch: 'x64',
      manifestUrls: [manifestUrl],
    })
    await client.check()
    const result = await client.download()
    expect(result.status).toBe('error')
    expect(result.failedStage).toBe('download')
  })

  it('生成的安装脚本通过 Windows PowerShell 语法解析（0 错误）', async () => {
    if (process.platform !== 'win32') return
    const dir = makeTempDir()
    let script = ''
    let scriptBytes = Buffer.alloc(0)
    const { client } = makeClient(dir, async ({ scriptPath: written }) => {
      scriptBytes = readFileSync(written)
      script = scriptBytes.toString('utf8')
      throw new Error('stop-after-script')
    })
    await client.check()
    await client.download()
    const result = await client.install()
    expect(result.status).toBe('error')
    expect(script).not.toBe('')
    expect([...scriptBytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    expect(script).toContain('version check:')
    const scriptPath = path.join(dir, 'install-update-0.5.6.ps1')
    expect(existsSync(scriptPath)).toBe(false)
    writeFileSync(scriptPath, scriptBytes)
    const escaped = scriptPath.replaceAll("'", "''")
    const command = [
      '$errors = $null;',
      `[void][System.Management.Automation.Language.Parser]::ParseFile('${escaped}', [ref]$null, [ref]$errors);`,
      'if ($errors.Count -gt 0) { $errors | ForEach-Object { Write-Output $_.Message }; exit 1 }',
    ].join(' ')
    const output = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command],
      { encoding: 'utf8' },
    )
    expect(output.trim()).toBe('')
  })
})
