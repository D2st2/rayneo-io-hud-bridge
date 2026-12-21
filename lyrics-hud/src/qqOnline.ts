import { Buffer, fetch, files, https } from 'rapp'
import { decodeHtmlEntities, mergeTranslation, parseLrc } from './lrc'
import type { LyricLine, QQPlaylistItem, QQSession, QQTrackItem } from './types'

const WX_APPID = 'wx48db31d50e334801'
const WX_REDIRECT_URI = 'https://y.qq.com/portal/wx_redirect.html?login_type=2&surl=https://y.qq.com/'
const QQ_REDIRECT_URI = 'https://y.qq.com/portal/wx_redirect.html?login_type=1&surl=https://y.qq.com/'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
const GUID = '1429839143'

interface RawHttpsResponse {
  statusCode: number
  headers: Record<string, string | string[] | undefined>
  setCookies: string[]
  body: Buffer
}

function httpsRequestRaw(
  urlStr: string,
  options?: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array; timeoutMs?: number },
): Promise<RawHttpsResponse> {
  return new Promise((resolve, reject) => {
    const safeUrl = urlStr.replace(/^http:\/\//i, 'https://')
    const urlMatch = safeUrl.match(/^https:\/\/([^/:?#]+)(?::(\d+))?([^#]*)/i)
    if (!urlMatch) {
      reject(new Error('无效 HTTPS 地址: ' + safeUrl))
      return
    }
    const hostname = urlMatch[1]
    const port = urlMatch[2] ? Number(urlMatch[2]) : 443
    const reqPath = urlMatch[3] || '/'
    const bodyBuf =
      options?.body === undefined
        ? undefined
        : typeof options.body === 'string'
          ? Buffer.from(options.body, 'utf8')
          : Buffer.from(options.body)

    const headers: Record<string, string> = {
      'User-Agent': UA,
      ...(options?.headers || {}),
    }
    if (bodyBuf && !headers['Content-Length'] && !headers['content-length']) {
      headers['Content-Length'] = String(bodyBuf.byteLength)
    }

    const req = https.request(
      {
        hostname,
        port,
        path: reqPath.startsWith('/') ? reqPath : '/' + reqPath,
        method: options?.method || 'GET',
        headers,
      },
      res => {
        const chunks: Buffer[] = []
        res.on('data', chunk => {
          if (Buffer.isBuffer(chunk)) chunks.push(chunk)
          else if (typeof chunk === 'string') chunks.push(Buffer.from(chunk, 'utf8'))
          else chunks.push(Buffer.from(chunk as Uint8Array))
        })
        res.on('end', () => {
          const distinct = res.headersDistinct?.['set-cookie']
          const fallbackRaw = res.headers['set-cookie']
          const setCookies = Array.isArray(distinct) && distinct.length > 0
            ? distinct
            : Array.isArray(fallbackRaw)
              ? fallbackRaw
              : typeof fallbackRaw === 'string'
                ? [fallbackRaw]
                : []
          resolve({
            statusCode: res.statusCode || 0,
            headers: res.headers as Record<string, string | string[] | undefined>,
            setCookies,
            body: Buffer.concat(chunks),
          })
        })
        res.on('error', err => reject(err))
      },
    )

    req.setTimeout(options?.timeoutMs ?? 15000, () => {
      req.destroy(new Error('请求超时'))
    })
    req.on('error', err => reject(err))
    if (bodyBuf) req.write(bodyBuf)
    req.end()
  })
}

function hash33(input: string): number {
  let e = 0
  for (let i = 0; i < input.length; i += 1) {
    e += (e << 5) + input.charCodeAt(i)
  }
  return e & 2147483647
}

function getGtk(skey: string): number {
  let hash = 5381
  for (let i = 0; i < skey.length; i += 1) {
    hash += (hash << 5) + skey.charCodeAt(i)
  }
  return hash & 2147483647
}

function randomUuidUpper(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'
    .replace(/[xy]/g, c => {
      const r = (Math.random() * 16) | 0
      const v = c === 'x' ? r : (r & 3) | 8
      return v.toString(16)
    })
    .toUpperCase()
}

function appendCookiesToMap(cookieMap: Map<string, string>, setCookies: readonly string[]): void {
  for (const header of setCookies) {
    // Support both single header per cookie and comma-joined Set-Cookie strings
    const parts = header.split(/,(?=\s*[a-zA-Z0-9_]+=)/)
    for (const part of parts) {
      const pair = part.split(';')[0]?.trim() || ''
      const eq = pair.indexOf('=')
      if (eq > 0) {
        const name = pair.slice(0, eq).trim()
        const val = pair.slice(eq + 1).trim()
        if (name && val) cookieMap.set(name, `${name}=${val}`)
      }
    }
  }
}

function buildMultipartForm(fields: Record<string, string>): { contentType: string; body: string } {
  const boundary = `----RayNeoQQAuth${Date.now().toString(16)}`
  const lines: string[] = []
  for (const [k, v] of Object.entries(fields)) {
    lines.push(`--${boundary}`)
    lines.push(`Content-Disposition: form-data; name="${k}"`)
    lines.push('')
    lines.push(v)
  }
  lines.push(`--${boundary}--`)
  lines.push('')
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: lines.join('\r\n'),
  }
}

// Whitelisted HTTPS CDN mirrors declared in manifest.json networkHosts
const HTTPS_AUDIO_HOSTS = [
  'https://aqqmusic.tc.qq.com/',
  'https://ws.stream.qqmusic.qq.com/',
  'https://dl.stream.qqmusic.qq.com/',
  'https://isure.stream.qqmusic.qq.com/',
]

const QUALITY_PROFILES_MP3_FIRST: ReadonlyArray<{ prefix: string; suffix: string; ext: 'mp3' | 'm4a' }> = [
  { prefix: 'M500', suffix: '.mp3', ext: 'mp3' }, // 128kbps MP3 (best for audioPlayback)
  { prefix: 'C400', suffix: '.m4a', ext: 'm4a' }, // AAC M4A fallback
]

const QUALITY_PROFILES_M4A_FIRST: ReadonlyArray<{ prefix: string; suffix: string; ext: 'mp3' | 'm4a' }> = [
  { prefix: 'C400', suffix: '.m4a', ext: 'm4a' }, // audio/mp4 progressive Range 206 (native iOS AVPlayer!)
  { prefix: 'M500', suffix: '.mp3', ext: 'mp3' }, // 128kbps MP3 fallback
]

function parsePlaylistSongCount(item: Record<string, unknown>): number {
  for (const key of ['num0', 'song_cnt', 'songnum', 'song_count', 'total_song_num', 'songCount', 'count']) {
    const val = Number(item[key])
    if (Number.isFinite(val) && val > 0) return Math.floor(val)
  }
  const sub = String(item.subtitle || item.sub_title || item.desc || '')
  const match = sub.match(/(\d+)\s*首/)
  if (match) return Number(match[1]) || 0
  return 0
}

function extractSingerNames(singer: unknown): string {
  if (typeof singer === 'string') return singer
  if (Array.isArray(singer)) {
    return singer
      .map(item => {
        const obj = item as Record<string, unknown>
        return String(obj?.name || obj?.title || '')
      })
      .filter(Boolean)
      .join(' / ')
  }
  return ''
}

function maybeDecodeBase64Lrc(raw: string): string {
  if (!raw) return ''
  // Already looks like LRC text
  if (raw.includes('[00:') || raw.includes('[ti:') || raw.includes('\n')) {
    return decodeHtmlEntities(raw)
  }
  try {
    const decoded = Buffer.from(raw, 'base64').toString('utf8')
    if (decoded.includes('[') && decoded.includes(']')) {
      return decodeHtmlEntities(decoded)
    }
  } catch {}
  return decodeHtmlEntities(raw)
}

export function parseCookieToSession(rawCookie: string): QQSession | null {
  const cookie = rawCookie.trim()
  if (!cookie) return null
  const uinMatch = cookie.match(/(?:^|;\s*)(?:uin|p_uin|qqmusic_uin|wxuin)=o?0*(\d+)/i)
  const keyMatch = cookie.match(/(?:^|;\s*)(?:qqmusic_key|qm_keyst|musickey)=([^;\s]+)/i)
  const uin = uinMatch?.[1] || ''
  const musickey = keyMatch?.[1] || ''
  if (!uin && !musickey) return null
  const normalizedCookie = cookie.includes('qqmusic_key=') || !musickey
    ? cookie
    : `${cookie}; qqmusic_key=${musickey}`
  return {
    uin,
    musickey,
    cookie: normalizedCookie,
    updatedAt: Date.now(),
  }
}

export interface QQLoginQrBundle {
  qrsig: string
  ptqrtoken: number
  localPath: string
  imageBytes: Uint8Array
}

export interface WechatQrBundle {
  uuid: string
  localPath: string
  imageBytes: Uint8Array
}

export interface LoginPollResult {
  status: 'waiting' | 'scanned' | 'expired' | 'refused' | 'success'
  message: string
  session?: QQSession
}

/**
 * Step 1 of standalone QQ QR Login: fetch ptqrshow PNG + qrsig cookie directly inside rApp.
 */
export async function fetchQQLoginQr(): Promise<QQLoginQrBundle> {
  const qrUrl =
    'https://ssl.ptlogin2.qq.com/ptqrshow?appid=716027609&e=2&l=M&s=3&d=72&v=4' +
    `&t=${Math.random()}&daid=383&pt_3rd_aid=100497308&u1=https%3A%2F%2Fgraph.qq.com%2Foauth2.0%2Flogin_jump`
  const res = await httpsRequestRaw(qrUrl, {
    headers: { Referer: 'https://xui.ptlogin2.qq.com/' },
  })
  if (res.statusCode < 200 || res.statusCode >= 300 || res.body.byteLength < 100) {
    throw new Error(`获取 QQ 二维码失败 (HTTP ${res.statusCode})`)
  }
  const cookieMap = new Map<string, string>()
  appendCookiesToMap(cookieMap, res.setCookies)
  const qrsigPair = cookieMap.get('qrsig') || ''
  const qrsig = qrsigPair.startsWith('qrsig=') ? qrsigPair.slice('qrsig='.length) : ''
  if (!qrsig) throw new Error('未获取到 QQ 登录凭证 qrsig')

  await files.promises.mkdir('qr', { recursive: true })
  const localPath = 'qr/qq_login.png'
  await files.promises.writeFile(localPath, res.body)
  return {
    qrsig,
    ptqrtoken: hash33(qrsig),
    localPath,
    imageBytes: new Uint8Array(res.body),
  }
}

/**
 * Step 2 of standalone QQ QR Login: poll ptqrlogin, verify check_sig, authorize OAuth code, and exchange QQLogin session.
 */
export async function pollQQLoginOnce(qrsig: string, ptqrtoken: number): Promise<LoginPollResult> {
  const pollUrl =
    'https://ssl.ptlogin2.qq.com/ptqrlogin?u1=https%3A%2F%2Fgraph.qq.com%2Foauth2.0%2Flogin_jump' +
    `&ptqrtoken=${ptqrtoken}&ptredirect=0&h=1&t=1&g=1&from_ui=1&ptlang=2052` +
    `&action=0-0-${Date.now()}&js_ver=23111510&js_type=1` +
    '&login_sig=du-YS1h8*0GqVqcrru0pXkpwVg2DYw-DtbFulJ62IgPf6vfiJe*4ONVrYc5hMUNE' +
    '&pt_uistyle=40&aid=716027609&daid=383&pt_3rd_aid=100497308' +
    '&o1vId=3674fc47871e9c407d8838690b355408&pt_js_version=v1.48.1'

  const res = await httpsRequestRaw(pollUrl, {
    headers: {
      Cookie: `qrsig=${qrsig}`,
      Referer: 'https://xui.ptlogin2.qq.com/',
    },
  })
  const text = res.body.toString('utf8')

  if (text.includes('已失效') || text.includes("ptuiCB('65'")) {
    return { status: 'expired', message: 'QQ 二维码已过期，请重新点击「QQ 扫码登录」' }
  }
  if (text.includes('认证中') || text.includes("ptuiCB('67'")) {
    return { status: 'scanned', message: '已扫码！请在手机 QQ 中点击「确认登录」' }
  }
  if (text.includes('已取消') || text.includes("ptuiCB('68'")) {
    return { status: 'refused', message: '已在手机 QQ 中取消登录' }
  }
  if (!text.includes('登录成功') && !text.includes("ptuiCB('0'")) {
    return { status: 'waiting', message: '等待扫码（截屏或点「保存二维码」→ 打开 QQ 扫相册确认）' }
  }

  // Confirmed! Complete check_sig -> OAuth authorize -> QQConnectLogin.LoginServer.QQLogin
  const cookieMap = new Map<string, string>()
  appendCookiesToMap(cookieMap, res.setCookies)

  const urlMatch = text.match(/'(https?:\/\/[^']+)'/)
  const checkSigUrl = urlMatch?.[1]
  if (!checkSigUrl) throw new Error('登录确认缺少 check_sig 回调地址')

  const checkSigRes = await httpsRequestRaw(checkSigUrl, {
    headers: { Cookie: Array.from(cookieMap.values()).join('; ') },
  })
  appendCookiesToMap(cookieMap, checkSigRes.setCookies)

  const pSkeyPair = cookieMap.get('p_skey') || ''
  const pSkey = pSkeyPair.startsWith('p_skey=') ? pSkeyPair.slice('p_skey='.length) : ''
  if (!pSkey) throw new Error('QQ 签名验证未返回 p_skey')
  const gtk = getGtk(pSkey)

  const form = buildMultipartForm({
    response_type: 'code',
    client_id: '100497308',
    redirect_uri: QQ_REDIRECT_URI,
    scope: 'get_user_info,get_app_friends',
    state: 'state',
    switch: '',
    from_ptlogin: '1',
    src: '1',
    update_auth: '1',
    openapi: '1010_1030',
    g_tk: String(gtk),
    auth_time: String(Date.now()),
    ui: randomUuidUpper(),
  })

  const authRes = await httpsRequestRaw('https://graph.qq.com/oauth2.0/authorize', {
    method: 'POST',
    headers: {
      'Content-Type': form.contentType,
      Cookie: Array.from(cookieMap.values()).join('; '),
      Referer: 'https://graph.qq.com/',
    },
    body: form.body,
  })
  appendCookiesToMap(cookieMap, authRes.setCookies)

  const locHeader = authRes.headers['location']
  const location = Array.isArray(locHeader) ? locHeader[0] : String(locHeader || '')
  const codeMatch = location.match(/[?&]code=([^&]+)/)
  const code = codeMatch?.[1]
  if (!code) throw new Error(`QQ 授权未返回 code (HTTP ${authRes.statusCode})`)

  const loginBody = JSON.stringify({
    comm: { g_tk: gtk, platform: 'yqq', ct: 24, cv: 0 },
    req: {
      module: 'QQConnectLogin.LoginServer',
      method: 'QQLogin',
      param: { code },
    },
  })
  const loginRes = await httpsRequestRaw('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: Array.from(cookieMap.values()).join('; '),
      Referer: 'https://y.qq.com/',
    },
    body: loginBody,
  })
  appendCookiesToMap(cookieMap, loginRes.setCookies)

  const loginText = loginRes.body.toString('utf8')
  let jsonData: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(loginText || '{}') as { req?: { data?: Record<string, unknown> } }
    jsonData = parsed.req?.data || {}
  } catch {}

  const idMatch = loginText.match(/"strMusicid"\s*:\s*"(\d+)"/) || loginText.match(/"musicid"\s*:\s*(\d+)/)
  const rawUinCookie = cookieMap.get('qqmusic_uin') || cookieMap.get('uin') || cookieMap.get('p_uin') || ''
  const uinFromCookie = rawUinCookie.replace(/^[^=]+=/, '').replace(/^o0*/i, '')
  const uin = idMatch?.[1] || String(jsonData.strMusicid || jsonData.musicid || '') || uinFromCookie

  const rawKeyCookie = cookieMap.get('qqmusic_key') || cookieMap.get('qm_keyst') || ''
  const keyFromCookie = rawKeyCookie.replace(/^[^=]+=/, '')
  const musickey = String(jsonData.musickey || '') || keyFromCookie

  if (uin) {
    cookieMap.set('uin', `uin=${uin}`)
    cookieMap.set('qqmusic_uin', `qqmusic_uin=${uin}`)
  }
  if (musickey) {
    cookieMap.set('qqmusic_key', `qqmusic_key=${musickey}`)
    cookieMap.set('qm_keyst', `qm_keyst=${musickey}`)
  }
  if (typeof jsonData.encryptUin === 'string' && jsonData.encryptUin) {
    cookieMap.set('euin', `euin=${jsonData.encryptUin}`)
  }

  const fullCookie = Array.from(cookieMap.values()).join('; ')
  if (!uin && !musickey) throw new Error('QQ 换取 QQ 音乐登录态失败')

  return {
    status: 'success',
    message: 'QQ 登录成功！',
    session: {
      uin,
      musickey,
      cookie: fullCookie,
      updatedAt: Date.now(),
    },
  }
}

