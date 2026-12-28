// mesh_addresses, metadata_public_v4, is_public_v4 (scripts/server/lib.sh): when a cloud VM's interface holds only a
// private IPv4 behind 1:1 NAT (AWS, GCP, Azure), mesh.sh falls back to instance metadata for the public address (for
// sslip.io, DERP and setup reports) while keeping listen_addr on 0.0.0.0 since the public address is not on any NIC.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const LIB = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server', 'lib.sh')

async function runLib(call, { routeSrc = '' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mesh-ip-'))
  try {
    const ipBin = path.join(dir, 'ip')
    const outLine = routeSrc ? `1.1.1.1 via 10.0.0.1 dev eth0 src ${routeSrc} uid 0` : ''
    fs.writeFileSync(ipBin, `#!/usr/bin/env bash\n${outLine ? `printf '%s\\n' '${outLine}'` : 'exit 1'}\n`, { mode: 0o755 })
    return await new Promise((resolve) => {
      const child = spawn('bash', ['--norc', '-c', `set -euo pipefail; . "${LIB}"; ${call}`], {
        env: { PATH: `${dir}:${process.env.PATH}` },
      })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', (d) => { stdout += d })
      child.stderr.on('data', (d) => { stderr += d })
      child.on('close', (status) => resolve({ status, stdout: stdout.trim(), stderr: stderr.trim() }))
    })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

async function withServer(handler, fn) {
  const srv = http.createServer(handler)
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  const { port } = srv.address()
  try {
    return await fn(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise((resolve) => srv.close(resolve))
  }
}

test('is_public_v4 rejects private, loopback, link-local, CGNAT, multicast and malformed values', async () => {
  const goods = [
    '192.0.2.10',
    '198.51.100.7',
    '203.0.113.42',
    '172.32.0.1', // private-scan: allow boundary address right above RFC 1918 172.16/12
    '100.128.0.1', // private-scan: allow boundary address right above CGNAT 100.64/10
  ]
  for (const good of goods) {
    assert.equal((await runLib(`is_public_v4 '${good}'`)).status, 0, good)
  }
  const bads = [
    '',
    '10.0.0.5',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.1.1',
    '127.0.0.1',
    '169.254.169.254',
    '100.64.0.1',
    '100.127.255.254', // private-scan: allow upper boundary address of CGNAT 100.64/10
    '0.0.0.0',
    '224.0.0.1',
    '256.1.1.1',
    '010.0.0.1',
    '192.0.2.10 extra',
    '<html>404</html>',
  ]
  for (const bad of bads) {
    assert.notEqual((await runLib(`is_public_v4 '${bad}'`)).status, 0, bad)
  }
})

test('direct public route uses the same address for public IP and bind IP without calling metadata', async () => {
  let hit = 0
  await withServer((_req, res) => {
    hit += 1
    res.writeHead(200).end('198.51.100.99')
  }, async (base) => {
    const r = await runLib(`mesh_addresses '${base}'`, { routeSrc: '192.0.2.10' })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout, '192.0.2.10|192.0.2.10')
    assert.equal(hit, 0)
  })
})

test('AWS IMDSv2 resolves public IP and binds 0.0.0.0 when route source is private', async () => {
  const seen = []
  await withServer((req, res) => {
    seen.push({ method: req.method, url: req.url, headers: req.headers })
    if (req.method === 'PUT' && req.url === '/latest/api/token') {
      assert.equal(req.headers['x-aws-ec2-metadata-token-ttl-seconds'], '60')
      res.writeHead(200).end('aws-token-123')
      return
    }
    if (req.method === 'GET' && req.url === '/latest/meta-data/public-ipv4') {
      assert.equal(req.headers['x-aws-ec2-metadata-token'], 'aws-token-123')
      res.writeHead(200).end('198.51.100.7\n')
      return
    }
    res.writeHead(404).end()
  }, async (base) => {
    const r = await runLib(`mesh_addresses '${base}'`, { routeSrc: '172.31.12.5' })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout, '198.51.100.7|0.0.0.0')
    assert.equal(seen.length, 2)
  })
})

test('Google Cloud metadata resolves external IP when IMDSv2 is absent', async () => {
  await withServer((req, res) => {
    if (req.url === '/computeMetadata/v1/instance/network-interfaces/0/access-configs/0/external-ip' && req.headers['metadata-flavor'] === 'Google') {
      res.writeHead(200).end('203.0.113.25')
      return
    }
    res.writeHead(403).end()
  }, async (base) => {
    const r = await runLib(`mesh_addresses '${base}'`, { routeSrc: '10.128.0.4' })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout, '203.0.113.25|0.0.0.0')
  })
})

test('Azure metadata resolves public IP when AWS and GCP probes return HTTP errors', async () => {
  await withServer((req, res) => {
    if (req.url === '/metadata/instance/network/interface/0/ipv4/ipAddress/0/publicIpAddress?api-version=2021-02-01&format=text' && req.headers.metadata === 'true') {
      res.writeHead(200).end('198.51.100.44')
      return
    }
    res.writeHead(404).end()
  }, async (base) => {
    const r = await runLib(`mesh_addresses '${base}'`, { routeSrc: '10.0.0.8' })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout, '198.51.100.44|0.0.0.0')
  })
})

