// Taskdesk hosted pilot (docs/hosted.md): the pure parts of the provisioner (hosted/provision.mjs). One private server per
// customer, running the unchanged open-source install: bootstrap.sh with the Taskdesk network, the update timer on the
// stable channel and memory limits. The customer owns their data: we keep no key, password, backup or copy of it
// (docs/hosted.md). No network calls here: provider adapters take an injected `http(method, path, body)`, so the tests (hosted/provision.test.mjs) run them against a fake.
//
// Nothing private lives in this file or the repo: the provider keys and each customer's one-time setup token live in the
// kit's key store, the customer records in the operator's own folder (~/.config/taskdesk-hosting).

/** The two plans of the pilot and their size at each provider (docs/hosted.md, "Sizes"). */
export const PLANS = {
  cloud: { label: 'Cloud (1 person)', contabo: { productId: 'V153', eur: 6.4, setupEur: 2 }, hetzner: { type: 'cx33', eur: 8.99, setupEur: 0 } },
  team: { label: 'Team (3+ people)', contabo: { productId: 'V155', eur: 15.5, setupEur: 0 }, hetzner: { type: 'cx53', eur: 29.99, setupEur: 0 } },
};

/** A customer's short name: lower-case letters, digits and dashes, 3 to 24 long (it names the bucket and the server). */
export function checkSlug(slug) {
  const s = String(slug || '');
  if (!/^[a-z0-9][a-z0-9-]{1,22}[a-z0-9]$/.test(s)) throw new Error(`customer name must be 3-24 of a-z, 0-9 and -, not "${s}"`);
  return s;
}

/** The key store's names for one customer's secrets (taskdesk secret set <NAME>). */
export const secretName = (slug, what) => `HOSTED_${checkSlug(slug).replace(/-/g, '_').toUpperCase()}_${what}`;

/**
 * The owner's display name goes into the user data: refuse control and line-break characters (YAML also breaks lines on
 * \r, U+0085, U+2028 and U+2029, which could add keys like bootcmd) and keep it short.
 */
export function checkOwnerName(name) {
  const s = String(name || '');
  if (!s || s.length > 60 || /[\p{C}\u0085\u2028\u2029]/u.test(s)) throw new Error('owner name must be 1-60 characters without control or line-break characters');
  return s;
}

/** The spend cap in EUR from --cap or the config (default 30); refuses what is not a positive number. */
export function capOf(flag, configured) {
  const v = flag !== undefined ? flag : configured !== undefined ? configured : 30;
  const n = typeof v === 'boolean' ? NaN : Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`the cap must be a positive amount in EUR, not ${JSON.stringify(v)}`);
  return n;
}

/**
 * Whether a server may be reinstalled for a new customer (create --reuse): only one we put into the pool, that no live
 * customer record uses, and (unless allowed for a test) not cancelled, since a cancelled server ends with the
 * customer's data at the end of its term. Returns the reason to refuse, or ''.
 */
export function reuseRefusal(inst, records = [], { allowCancelled = false } = {}) {
  if (!inst) return 'the provider does not know this server';
  if (inst.name !== POOL_NAME) return `it is named "${inst.name}", not ${POOL_NAME} (destroy --pool puts a server into the pool)`;
  const user = records.find((r) => !r.destroyedAt && String(r.instance) === String(inst.id));
  if (user) return `customer ${user.customer} still uses it`;
  if (inst.cancelDate && !allowCancelled) return `it is cancelled (ends ${inst.cancelDate}); a customer's data would end with it`;
  return '';
}

/** Whether destroy may wipe this server: it must still carry this customer's name (never another customer's server). */
export function destroyRefusal(inst, slug) {
  if (!inst) return 'the provider does not know this server';
  if (inst.name !== serverName(slug)) return `it is named "${inst.name}", not ${serverName(slug)}`;
  return '';
}

/** The server's name at the provider. */
export const serverName = (slug) => `taskdesk-${checkSlug(slug)}`;
export const POOL_NAME = 'taskdesk-pool';

/** A value for a shell env file in single quotes (the bootstrap env is read by `set -a; .`). */
const shq = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;

/** Indent a block for a cloud-config `content: |` field. */
const indent = (text, n = 6) =>
  text
    .split('\n')
    .map((l) => (l ? ' '.repeat(n) + l : l))
    .join('\n');