/**
 * Step 1 of standalone WeChat QR Login: get uuid & save QR image to sandbox 'qr/wx_login.jpg'.
 */
export async function fetchWechatLoginQr(): Promise<WechatQrBundle> {
  const pageUrl =
    `https://open.weixin.qq.com/connect/qrconnect?appid=${WX_APPID}` +
    `&redirect_uri=${encodeURIComponent(WX_REDIRECT_URI)}` +
    '&response_type=code&scope=snsapi_login&state=qqmusic'

  const res = await fetch(pageUrl, {
    headers: { Referer: 'https://y.qq.com/', 'User-Agent': UA },
  })
  if (!res.ok) throw new Error(`微信登录页请求失败 (${res.status})`)
  const html = await res.text()
  const uuidMatch =
    html.match(/connect\/qrcode\/([\w=-]{8,})/) ||
    html.match(/"uuid"\s*:\s*"([\w=-]{8,})"/) ||
    html.match(/uuid=([\w=-]{8,})["'&;\s]/)
  const uuid = uuidMatch?.[1]
  if (!uuid) throw new Error('未能解析微信二维码 UUID')

  const imgRes = await httpsRequestRaw(`https://open.weixin.qq.com/connect/qrcode/${uuid}`, {
    headers: { Referer: 'https://open.weixin.qq.com/connect/qrconnect' },
  })
  if (imgRes.statusCode < 200 || imgRes.statusCode >= 300 || imgRes.body.byteLength < 100) {
    throw new Error(`微信二维码下载失败 (HTTP ${imgRes.statusCode})`)
  }
  await files.promises.mkdir('qr', { recursive: true })
  const localPath = 'qr/wx_login.jpg'
  await files.promises.writeFile(localPath, imgRes.body)
  return { uuid, localPath, imageBytes: new Uint8Array(imgRes.body) }
}

/**
 * Step 2 of standalone WeChat QR Login: poll status and exchange code for QQ Music session.
 */
export async function pollWechatLoginOnce(uuid: string): Promise<LoginPollResult> {
  const pollUrl = `https://lp.open.weixin.qq.com/connect/l/qrconnect?uuid=${encodeURIComponent(uuid)}&_=${Date.now()}`
  const res = await fetch(pollUrl, {
    headers: { Referer: 'https://open.weixin.qq.com/', 'User-Agent': UA },
  })
  const text = await res.text()
  const m = text.match(/window\.wx_errcode=(\d+);window\.wx_code='([^']*)'/)
  const errcode = m?.[1] || ''
  const code = m?.[2] || ''

  if (errcode === '405' && code) {
    const session = await exchangeWechatCode(code)
    return { status: 'success', message: '微信登录成功', session }
  }
  if (errcode === '404') return { status: 'scanned', message: '已扫码，请在微信点击确认登录' }
  if (errcode === '402') return { status: 'expired', message: '二维码已失效，请重新获取' }
  if (errcode === '403') return { status: 'refused', message: '已取消登录' }
  return { status: 'waiting', message: '等待扫码（可截屏或导出后在微信扫相册）' }
}

async function exchangeWechatCode(code: string): Promise<QQSession> {
  const body = JSON.stringify({
    comm: { tmeLoginType: 1, ct: 24, cv: 0, platform: 'yqq' },
    req: {
      module: 'music.login.LoginServer',
      method: 'Login',
      param: { code, strAppid: WX_APPID },
    },
  })
  const res = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: 'https://y.qq.com/',
      'User-Agent': UA,
    },
    body,
  })
  const rawText = await res.text()
  const parsed = JSON.parse(rawText || '{}') as Record<string, unknown>
  const req = parsed.req as { code?: number; data?: Record<string, unknown> } | undefined
  if (Number(parsed.code) !== 0 || Number(req?.code) !== 0) {
    throw new Error(`换取登录态失败 (code=${String(req?.code ?? parsed.code)})`)
  }
  const data = req?.data || {}
  const idMatch = rawText.match(/"strMusicid"\s*:\s*"(\d+)"/) || rawText.match(/"musicid"\s*:\s*(\d+)/)
  const uin = idMatch?.[1] || String(data.strMusicid || data.musicid || '')
  const musickey = String(data.musickey || '')
  if (!uin || !musickey) throw new Error('登录返回缺少 uin/musickey')

  const pairs = [
    `uin=${uin}`,
    `qqmusic_uin=${uin}`,
    `qqmusic_key=${musickey}`,
    `qm_keyst=${musickey}`,
    `tmeLoginType=${String(data.loginType ?? 1)}`,
  ]
  if (data.encryptUin) pairs.push(`euin=${String(data.encryptUin)}`)
  return {
    uin,
    musickey,
    cookie: pairs.join('; '),
    updatedAt: Date.now(),
  }
}

