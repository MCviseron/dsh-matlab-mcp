#!/usr/bin/env node
/**
 * Compare the installed DeepSeek Harness against the newest build on its update
 * feed, and check whether the host APIs this plugin relies on have changed.
 *
 * The contract we care about is deliberately narrow: the nine entry files this
 * plugin actually calls into (see docs/dsh-compat.json). Each is fingerprinted
 * byte-for-byte; "unchanged" therefore means "the code we call is the same code
 * we verified", which is much stronger than comparing version numbers.
 *
 *   node scripts/check-dsh-version.mjs                 # human summary
 *   node scripts/check-dsh-version.mjs --json          # machine summary
 *   node scripts/check-dsh-version.mjs --channel stable
 *   node scripts/check-dsh-version.mjs --app-dir "D:/DeepSeek Harness"
 *   node scripts/check-dsh-version.mjs --no-download   # installed vs feed only
 *
 * Exit codes
 *   0  nothing to do for the plugin: either already newest, or the newer build is
 *      already covered by our peerDependencies and the contract is unchanged
 *   2  a newer build exists, the contract is unchanged, but our peer ranges do not
 *      cover it yet (widen the ranges + release)
 *   3  contract files changed  -> human review required
 *   1  the check itself could not complete (network/IO)
 */
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const DEFAULT_FEED = 'https://download.deepseek.com/dsh-desk/feeds/win-x64/'
const CACHE = join(homedir(), 'AppData', 'Local', 'Temp', 'dsh-compat-cache')

const argv = process.argv.slice(2)
const has = (flag) => argv.includes('--' + flag)
const flag = (name, fallback) => {
  const i = argv.indexOf('--' + name)
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback
}

const repo = resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const asJson = has('json')
const channel = flag('channel', 'nightly')
const appDir = flag('app-dir', '')
const wantDownload = !has('no-download')

const log = (line) => { if (!asJson) console.log(line) }
const fail = (message) => { console.error((asJson ? JSON.stringify({ ok: false, error: message }) : '✗ ' + message)); process.exit(1) }

/** Semver parts: the numeric triple plus its pre-release identifiers. */
function parts(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(version ?? '')
  if (m === null) return undefined
  return { n: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] === undefined ? [] : m[4].split('.') }
}

/**
 * Semver ordering **including pre-releases**: a release outranks any pre-release
 * of the same triple, numeric identifiers compare numerically and the rest
 * lexically. The feed ships nightlies (0.2.1-rc.2 -> 0.2.1-rc.3), so a
 * triple-only comparison would claim "already newest" and hide real updates.
 */
function compare(a, b) {
  const x = parts(a), y = parts(b)
  if (x === undefined || y === undefined) return 0
  for (let i = 0; i < 3; i += 1) if (x.n[i] !== y.n[i]) return x.n[i] - y.n[i]
  if (x.pre.length === 0 && y.pre.length === 0) return 0
  if (x.pre.length === 0) return 1
  if (y.pre.length === 0) return -1
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i += 1) {
    const left = x.pre[i], right = y.pre[i]
    if (left === undefined) return -1
    if (right === undefined) return 1
    const leftNumeric = /^\d+$/.test(left), rightNumeric = /^\d+$/.test(right)
    if (leftNumeric && rightNumeric) {
      if (Number(left) !== Number(right)) return Number(left) - Number(right)
      continue
    }
    if (leftNumeric) return -1
    if (rightNumeric) return 1
    if (left !== right) return left < right ? -1 : 1
  }
  return 0
}

/**
 * `^x.y.z` semantics with pre-releases: >= the given version, < the next minor
 * for 0.x. npm additionally refuses a prerelease version unless a comparator in
 * the range is a prerelease of the SAME [major,minor,patch] tuple, so
 * `^0.2.2-rc.3` does not cover `0.3.0-rc.1` even though the ordering is lower.
 */
function satisfiesCaret(range, version) {
  const target = parts(version)
  if (target === undefined) return false
  for (const part of String(range).split('||').map((piece) => piece.trim())) {
    const m = /^\^?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?/.exec(part)
    if (m === null) continue
    const base = m[0].replace(/^\^/, '')
    const baseParts = parts(base)
    if (baseParts === undefined) continue
    if (target.pre.length > 0) {
      const sameTuple = baseParts.n.join('.') === target.n.join('.') && baseParts.pre.length > 0
      if (!sameTuple) continue
    }
    const major = Number(m[1]), minor = Number(m[2])
    const upper = major === 0 ? major + '.' + (minor + 1) + '.0' : (major + 1) + '.0.0'
    if (compare(version, base) >= 0 && compare(version, upper) < 0) return true
  }
  return false
}

/**
 * Directories that may hold the desktop install. The runtimes are themselves
 * shipped under `<app>/resources/runtime/<channel>/runtime.json` since 0.2.2,
 * and this script is executed by <app>/resources/runtime/bin/node, so the app
 * root can be derived from the running executable when --app-dir is absent.
 */
