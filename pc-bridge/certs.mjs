import { createHash, X509Certificate } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { networkInterfaces } from 'node:os';
import selfsigned from 'selfsigned';

export function detectLanIps() {
  const nets = networkInterfaces();
  const ips = [];
  for (const [name, list] of Object.entries(nets)) {
    for (const addr of list ?? []) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      // Skip common virtual/link-local addresses unless nothing else exists
      const isVirtual = /vEthernet|WSL|Hyper-V|VMware|VirtualBox|Loopback/i.test(name);
      const isLinkLocal = addr.address.startsWith('169.254.');
      ips.push({ name, address: addr.address, priority: (isLinkLocal ? 3 : isVirtual ? 2 : 1) });
    }
  }
  ips.sort((a, b) => a.priority - b.priority);
  return ips;
}

export async function loadOrCreateCert(cacheFile, ipAddress) {
  try {
    if (existsSync(cacheFile)) {
      const cached = JSON.parse(readFileSync(cacheFile, 'utf8'));
      if (cached.ip === ipAddress && cached.cert && cached.private && cached.expiresAt > Date.now() + 24 * 3600_000) {
        const fp = createHash('sha256').update(new X509Certificate(cached.cert).raw).digest('hex');
        return { key: cached.private, cert: cached.cert, fingerprint: fp };
      }
    }
  } catch {
    // Regenerate on invalid cache
  }

  const expiresAt = Date.now() + 30 * 24 * 3600_000;
  // Matches RayNeo @rayneo/rapp-pack DevServer certificate profile (EC P-256 + SAN IP + serverAuth)
  const pems = await selfsigned.generate(
    [{ name: 'commonName', value: 'RayNeo Lyrics HUD Bridge' }],
    {
      keyType: 'ec',
      curve: 'P-256',
      algorithm: 'sha256',
      notBeforeDate: new Date(Date.now() - 60_000),
      notAfterDate: new Date(expiresAt),
      extensions: [
        { name: 'basicConstraints', cA: false },
        { name: 'keyUsage', digitalSignature: true },
        { name: 'extKeyUsage', serverAuth: true },
        { name: 'subjectAltName', altNames: [{ type: 7, ip: ipAddress }] },
      ],
    },
  );

  const fingerprint = createHash('sha256').update(new X509Certificate(pems.cert).raw).digest('hex');
  try {
    mkdirSync(dirname(cacheFile), { recursive: true });
    writeFileSync(cacheFile, JSON.stringify({ ip: ipAddress, cert: pems.cert, private: pems.private, expiresAt }, null, 2));
  } catch {
    // Non-fatal
  }

  return { key: pems.private, cert: pems.cert, fingerprint };
}