export const BUILTIN_CHARTS: readonly QQPlaylistItem[] = [
  { disstid: 'toplist:26', name: '🔥 QQ 音乐热歌榜（免登录）', songCount: 30 },
  { disstid: 'toplist:27', name: '✨ QQ 音乐新歌榜（免登录）', songCount: 30 },
]

/**
 * Fetch user's Liked Songs ("我喜欢") + created playlists directly from QQ Music.
 */
export async function fetchUserPlaylistsDirect(session: QQSession | null): Promise<QQPlaylistItem[]> {
  const result: QQPlaylistItem[] = []
  if (session && session.uin && session.cookie) {
    try {
      const uinNum = Number.parseInt(session.uin, 10) || 0
      const qs =
        `_=${Date.now()}&cv=4747474&ct=24&format=json&inCharset=utf-8&outCharset=utf-8` +
        `&notice=0&platform=yqq.json&needNewCode=0&uin=${uinNum}&g_tk_new_20200303=0&g_tk=0` +
        `&cid=205360838&userid=${uinNum}&reqfrom=1&reqtype=0&hostUin=0&loginUin=${uinNum}`
      const res = await fetch(`https://c6.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?${qs}`, {
        headers: {
          Referer: `https://y.qq.com/portal/profile.html?uin=${session.uin}`,
          Cookie: session.cookie,
          'User-Agent': UA,
        },
      })
      const payload = JSON.parse(await res.text()) as {
        code?: number
        data?: {
          mymusic?: Array<Record<string, unknown>>
          mydiss?: { list?: Array<Record<string, unknown>> }
        }
      }

      // 1. "我喜欢" (mymusic[0])
      const mymusic = payload?.data?.mymusic
      if (Array.isArray(mymusic)) {
        for (const item of mymusic) {
          const id = String(item.id || '')
          if (id && id !== '0') {
            result.push({
              disstid: id,
              name: `❤️ ${String(item.title || '我喜欢的音乐')}`,
              songCount: parsePlaylistSongCount(item),
              subtitle: typeof item.subtitle === 'string' ? item.subtitle : undefined,
            })
          }
        }
      }

      // 2. Created playlists (mydiss.list)
      const created = payload?.data?.mydiss?.list
      if (Array.isArray(created)) {
        for (const p of created) {
          const id = String(p.dissid || p.tid || p.id || '')
          if (!id || id === '0' || result.some(x => x.disstid === id)) continue
          result.push({
            disstid: id,
            name: String(p.title || p.dissname || '我的歌单'),
            songCount: parsePlaylistSongCount(p),
            subtitle: typeof p.subtitle === 'string' ? p.subtitle : undefined,
          })
        }
      }
    } catch {
      // Still return built-in charts below
    }
  }

  for (const chart of BUILTIN_CHARTS) result.push(chart)
  return result
}