function candidateAppDirs() {
  const dirs = []
  if (appDir !== '') dirs.push(appDir)
  // <app>/resources/runtime/bin/node → three levels up is <app>.
  dirs.push(resolve(dirname(process.execPath), '..', '..', '..'))
  dirs.push('D:/DeepSeek Harness', 'C:/Program Files/DeepSeek Harness', join(homedir(), 'AppData', 'Local', 'Programs', 'DeepSeek Harness'))
  return dirs
}

async function installedVersion() {
  const { readdir } = await import('node:fs/promises')
  const runtimes = join(homedir(), '.dsh', 'dsh-runtimes')
  let best
  const consider = (value) => {
    if (typeof value !== 'string' || !/^\d+\.\d+\.\d+/.test(value)) return
    if (best === undefined || compare(value, best) > 0) best = value
  }
  let entries = []
  try { entries = await readdir(runtimes, { withFileTypes: true }) } catch { entries = [] }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    try { consider(JSON.parse(await readFile(join(runtimes, entry.name, 'runtime.json'), 'utf8')).desktopVersion) } catch { /* next */ }
  }
  // A recovered/migrated install can leave only `dependencies/` behind instead of
  // runtime.json (observed 2026-12-04), so fall back to the manifests it ships.
  // 0.2.2+ ships the metadata with the install instead of ~/.dsh/dsh-runtimes.
  // Probe it unconditionally: ~/.dsh can still hold a stale copy from an older
  // release (seen 2026-12-14: 0.2.2-rc.5 there while the app ran 0.3.0-rc.1),
  // and `consider` keeps the highest semver, so the live install wins.
  {
    const { readdir: readdirApp } = await import('node:fs/promises')
    for (const dir of candidateAppDirs()) {
      let channels = []
      try { channels = await readdirApp(join(dir, 'resources', 'runtime'), { withFileTypes: true }) } catch { continue }
      for (const channel of channels) {
        if (!channel.isDirectory()) continue
        try { consider(JSON.parse(await readFile(join(dir, 'resources', 'runtime', channel.name, 'runtime.json'), 'utf8')).desktopVersion) } catch { /* next */ }
      }
      if (best !== undefined) break
    }
  }
  if (best === undefined) {
    const probe = async (dir, depth) => {
      if (best !== undefined || depth > 4) return
      let items = []
      try { items = await readdir(dir, { withFileTypes: true }) } catch { return }
      for (const item of items) {
        const child = join(dir, item.name)
        if (item.isDirectory()) { await probe(child, depth + 1); continue }
        if (item.name !== 'package.json') continue
        try {
          const meta = JSON.parse(await readFile(child, 'utf8'))
          if (meta.name === '@deepseek-ai/dsh') consider(meta.version)
        } catch { /* next */ }
      }
    }
    for (const entry of entries) if (entry.isDirectory()) await probe(join(runtimes, entry.name), 0)
    if (best === undefined) await probe(join(homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', '@deepseek-ai', 'dsh'), 0)
  }
  return best
}

/** The update feed is an electron-updater "generic" provider: `<channel>.yml` holds `version:`. */
async function feedInfo() {
  let feed = DEFAULT_FEED
  let chan = channel
  if (appDir !== '') {
    try {
      const yml = await readFile(join(appDir, 'resources', 'app-update.yml'), 'utf8')
      const url = /^url:\s*(\S+)/m.exec(yml)?.[1]
      const ch = /^channel:\s*(\S+)/m.exec(yml)?.[1]
      if (url !== undefined) feed = url.endsWith('/') ? url : url + '/'
      if (ch !== undefined) chan = ch
    } catch { /* fall back to defaults */ }
  }
  const url = feed + chan + '.yml'
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) })
  if (!response.ok) throw new Error(`feed ${url} -> HTTP ${response.status}`)
  const body = await response.text()
  const version = /^version:\s*(\S+)/m.exec(body)?.[1]
  const files = [...body.matchAll(/^\s+-\s+url:\s*(\S+)/gm)].map((m) => m[1])
  if (version === undefined) throw new Error(`feed ${url} has no version field`)
  return { url, channel: chan, version, files }
}

async function tarballUrl(pkg, version) {
  for (const registry of ['https://registry.npmmirror.com', 'https://registry.npmjs.org']) {
    try {
      const response = await fetch(`${registry}/@deepseek-ai%2F${pkg}/${version}`, { signal: AbortSignal.timeout(20000) })
      if (!response.ok) continue
      const dist = (await response.json()).dist
      if (dist?.tarball) return dist.tarball
    } catch { /* next registry */ }
  }
  return undefined
}

const run = (cmd, args, cwd) => new Promise((done) => {
  execFile(cmd, args, { cwd, maxBuffer: 64 << 20 }, (error) => done(error === null))
})

