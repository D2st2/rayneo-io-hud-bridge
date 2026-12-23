import { createHash, X509Certificate } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { networkInterfaces } from 'node:os';
import selfsigned from 'selfsigned';

const VIRTUAL_NIC_RE =
  /vEthernet|WSL|Hyper-V|VMware|VirtualBox|Loopback|Tailscale|ZeroTier|Clash|Mihomo|Meta|Wintun|TAP-Windows|OpenVPN|WireGuard|Radmin|Hamachi|Docker|蓝牙|Bluetooth/i;
const WIFI_NIC_RE = /WLAN|Wi-Fi|WiFi|Wireless|无线/i;

export function detectLanIps() {
  const nets = networkInterfaces();
  const ips = [];
  for (const [name, list] of Object.entries(nets)) {
    for (const addr of list ?? []) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      const isLinkLocal = addr.address.startsWith('169.254.');
      const isVirtual = VIRTUAL_NIC_RE.test(name);
      const isWifi = WIFI_NIC_RE.test(name);
      // Priority: 1=Wi-Fi, 2=Physical Ethernet/other, 3=Virtual, 4=Link-local
      const priority = isLinkLocal ? 4 : isVirtual ? 3 : isWifi ? 1 : 2;
      ips.push({ name, address: addr.address, priority, isVirtual, isLinkLocal });
    }
  }
  ips.sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name, 'zh-CN'));
  return ips;
}

function normalizeIpList(ipOrList) {
  const raw = Array.isArray(ipOrList) ? ipOrList : [ipOrList];
  const uniq = new Set();
  for (const item of raw) {
    const ip = String(item || '').trim();
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) uniq.add(ip);
  }
  if (uniq.size === 0) uniq.add('127.0.0.1');
  return Array.from(uniq).sort();
}

export async function loadOrCreateCert(cacheFile, ipOrList) {
  const ips = normalizeIpList(ipOrList);
  try {
    if (existsSync(cacheFile)) {
      const cached = JSON.parse(readFileSync(cacheFile, 'utf8'));
      const cachedIps = Array.isArray(cached.ips)
        ? cached.ips
        : cached.ip
          ? [cached.ip]
          : [];
      const coversAll = ips.every(ip => cachedIps.includes(ip));
      if (coversAll && cached.cert && cached.private && cached.expiresAt > Date.now() + 24 * 3600_000) {
        const fp = createHash('sha256').update(new X509Certificate(cached.cert).raw).digest('hex');
        return { key: cached.private, cert: cached.cert, fingerprint: fp, ips: cachedIps };
      }
    }
  } catch {
    // Regenerate on invalid cache
  }

  const expiresAt = Date.now() + 30 * 24 * 3600_000;
  // Matches RayNeo @rayneo/rapp-pack DevServer certificate profile (EC P-256 + Multi-IP SAN + serverAuth)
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
        { name: 'subjectAltName', altNames: ips.map(ip => ({ type: 7, ip })) },
      ],
    },
  );

  const fingerprint = createHash('sha256').update(new X509Certificate(pems.cert).raw).digest('hex');
  try {
    mkdirSync(dirname(cacheFile), { recursive: true });
    writeFileSync(
      cacheFile,
      JSON.stringify({ ip: ips[0], ips, cert: pems.cert, private: pems.private, expiresAt }, null, 2),
    );
  } catch {
    // Non-fatal
  }

  return { key: pems.private, cert: pems.cert, fingerprint, ips };
}