function normalizeMusicuTrack(raw: Record<string, unknown>, idx: number): QQTrackItem {
  const fileObj = raw.file as Record<string, unknown> | undefined
  const payObj = raw.pay as Record<string, unknown> | undefined
  const mid = String(raw.mid || raw.songmid || '')
  return {
    index: idx,
    songmid: mid,
    songid: Number(raw.id || raw.songid || 0),
    mediaMid: String(fileObj?.media_mid || raw.strMediaMid || mid),
    title: String(raw.title || raw.name || raw.songname || ''),
    artist: extractSingerNames(raw.singer),
    durationMs: Number(raw.interval || 0) * 1000,
    isVip: Number(payObj?.pay_play ?? 0) === 1,
  }
}

async function fetchRadarTracksDirect(session: QQSession | null, page = 1): Promise<QQTrackItem[]> {
  const body = JSON.stringify({
    comm: { ct: 24, cv: 4747474, format: 'json', uin: session?.uin || '0' },
    radar: {
      module: 'music.recommend.TrackRelationServer',
      method: 'GetRadarSong',
      param: { Page: page, ReqType: 0, FavSongs: [], EntranceSongs: [] },
    },
  })
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Referer: 'https://y.qq.com/',
    'User-Agent': UA,
  }
  if (session?.cookie) headers.Cookie = session.cookie
  const res = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', { method: 'POST', headers, body })
  const json = JSON.parse(await res.text()) as {
    radar?: { data?: { VecSongs?: Array<{ Track?: Record<string, unknown> } & Record<string, unknown>> } }
  }
  const vec = json?.radar?.data?.VecSongs ?? []
  return vec
    .map((entry, idx) => normalizeMusicuTrack((entry.Track || entry) as Record<string, unknown>, idx))
    .filter(t => t.songmid)
}

