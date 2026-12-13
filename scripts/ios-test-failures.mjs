// The failing iPhone tests with their messages, from a test run's result bundle (xcodebuild -resultBundlePath), for the
// step's log and the CI run's summary. xcodebuild -quiet prints only the failing tests' names, and the result bundle is
// gone with the runner (a team Mac cleans its work folder), so the workflow prints this when a test step fails.
// Usage: node scripts/ios-test-failures.mjs <result.xcresult> [title]
// It reads `xcrun xcresulttool get test-results tests` (Xcode 16 and newer); it never fails itself.
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const MAX = 200 // lines in the summary; the log gets all of them

/** The failures in xcresulttool's test tree: [{test, message}], `test` as Suite/testName(). */
export function failures(tree) {
  const out = []
  const walk = (node, testId) => {
    if (!node || typeof node !== 'object') return
    const id = node.nodeType === 'Test Case' ? node.nodeIdentifier || node.name : testId
    if (node.nodeType === 'Failure Message') out.push({ test: id || '(no test)', message: String(node.name ?? '').trim() })
    for (const c of node.children ?? []) walk(c, id)
    // A failed test without a message of its own (a crash, a timeout): name it anyway.
    if (node.nodeType === 'Test Case' && node.result === 'Failed' && !out.some((f) => f.test === id)) out.push({ test: id, message: '(failed without a message)' })
  }
  for (const n of tree?.testNodes ?? []) walk(n, '')
  return out
}

/** The summary in Markdown. */
export function summary(list, title = 'iPhone tests') {
  const out = [`### ${title}: ${list.length} failure${list.length === 1 ? '' : 's'}`, '']
  if (!list.length) {
    out.push('No failure messages in the result bundle. See the step\'s log.')
    return out.join('\n') + '\n'
  }
  out.push('| Test | Message |', '| --- | --- |')
  const cell = (s) => s.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ').slice(0, 500)
  for (const f of list.slice(0, MAX)) out.push(`| ${cell(f.test)} | ${cell(f.message)} |`)
  if (list.length > MAX) out.push('', `${list.length - MAX} more in the step's log.`)
  return out.join('\n') + '\n'
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [bundle, title] = process.argv.slice(2)
  let list = []
  try {
    if (!bundle || !fs.existsSync(bundle)) throw new Error(`no result bundle at ${bundle}`)
    const json = execFileSync('xcrun', ['xcresulttool', 'get', 'test-results', 'tests', '--path', bundle], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
    list = failures(JSON.parse(json))
  } catch (e) {
    console.log(`Could not read the test results: ${e.message}`)
  }
  for (const f of list) console.log(`FAILED ${f.test}: ${f.message}`)
  // GitHub shows at most 10 error annotations per step: the first ones, the log has all.
  for (const f of list.slice(0, 10)) console.log(`::error title=${f.test.replace(/[\r\n:,]/g, ' ')}::${f.message.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')}`)
  const out = process.env.GITHUB_STEP_SUMMARY
  if (out) fs.appendFileSync(out, summary(list, title))
}