/** Download one package version once and return the extracted directory. */
async function extracted(pkg, version) {
  const dir = join(CACHE, pkg + '-' + version)
  if (await access(join(dir, 'package.json')).then(() => true, () => false)) return dir
  const url = await tarballUrl(pkg, version)
  if (url === undefined) return undefined
  await mkdir(dir, { recursive: true })
  const ok1 = await run('curl.exe', ['-sL', '--max-time', '180', '-o', join(dir, 'pkg.tgz'), url])
  if (!ok1) return undefined
  const ok2 = await run('tar', ['-xzf', 'pkg.tgz', '-C', '.', '--strip-components=1'], dir)
  return ok2 ? dir : undefined
}

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex')

async function main() {
  // The fingerprints are what this check is about, and they do not need the
  // installed version, so an unreadable install must not abort the whole run.
  const installed = await installedVersion()
  const installedKnown = installed !== undefined
  const feed = await feedInfo()

  let baseline
  try {
    baseline = JSON.parse(await readFile(join(repo, 'docs', 'dsh-compat.json'), 'utf8'))
  } catch {
    fail('缺少 docs/dsh-compat.json（兼容性基线指纹）')
  }
  const peer = JSON.parse(await readFile(join(repo, 'package.json'), 'utf8')).peerDependencies ?? {}
  const clientPeers = Object.entries(peer).filter(([name]) => name.startsWith('@deepseek-ai/dsh-client-'))

  const contract = []
  for (const [pkg, spec] of Object.entries(baseline.contract)) {
    const entry = { package: pkg, file: spec.file, baseline: spec.sha256, latest: undefined, same: undefined }
    if (wantDownload) {
      const dir = await extracted(pkg, feed.version)
      if (dir === undefined) { contract.push({ ...entry, error: 'download failed' }); continue }
      try {
        entry.latest = sha256(await readFile(join(dir, spec.file)))
        entry.same = entry.latest === entry.baseline
      } catch { entry.error = 'missing ' + spec.file }
    }
    contract.push(entry)
  }

  const changed = contract.filter((c) => c.same === false || c.error !== undefined)
  const newer = installedKnown ? compare(feed.version, installed) > 0 : undefined
  const uncovered = clientPeers.filter(([, range]) => !satisfiesCaret(range, feed.version)).map(([name]) => name)

  const result = {
    ok: true,
    installed: installedKnown ? installed : null,
    latest: feed.version,
    channel: feed.channel,
    feed: feed.url,
    newer: newer ?? null,
    baselineVerifiedOn: baseline.verifiedOn,
    verifiedAt: baseline.verifiedAt,
    contract: contract.map(({ package: p, file, same, latest, error }) => ({ package: p, file, same, latest: latest?.slice(0, 16), error })),
    contractChanged: changed.length > 0,
    peerRangesCoverLatest: uncovered.length === 0,
    peerRangesMissing: uncovered,
    // review-required: we must look at the code; widen-ranges: only our declared
    // ranges are behind; compatible: a newer DSH exists but we already declare it.
    verdict: changed.length > 0 ? 'review-required' : newer === true && uncovered.length > 0 ? 'widen-ranges' : 'compatible',
  }

  if (asJson) {
    console.log(JSON.stringify(result, undefined, 2))
  } else {
    log('DSH 更新与兼容性检查')
    log(`  已安装     ${installedKnown ? installed : '未知（runtime.json 缺失，仅按契约指纹判断）'}`)
    log(`  最新(${feed.channel})  ${feed.version}${newer === true ? '   ← 有更新' : newer === false ? '   （已是最新）' : ''}`)
    log(`  基线       ${baseline.verifiedOn}（${baseline.verifiedAt} 验证）`)
    log('  契约文件（本插件真正调用的宿主入口，逐字节比对）:')
    for (const c of contract) {
      const mark = c.same === true ? '✅ 相同' : c.same === false ? '⚠ 已变化' : '· 跳过'
      log(`    ${mark}  ${c.package}/${c.file}${c.error ? '  (' + c.error + ')' : ''}`)
    }
    log(`  peer 范围覆盖最新版本: ${uncovered.length === 0 ? '✅ 是' : '✗ 缺 ' + uncovered.join(', ')}`)
    log('')
    if (result.verdict === 'compatible') {
      log(newer === false
        ? '→ 结论：已是最新，且契约未变；无需任何操作。'
        : newer === true
          ? '→ 结论：DSH 有新版 ' + feed.version + '，契约文件未变、peer 范围已覆盖 → 插件无需改动；升级 DSH 后按 docs/dsh-compat.md 第 6 节验收即可。'
          : '→ 结论：契约文件未变、peer 范围覆盖 ' + feed.version + '；但已安装版本读不到 → 插件无需改动，重装/升级 DSH 可恢复版本元数据。')
    }
    if (result.verdict === 'widen-ranges') log('→ 结论：DSH 有新版 ' + feed.version + '，契约文件未变但 peer 范围未覆盖 → 放宽 peerDependencies + 重新构建 + 发版。')
    if (result.verdict === 'review-required') log('→ 结论：契约文件发生变化 → 必须人工评估（对照 docs/dsh-compat.md 第 5 节）。')
  }

  process.exit(result.contractChanged ? 3 : result.verdict === 'widen-ranges' ? 2 : 0)
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)))