/**
 * Fetch QQ Music "For You" (猜你喜欢 · 沉浸刷歌) tracks via MbTrackRadioSvr with GetRadarSong fallback.
 */
export async function fetchForYouTracksDirect(session: QQSession | null, seedPage = 1): Promise<QQTrackItem[]> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Referer: 'https://y.qq.com/',
    'User-Agent': UA,
  }
  if (session?.cookie) headers.Cookie = session.cookie

  // 1. Primary: Official QQ Music "猜你喜欢" Radio (id=99) when logged in
  if (session?.cookie) {
    try {
      const body = JSON.stringify({
        comm: { ct: 24, cv: 4747474, format: 'json', uin: session.uin || '0' },
        radio: {
          module: 'music.radioProxy.MbTrackRadioSvr',
          method: 'get_radio_track',
          param: { id: 99, num: 25, from: 0, scene: 0, song_ids: [] },
        },
      })
      const res = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', { method: 'POST', headers, body })
      const json = JSON.parse(await res.text()) as {
        radio?: { code?: number; data?: { tracks?: Array<Record<string, unknown>> } }
      }
      const list = json?.radio?.data?.tracks ?? []
      const mapped = list.map((item, idx) => normalizeMusicuTrack(item, idx)).filter(t => t.songmid)
      if (mapped.length > 0) return mapped
    } catch {}
  }

  // 2. Fallback: Personalized Radar ("猜你喜欢" Radar stream)
  const collected: QQTrackItem[] = []
  const seen = new Set<string>()
  for (let p = seedPage; p < seedPage + 3; p += 1) {
    try {
      const batch = await fetchRadarTracksDirect(session, p)
      for (const item of batch) {
        if (seen.has(item.songmid)) continue
        seen.add(item.songmid)
        collected.push({ ...item, index: collected.length })
      }
      if (collected.length >= 25) break
    } catch {
      break
    }
  }
  return collected
}