/**
 * The server's user data: the same cloud-config as deploy/cloud-init.yaml, plus the setup token (so we never SSH in:
 * the invite link comes back sealed through the setup relay), memory limits and the stable update channel. The
 * provider's metadata service, where the user data stays, answers only root on the server (taskdesk-metadata-guard),
 * and the token ends when the first device joins.
 */
export function userData({ claim, channel = 'stable', owner = null, installUrl = 'https://taskdesk.dev/install.sh' }) {
  if (!/^tdc1_[A-Za-z0-9_-]{22}_[A-Za-z0-9_-]{43}$/.test(String(claim || ''))) throw new Error('userData needs a setup token (tdc1_…)');
  if (!['stable', 'beta', 'edge'].includes(channel)) throw new Error(`unknown channel ${channel}`);
  const env = ['TASKDESK_NETWORK=mesh', `TASKDESK_CLAIM=${claim}`, `TASKDESK_UPDATE_CHANNEL=${channel}`, 'WITH_LIMITS=1'];
  if (owner && owner.id) env.push(`TASKDESK_OWNER_ID=${shq(owner.id)}`);
  if (owner && owner.name) env.push(`TASKDESK_OWNER_NAME=${shq(checkOwnerName(owner.name))}`);
  const files = [['/root/.taskdesk-bootstrap.env', env.join('\n') + '\n']];
  return [
    '#cloud-config',
    '# Taskdesk hosted server (docs/hosted.md). Same install as deploy/cloud-init.yaml.',
    'write_files:',
    ...files.flatMap(([path, content]) => [`  - path: ${path}`, "    permissions: '0600'", '    owner: root:root', '    content: |', indent(content.replace(/\n$/, ''))]),
    // No root password and no password SSH: providers (Contabo) set a root password of their own, which would give the
    // operator a standing way in. With no SSH key on the server, nobody logs in over SSH; break-glass is the provider's
    // console or a reinstall, with the customer's OK.
    'ssh_pwauth: false',
    'runcmd:',
    '  - [passwd, -l, root]',
    `  - [bash, -c, 'printf "PasswordAuthentication no\\\\nKbdInteractiveAuthentication no\\\\n" >/etc/ssh/sshd_config.d/05-taskdesk-hosted.conf; systemctl reload ssh || true']`,
    `  - [bash, -c, 'set -a; . /root/.taskdesk-bootstrap.env; set +a; curl -fsSL ${installUrl} | bash; rm -f /root/.taskdesk-bootstrap.env']`,
    '',
  ].join('\n');
}

/**
 * Refuse a new server when the ledger plus its first month would pass the cap. It caps what new servers start to cost
 * (each one's first month and setup fee), not the monthly bill: renewals and pooled servers are not counted.
 */
export function overCap(ledger, add, cap) {
  const spent = (ledger || []).reduce((s, e) => s + (Number(e.eur) || 0), 0);
  return spent + add > cap ? { spent, add, cap } : null;
}

// ---------- providers ----------

/**
 * Contabo (https://api.contabo.com, OpenAPI at https://api.contabo.com/api-v1.yaml). Bills at least one month, takes
 * 25 min to 3 h to deliver a new VPS, but a reinstall of one we have (the warm pool) takes about 3 minutes and keeps
 * its IP. A cancel ends it at the end of the paid term; until then `wipe` reinstalls it blank.
 */
/** The user data of a wiped server: Contabo refuses an empty one; this one only locks root, so nobody logs in. */
export const WIPED = '#cloud-config\nssh_pwauth: false\nruncmd:\n  - [passwd, -l, root]\n';

