import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QQMusicClient } from './qq-client.mjs';
import { LyricsResolver, parseLrc } from './lyrics.mjs';
import { loadOrCreateCert, detectLanIps } from './certs.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

console.log('1) Testing LRC parser...');
const parsed = parseLrc('[offset:0]\n[00:12.34]故事的小黄花\n[00:16.50]从出生那年就飘着\n[00:16.50]Floating since the year I was born');
if (parsed.length !== 2 || parsed[1].trans !== 'Floating since the year I was born') {
  throw new Error('LRC parser failed: ' + JSON.stringify(parsed));
}
console.log('   OK:', parsed.length, 'lines, bilingual merge verified.');

console.log('2) Testing EC P-256 self-signed cert generation...');
const ips = detectLanIps();
const ip = ips[0]?.address || '127.0.0.1';
const cert = await loadOrCreateCert(join(__dirname, 'cache', 'test-cert.json'), ip);
if (!/^[a-f0-9]{64}$/.test(cert.fingerprint)) {
  throw new Error('Invalid fingerprint: ' + cert.fingerprint);
}
console.log('   OK: LAN IP =', ip, '| sha256 =', cert.fingerprint.slice(0, 16) + '...');

console.log('3) Testing @sansenjian/qq-music-api + LyricsResolver live lookup...');
const qq = new QQMusicClient(join(__dirname, 'cache', 'qq-session.json'));
const resolver = new LyricsResolver(join(__dirname, 'cache', 'lyrics'), join(__dirname, 'music'), qq);
const res = await resolver.resolve({ title: '晴天', artist: '周杰伦', durationMs: 269000 });
console.log('   Result:', { source: res.source, lineCount: res.lines.length, sample: res.lines.slice(0, 3) });
if (res.lines.length === 0) {
  throw new Error('LyricsResolver returned 0 lines');
}
console.log('ALL BRIDGE CHECKS PASSED!');
