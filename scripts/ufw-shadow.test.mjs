// ufw_shadow_rules and ufw_clear_shadow_reject (scripts/server/lib.sh, harden.sh, mesh.sh):
// Oracle Cloud Ubuntu's stock iptables rules place a catch-all INPUT REJECT ahead of ufw-before-input,
// shadowing ufw allow rules until removed (#5123).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url))
const LIB = path.join(SCRIPTS_DIR, 'server', 'lib.sh')
const HARDEN = path.join(SCRIPTS_DIR, 'server', 'harden.sh')
const MESH = path.join(SCRIPTS_DIR, 'server', 'mesh.sh')

async function runWithIptables(call, rulesLines, { dryRun = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-ufw-shadow-'))
  const logFile = path.join(dir, 'iptables.log')
  const rulesFile = path.join(dir, 'rules.txt')
  try {
    fs.writeFileSync(rulesFile, `${rulesLines.join('\n')}\n`)
    const iptablesBin = path.join(dir, 'iptables')
    fs.writeFileSync(
      iptablesBin,
      [
        '#!/usr/bin/env bash',
        `if [ "$1" = "-S" ] && [ "$2" = "INPUT" ]; then cat "${rulesFile}"; exit 0; fi`,
        `printf '%s\\n' "$*" >> "${logFile}"`,
      ].join('\n') + '\n',
      { mode: 0o755 },
    )
    const result = await new Promise((resolve) => {
      const child = spawn('bash', ['--norc', '-c', `set -euo pipefail; . "${LIB}"; ${call}`], {
        env: {
          PATH: `${dir}:${process.env.PATH}`,
          ...(dryRun ? { DRY_RUN: '1' } : {}),
        },
      })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', (d) => { stdout += d })
      child.stderr.on('data', (d) => { stderr += d })
      child.on('close', (status) => resolve({ status, stdout: stdout.trim(), stderr: stderr.trim() }))
    })
    const calls = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean) : []
    return { ...result, calls }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

test('ufw_clear_shadow_reject deletes catch-all INPUT REJECT ahead of ufw-before-input and keeps scoped/trailing rules', async () => {
  const oracleInput = [
    '-P INPUT DROP',
    '-A INPUT -m state --state RELATED,ESTABLISHED -j ACCEPT',
    '-A INPUT -p tcp -m state --state NEW -m tcp --dport 22 -j ACCEPT',
    '-A INPUT -s 198.51.100.10/32 -j REJECT --reject-with icmp-port-unreachable',
    '-A INPUT -j REJECT --reject-with icmp-host-prohibited',
    '-A INPUT -j ufw-before-logging-input',
    '-A INPUT -j ufw-before-input',
    '-A INPUT -j REJECT --reject-with icmp-port-unreachable',
  ]
  const r = await runWithIptables('ufw_clear_shadow_reject', oracleInput)
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(r.calls, ['-D INPUT -j REJECT --reject-with icmp-host-prohibited'])
  assert.match(r.stdout, /removed catch-all INPUT rule ahead of ufw.*icmp-host-prohibited/)
})

// Under pipefail, `printf | grep -q` fails when grep stops at the match and printf then dies of SIGPIPE. That needs lucky
// timing with a short list; rules past the pipe's buffer make it happen every time.
test('ufw_clear_shadow_reject finds the rule however many rules come after ufw-before-input', async () => {
  const r = await runWithIptables('ufw_clear_shadow_reject', [
    '-A INPUT -j REJECT --reject-with icmp-host-prohibited',
    '-A INPUT -j ufw-before-input',
    ...Array(10_000).fill('-A INPUT -s 198.51.100.10/32 -j DROP'),
  ])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(r.calls, ['-D INPUT -j REJECT --reject-with icmp-host-prohibited'])
})

test('ufw_shadow_rules detects catch-all REJECT/DROP ahead of ufw-before-input and ignores clean or non-ufw chains', async () => {
  const dropShadow = [
    '-P INPUT ACCEPT',
    '-A INPUT -j DROP',
    '-A INPUT -j ufw-before-input',
  ]
  const detected = await runWithIptables('ufw_shadow_rules', dropShadow)
  assert.equal(detected.status, 0, detected.stderr)
  assert.equal(detected.stdout, '-A INPUT -j DROP')

  const clean = [
    '-P INPUT DROP',
    '-A INPUT -j ufw-before-logging-input',
    '-A INPUT -j ufw-before-input',
    '-A INPUT -j REJECT --reject-with icmp-host-prohibited',
  ]
  const cleanRes = await runWithIptables('ufw_shadow_rules', clean)
  assert.notEqual(cleanRes.status, 0)
  assert.equal(cleanRes.stdout, '')

  const noUfw = [
    '-P INPUT ACCEPT',
    '-A INPUT -j REJECT --reject-with icmp-host-prohibited',
  ]
  const noUfwRes = await runWithIptables('ufw_shadow_rules', noUfw)
  assert.notEqual(noUfwRes.status, 0)
  assert.equal(noUfwRes.stdout, '')
})

test('harden.sh clears shadow REJECT after ufw enable and mesh.sh warns on shadowing rules', () => {
  const harden = fs.readFileSync(HARDEN, 'utf8')
  const enableIdx = harden.indexOf('run ufw --force enable')
  const clearIdx = harden.indexOf('ufw_clear_shadow_reject')
  assert.ok(enableIdx > 0 && clearIdx > enableIdx, 'harden.sh must call ufw_clear_shadow_reject after ufw enable')

  const mesh = fs.readFileSync(MESH, 'utf8')
  assert.match(mesh, /ufw_shadow_rules/)
  assert.match(mesh, /warn "iptables INPUT has a rule ahead of ufw/)
})