export const contabo = {
  id: 'contabo',
  image: 'd64d5c6c-9dda-4e38-8174-0ee282474d8a', // ubuntu-24.04 (standard image)
  async create(http, { plan, name, userData: ud, sshKeys = [] }) {
    const p = PLANS[plan].contabo;
    const body = { imageId: this.image, productId: p.productId, region: 'EU', period: 1, displayName: name, userData: ud, defaultUser: 'root' };
    if (sshKeys.length) body.sshKeys = sshKeys;
    const r = await http('POST', '/v1/compute/instances', body);
    const i = r.data && r.data[0];
    if (!i || !i.instanceId) throw new Error('Contabo created no instance');
    return { id: String(i.instanceId), eur: p.eur + p.setupEur };
  },
  async reinstall(http, id, { name, userData: ud, sshKeys = [] }) {
    const body = { imageId: this.image, userData: ud, defaultUser: 'root' };
    if (sshKeys.length) body.sshKeys = sshKeys;
    await http('PUT', `/v1/compute/instances/${id}`, body);
    if (name) await http('PATCH', `/v1/compute/instances/${id}`, { displayName: name });
    return { id: String(id), eur: 0 };
  },
  async get(http, id) {
    const i = (await http('GET', `/v1/compute/instances/${id}`)).data[0];
    return { id: String(i.instanceId), status: i.status, ip: (i.ipConfig && i.ipConfig.v4 && i.ipConfig.v4.ip) || '', name: i.displayName, cancelDate: i.cancelDate || null };
  },
  /** Wipe the customer's data at once (a blank reinstall), then cancel; `pool` keeps it for the next customer. */
  async destroy(http, id, { pool = false } = {}) {
    await http('PUT', `/v1/compute/instances/${id}`, { imageId: this.image, defaultUser: 'root', userData: WIPED });
    await http('PATCH', `/v1/compute/instances/${id}`, { displayName: pool ? POOL_NAME : 'taskdesk-cancelled' });
    if (!pool) {
      // A server cancelled before (e.g. a pooled one) refuses a second cancel: that is fine, it ends anyway.
      const before = await this.get(http, id).catch(() => null);
      if (!(before && before.cancelDate)) await http('POST', `/v1/compute/instances/${id}/cancel`, {});
    }
    return { wiped: true, cancelled: !pool };
  },
  /** Servers with this display name (to find one whose create call failed after the provider made it). */
  async findByName(http, name) {
    const r = await http('GET', `/v1/compute/instances?displayName=${encodeURIComponent(name)}&size=50`);
    return (r.data || []).filter((i) => i.displayName === name).map((i) => String(i.instanceId));
  },
  async addSshKey(http, name, publicKey) {
    const r = await http('POST', '/v1/secrets', { name, value: publicKey, type: 'ssh' });
    return r.data[0].secretId;
  },
  async dropSshKey(http, id) {
    await http('DELETE', `/v1/secrets/${id}`);
  },
};

/** Hetzner Cloud (https://docs.hetzner.cloud): hourly billing, ready in about a minute; DELETE ends it at once. */
export const hetzner = {
  id: 'hetzner',
  async create(http, { plan, name, userData: ud, sshKeys = [] }) {
    const p = PLANS[plan].hetzner;
    const r = await http('POST', '/servers', { name, server_type: p.type, image: 'ubuntu-24.04', location: 'nbg1', user_data: ud, ssh_keys: sshKeys.map(Number), labels: { taskdesk: 'hosted' } });
    return { id: String(r.server.id), eur: p.eur + p.setupEur };
  },
  async reinstall() {
    throw new Error('Hetzner has no warm pool (servers are ready in a minute): create a new one');
  },
  async get(http, id) {
    const s = (await http('GET', `/servers/${id}`)).server;
    return { id: String(s.id), status: s.status, ip: (s.public_net && s.public_net.ipv4 && s.public_net.ipv4.ip) || '', name: s.name, cancelDate: null };
  },
  async destroy(http, id) {
    await http('DELETE', `/servers/${id}`);
    return { wiped: true, cancelled: true };
  },
  async findByName(http, name) {
    const r = await http('GET', `/servers?name=${encodeURIComponent(name)}`);
    return (r.servers || []).map((x) => String(x.id));
  },
  async addSshKey(http, name, publicKey) {
    return String((await http('POST', '/ssh_keys', { name, public_key: publicKey })).ssh_key.id);
  },
  async dropSshKey(http, id) {
    await http('DELETE', `/ssh_keys/${id}`);
  },
};

export const PROVIDERS = { contabo, hetzner };

/** Whether an instance is up: Contabo says running, Hetzner running; both need an IP. */
export const isUp = (inst) => inst && inst.status === 'running' && Boolean(inst.ip);