/**
 * Fetch QQ Music "Daily 30" (每日 30 首) via RecommendFeed dynamic daily playlist with Radar 30 fallback.
 */
export async function fetchDaily30TracksDirect(session: QQSession | null): Promise<QQTrackItem[]> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Referer: 'https://y.qq.com/',
    'User-Agent': UA,
  }
  if (session?.cookie) headers.Cookie = session.cookie

  // 1. Primary: Query RecommendFeed for user's Daily 30 dynamic disstid
  try {
    const body = JSON.stringify({
      comm: { ct: 24, cv: 4747474, format: 'json', uin: session?.uin || '0' },
      feed: {
        module: 'music.recommend.RecommendFeed',
        method: 'get_recommend_feed',
        param: { direction: 0, page: 1, v_cache: [], v_uniq: [], s_num: 0 },
      },
    })
    const res = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', { method: 'POST', headers, body })
    const json = JSON.parse(await res.text()) as {
      feed?: {
        data?: {
          v_shelf?: Array<{
            v_niche?: Array<{
              v_card?: Array<{ id?: string | number; title?: string; jumptype?: number; miscellany?: Record<string, unknown> }>
            }>
          }>
        }
      }
    }
    const shelves = json?.feed?.data?.v_shelf ?? []
    const allCards: Array<{ id: string; title: string; jumptype: number }> = []
    for (const s of shelves) {
      for (const n of s.v_niche ?? []) {
        for (const c of n.v_card ?? []) {
          const id = String(c.id || '')
          if (/^\d{5,}$/.test(id)) {
            allCards.push({ id, title: String(c.title || ''), jumptype: Number(c.jumptype || 0) })
          }
        }
      }
    }
    const dailyCard =
      allCards.find(c => /每日\s*30|Daily\s*30|每日推荐/i.test(c.title)) ||
      allCards.find(c => c.jumptype === 10014)
    if (dailyCard) {
      const tracks = await fetchPlaylistTracksDirect(dailyCard.id, session)
      if (tracks.length > 0) return tracks.slice(0, 30)
    }
  } catch {}

  // 2. Fallback: 30 personalized Radar recommendations
  const collected: QQTrackItem[] = []
  const seen = new Set<string>()
  for (let p = 1; p <= 4; p += 1) {
    try {
      const batch = await fetchRadarTracksDirect(session, p)
      for (const item of batch) {
        if (seen.has(item.songmid)) continue
        seen.add(item.songmid)
        collected.push({ ...item, index: collected.length })
        if (collected.length >= 30) return collected
      }
    } catch {
      break
    }
  }
  return collected
}