test('rejects private or non-IP metadata payloads and falls back cleanly on unreachable endpoint', async () => {
  await withServer((_req, res) => {
    res.writeHead(200).end('10.0.0.9')
  }, async (base) => {
    const r = await runLib(`mesh_addresses '${base}' || true`, { routeSrc: '10.0.0.5' })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout, '|0.0.0.0')
  })

  // Unreachable port: fast exit, does not return a public IP.
  const closed = await runLib(`mesh_addresses 'http://127.0.0.1:1' || true`, { routeSrc: '10.0.0.5' })
  assert.equal(closed.status, 0, closed.stderr)
  assert.equal(closed.stdout, '|0.0.0.0')
})

test('Oracle Cloud IMDSv2 falls back to IPv4 echo lookup and binds 0.0.0.0', async () => {
  let echoHits = 0
  await withServer((_req, res) => {
    echoHits += 1
    res.writeHead(200).end('203.0.113.77\n')
  }, async (echoUrl) => {
    await withServer((req, res) => {
      if (req.method === 'PUT' && req.url === '/latest/api/token') {
        res.writeHead(405).end()
        return
      }
      if (req.method === 'GET' && req.url === '/opc/v2/instance/' && req.headers.authorization === 'Bearer Oracle') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
          id: 'ocid1.instance.oc1.eu-frankfurt-1.example',
          availabilityDomain: 'AD-1',
          compartmentId: 'ocid1.compartment.oc1..example',
        }))
        return
      }
      res.writeHead(404).end()
    }, async (base) => {
      const r = await runLib(`mesh_addresses '${base}' '${echoUrl}'`, { routeSrc: '10.0.0.12' })
      assert.equal(r.status, 0, r.stderr)
      assert.equal(r.stdout, '203.0.113.77|0.0.0.0')
      assert.equal(echoHits, 1)
    })
  })
})

test('does not run IPv4 echo lookup when no cloud IMDS answers (home NAT)', async () => {
  let echoHits = 0
  await withServer((_req, res) => {
    echoHits += 1
    res.writeHead(200).end('203.0.113.88\n')
  }, async (echoUrl) => {
    // Unreachable metadata endpoint (home/office NAT host): echo endpoint must never be contacted.
    const unreachable = await runLib(`mesh_addresses 'http://127.0.0.1:1' '${echoUrl}' || true`, { routeSrc: '192.168.1.50' })
    assert.equal(unreachable.status, 0, unreachable.stderr)
    assert.equal(unreachable.stdout, '|0.0.0.0')
    assert.equal(echoHits, 0)

    // Non-OCI HTTP server on metadata port: echo endpoint must also not be contacted.
    await withServer((_req, res) => {
      res.writeHead(404).end()
    }, async (base) => {
      const notOci = await runLib(`mesh_addresses '${base}' '${echoUrl}' || true`, { routeSrc: '192.168.1.50' })
      assert.equal(notOci.status, 0, notOci.stderr)
      assert.equal(notOci.stdout, '|0.0.0.0')
      assert.equal(echoHits, 0)
    })
  })
})