/**
 * Fetch tracks for a user playlist (disstid) OR a built-in QQ TopList ('toplist:26').
 */
export async function fetchPlaylistTracksDirect(
  disstid: string,
  session: QQSession | null,
): Promise<QQTrackItem[]> {
  if (disstid === 'special:foryou') {
    return fetchForYouTracksDirect(session, 1)
  }
  if (disstid === 'special:daily30') {
    return fetchDaily30TracksDirect(session)
  }
  if (disstid.startsWith('toplist:')) {
    const topId = Number(disstid.slice('toplist:'.length)) || 26
    const body = JSON.stringify({
      comm: { ct: 24, cv: 4747474, format: 'json', uin: session?.uin || '0' },
      toplist: {
        module: 'musicToplist.ToplistInfoServer',
        method: 'GetDetail',
        param: { topId, offset: 0, num: 45 },
      },
    })
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Referer: 'https://y.qq.com/',
      'User-Agent': UA,
    }
    if (session?.cookie) headers.Cookie = session.cookie
    const res = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', { method: 'POST', headers, body })
    const json = JSON.parse(await res.text()) as {
      toplist?: { data?: { songInfoList?: Array<Record<string, unknown>> } }
    }
    const list = json?.toplist?.data?.songInfoList ?? []
    const mapped: QQTrackItem[] = list
      .map((item, idx) => {
        const fileObj = item.file as Record<string, unknown> | undefined
        const payObj = item.pay as Record<string, unknown> | undefined
        const mid = String(item.mid || item.songmid || '')
        return {
          index: idx,
          songmid: mid,
          songid: Number(item.id || 0),
          mediaMid: String(fileObj?.media_mid || mid),
          title: String(item.title || item.name || ''),
          artist: extractSingerNames(item.singer),
          durationMs: Number(item.interval || 0) * 1000,
          isVip: Number(payObj?.pay_play ?? 0) === 1,
        }
      })
      .filter(t => t.songmid)
    // When not logged in, place free playable songs at the top so user can test immediately!
    if (!session) {
      mapped.sort((a, b) => Number(Boolean(a.isVip)) - Number(Boolean(b.isVip)))
      mapped.forEach((t, i) => {
        t.index = i
      })
    }
    return mapped
  }

  const url =
    `https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?disstid=${encodeURIComponent(disstid)}` +
    '&format=json&outCharset=utf-8&type=1&json=1&utf8=1&onlysong=0&new_format=1'
  const headers: Record<string, string> = {
    Referer: `https://y.qq.com/n/yqq/playsquare/${disstid}.html`,
    'User-Agent': UA,
  }
  if (session?.cookie) headers.Cookie = session.cookie
  const res = await fetch(url, { headers })
  const json = JSON.parse(await res.text()) as {
    cdlist?: Array<{ songlist?: Array<Record<string, unknown>> }>
  }
  const songlist = json?.cdlist?.[0]?.songlist ?? []
  return songlist
    .slice(0, 1000)
    .map((item, idx) => {
      const fileObj = item.file as Record<string, unknown> | undefined
      const payObj = item.pay as Record<string, unknown> | undefined
      const mid = String(item.mid || item.songmid || '')
      return {
        index: idx,
        songmid: mid,
        songid: Number(item.id || item.songid || 0),
        mediaMid: String(fileObj?.media_mid || item.strMediaMid || mid),
        title: String(item.name || item.title || item.songname || ''),
        artist: extractSingerNames(item.singer),
        durationMs: Number(item.interval || 0) * 1000,
        isVip: Number(payObj?.pay_play ?? 0) === 1,
      }
    })
    .filter(t => t.songmid)
}

export interface ResolvedAudioStream {
  urls: string[]
  ext: 'mp3' | 'm4a'
}

/**
 * Resolve whitelisted HTTPS audio stream URLs for a QQ Music track via vkey.GetVkeyServer.
 */
export async function fetchTrackStreamUrlsDirect(
  track: QQTrackItem,
  session: QQSession | null,
  preferFormat: 'm4a' | 'mp3' = 'm4a',
): Promise<ResolvedAudioStream | null> {
  const uin = session?.uin || '0'
  const authst = session?.musickey || ''
  const profiles = preferFormat === 'm4a' ? QUALITY_PROFILES_M4A_FIRST : QUALITY_PROFILES_MP3_FIRST

  for (const prof of profiles) {
    const filename = `${prof.prefix}${track.mediaMid || track.songmid}${prof.suffix}`
    const payload = {
      req_0: {
        module: 'vkey.GetVkeyServer',
        method: 'CgiGetVkey',
        param: {
          filename: [filename],
          guid: GUID,
          songmid: [track.songmid],
          songtype: [0],
          uin,
          loginflag: 1,
          platform: '20',
          ...(authst ? { authst } : {}),
        },
      },
      loginUin: uin,
      comm: { uin, format: 'json', ct: 24, cv: 0 },
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Referer: 'https://y.qq.com/',
      'User-Agent': UA,
    }
    if (session?.cookie) headers.Cookie = session.cookie

    try {
      const res = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      })
      const json = JSON.parse(await res.text()) as {
        req_0?: { data?: { midurlinfo?: Array<{ purl?: string; vkey?: string; filename?: string }> } }
      }
      const info = json?.req_0?.data?.midurlinfo?.[0]
      if (!info) continue
      const pathPart = info.purl
        ? info.purl.replace(/^\/+/, '')
        : info.vkey && info.filename
          ? `${info.filename}?vkey=${info.vkey}&guid=${GUID}&fromtag=66`
          : ''
      if (!pathPart) continue
      const urls = HTTPS_AUDIO_HOSTS.map(base => `${base}${pathPart}`)
      return { urls, ext: prof.ext }
    } catch {
      // Try next profile
    }
  }
  return null
}

/**
 * Fetch synchronized lyrics (primary + Chinese translation) directly from QQ Music with LRCLIB fallback.
 */
export async function fetchTrackLyricsDirect(
  track: QQTrackItem,
  session: QQSession | null,
): Promise<LyricLine[]> {
  // 1. Primary: QQ Music fcg_query_lyric_new
  try {
    const url =
      `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(track.songmid)}` +
      `&format=json&outCharset=utf-8&nobase64=1&pcachetime=${Date.now()}&loginUin=${session?.uin || '0'}`
    const headers: Record<string, string> = {
      Referer: 'https://y.qq.com/portal/player.html',
      'User-Agent': UA,
    }
    if (session?.cookie) headers.Cookie = session.cookie
    const res = await fetch(url, { headers })
    const json = JSON.parse(await res.text()) as { lyric?: string; trans?: string }
    if (json.lyric) {
      const primary = parseLrc(maybeDecodeBase64Lrc(json.lyric))
      if (primary.length > 0) {
        const trans = json.trans ? parseLrc(maybeDecodeBase64Lrc(json.trans)) : []
        return mergeTranslation(primary, trans)
      }
    }
  } catch {}

  // 2. Fallback: QQ Music musicu PlayLyricInfo
  try {
    const body = JSON.stringify({
      comm: { uin: session?.uin || '0', format: 'json', ct: 24, cv: 0 },
      req_0: {
        module: 'music.musichallSong.PlayLyricInfo',
        method: 'GetPlayLyricInfo',
        param: {
          songMID: track.songmid,
          songID: track.songid || 0,
          trans_t: 0,
          roma_t: 0,
          qrc_t: 0,
          crypt: 0,
          lrc_t: 0,
          interval: 0,
        },
      },
    })
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Referer: 'https://y.qq.com/portal/player.html',
      'User-Agent': UA,
    }
    if (session?.cookie) headers.Cookie = session.cookie
    const res = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', { method: 'POST', headers, body })
    const json = JSON.parse(await res.text()) as { req_0?: { data?: { lyric?: string; trans?: string } } }
    const data = json?.req_0?.data
    if (data?.lyric) {
      const primary = parseLrc(maybeDecodeBase64Lrc(data.lyric))
      if (primary.length > 0) {
        const trans = data.trans ? parseLrc(maybeDecodeBase64Lrc(data.trans)) : []
        return mergeTranslation(primary, trans)
      }
    }
  } catch {}

  // 3. Fallback: LRCLIB
  try {
    const q = encodeURIComponent([track.title, track.artist].filter(Boolean).join(' '))
    const res = await fetch(`https://lrclib.net/api/search?q=${q}`, {
      headers: { 'User-Agent': 'RayNeoLyricsHUD/0.1.0' },
    })
    if (res.ok) {
      const arr = JSON.parse(await res.text()) as Array<{ syncedLyrics?: string }>
      const hit = Array.isArray(arr) ? arr.find(x => typeof x?.syncedLyrics === 'string' && x.syncedLyrics.trim()) : null
      if (hit?.syncedLyrics) return parseLrc(hit.syncedLyrics)
    }
  } catch {}

  return []
}
