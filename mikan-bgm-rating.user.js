// ==UserScript==
// @name        Mikan-bgm-rating
// @description 在Mikan上显示Bangumi评分（兼容旧版与新版界面）
// @match       https://mikanani.me/
// @match       https://mikanani.me/Home/Bangumi/*
// @match       https://mikan.tangbai.cc/
// @match       https://mikan.tangbai.cc/Home/Bangumi/*
// @version     1.1.0
// @author      Simon
// @license     MIT
// @supportURL  https://github.com/simon300000/userscripts/issues
// ==/UserScript==

const ONE_DAY = 24 * 60 * 60 * 1000
const ONE_MONTH = 30 * ONE_DAY

const wait = ms => new Promise(res => setTimeout(res, ms))

// 配置Mikan的主页和番组页面URL
const HOMEPAGES = [
  'https://mikanani.me/',
  'https://mikan.tangbai.cc/'
]
const BANGUMI_PAGES = [
  'https://mikanani.me/Home/Bangumi/',
  'https://mikan.tangbai.cc/Home/Bangumi/'
]

const accessCurrentCache = (key, param) => {
  const cacheKey = `mikan-cache-${key}-${param}`
  const cached = localStorage.getItem(cacheKey)
  if (cached) {
    return JSON.parse(cached).value
  }
}

const accessCache = async (key, param, func, cacheLife) => {
  const cacheKey = `mikan-cache-${key}-${param}`
  const cached = localStorage.getItem(cacheKey)
  if (cached) {
    const { value, timestamp } = JSON.parse(cached)
    if (Date.now() - timestamp < cacheLife) {
      return { value, hit: true }
    }
  }
  let result
  try {
    result = await func(param)
  } catch (e) {
    console.warn('mikan-bgm-rating: request failed', e)
  }
  if (result) {
    localStorage.setItem(cacheKey, JSON.stringify({ value: result, timestamp: Date.now() }))
  }
  return { value: result, hit: false }
}

// 从 Bangumi 链接里取番组编号
const parseBGMId = href => {
  const m = String(href).match(/\/subject\/(\d+)/)
  return m ? m[1] : undefined
}

// 新版界面（2026-12）把番组页重写了，内嵌 JSON 数据里有 bangumiUrl
// 新版横幅、旧版 Bangumi 番组计划链接里也都有指向 /subject/ 的地址
const getBGMIdFromPageText = text => {
  const data = text.match(/"bangumiUrl"\s*:\s*"([^"]+)"/)
  if (data) {
    const id = parseBGMId(data[1])
    if (id) return id
  }
  const link = text.match(/href="([^"]*(?:bgm\.tv|bangumi\.tv)\/subject\/\d+[^"]*)"/)
  if (link) return parseBGMId(link[1])
}

// 旧版界面的番组页：说明栏里的 Bangumi 番组计划链接
const getBGMSubjectFromDoc = doc => {
  const containers = doc.getElementsByClassName('bangumi-info')
  const subject = [...containers].filter(e => (e.innerText || e.textContent).includes('Bangumi番组计划链接'))
  if (subject.length) {
    const a = [...subject[0].children].filter(e => e.tagName === 'A')[0]
    if (a) {
      const href = a.href
      const id = href.split('/subject/')[1]
      return { subject, id }
    }
  }
}

// 当前页面（番组页）里的 Bangumi 编号，兼容新旧两版界面
const getBGMIdFromDoc = doc => {
  // 新版界面：页面内嵌 JSON 数据
  const data = doc.getElementById('mikan-data')
  if (data) {
    try {
      const id = parseBGMId(JSON.parse(data.textContent).bangumiUrl)
      if (id) return id
    } catch (e) {}
  }
  // 新版界面：横幅里的 Bangumi 链接
  const bannerLink = doc.querySelector('a.yz-banner__link[href*="bgm.tv/subject/"], a.yz-banner__link[href*="bangumi.tv/subject/"]')
  if (bannerLink) {
    const id = parseBGMId(bannerLink.getAttribute('href'))
    if (id) return id
  }
  // 旧版界面
  const old = getBGMSubjectFromDoc(doc)
  if (old) return old.id
}

const getBGMSubject = async href => {
  // 新版界面的公开接口里有 bangumiUrl，比抓整个番组页小得多
  const bangumiId = href.match(/\/Home\/Bangumi\/(\d+)/)
  if (bangumiId) {
    try {
      const api = await fetch(`${location.origin}/api/v1/bangumi/${bangumiId[1]}`, { headers: { Accept: 'application/json' } })
      if (api.status === 200) {
        const id = parseBGMId((await api.json()).bangumiUrl)
        if (id) return id
      }
    } catch (e) {}
  }
  const data = await fetch(href)
  if (!data.ok) return
  const text = await data.text()
  const id = getBGMIdFromPageText(text)
  if (id) return id
  const parser = new DOMParser()
  const doc = parser.parseFromString(text, 'text/html')
  return getBGMIdFromDoc(doc)
}

const getBGMRating = async id => {
  const url = `https://api.bgm.tv/v0/subjects/${id}`
  const data = await fetch(url)
  if (data.status === 200) {
    const json = await data.json()
    return json.rating.score
  }
}

const getColorForScore = score => {
  if (score > 7.5) return '#e74c3c' // red
  if (score < 6) return '#95a5a6' // gray
  return '#f39c12' // orange
}

const showBGMRating = async (span, id) => {
  const rating = await accessCache('bgm-rating', id, getBGMRating, ONE_DAY)
  const { value: score, hit } = rating
  console.log('bgm id', id, 'rating', score, 'cache hit:', hit)
  if (score) {
    span.style.color = getColorForScore(score)
    span.innerText = `Bangumi评分: ${score}`
  } else {
    span.remove()
  }
  return hit
}

const showRatings = async hostname => {
  const pending = []

  // 旧版界面：首页每部番组的 an-info-group
  const divs = document.getElementsByClassName('an-info-group')
  for (let i = 0; i < divs.length; i++) {
    const div = divs[i]
    const a = [...div.children].filter(e => e.tagName === 'A' && e.href.includes(hostname))[0]
    if (a) {

      const span = document.createElement('span')
      span.style.color = '#f39c12'
      span.style.fontWeight = 'bold'
      span.style.marginLeft = '8px'
      span.innerText = `Bangumi评分: ...`
      a.parentElement.appendChild(span)

      const { href } = a
      pending.push({ href, span })
    }
  }

  // 新版界面：电脑版卡片（标题在 yz-card__text 里）和手机版卡片（li.yz-mcard）
  for (const a of document.querySelectorAll('a.yz-card__title[href*="/Home/Bangumi/"]')) {
    const container = a.closest('.yz-card__text') || a.parentElement
    const span = document.createElement('div')
    span.style.cssText = 'color: #f39c12; font-weight: bold; margin-top: 4px; font-size: 12px'
    span.innerText = `Bangumi评分: ...`
    container.appendChild(span)
    pending.push({ href: a.href, span })
  }
  for (const a of document.querySelectorAll('li.yz-mcard a[href*="/Home/Bangumi/"]')) {
    const card = a.closest('li.yz-mcard') || a.parentElement
    const span = document.createElement('div')
    span.style.cssText = 'color: #f39c12; font-weight: bold; margin-top: 4px; font-size: 11px'
    span.innerText = `Bangumi评分: ...`
    card.appendChild(span)
    pending.push({ href: a.href, span })
  }

  const pending2 = []

  for (const { href, span } of pending) {
    const { value: id, hit } = await accessCache('bgm-id', href, getBGMSubject, ONE_MONTH)
    if (!hit) {
      await wait(100)
    }
    console.log('mikan', href, 'bgm id', id, 'cache hit:', hit)
    if (id) {
      const currentRating = accessCurrentCache('bgm-rating', id)
      if (currentRating) {
        span.style.color = getColorForScore(currentRating)
        span.innerText = `Bangumi评分: ${currentRating}...`
      }
      if (hit) {
        pending2.push({ id, span })
      } else {
        showBGMRating(span, id)
      }
    } else {
      span.remove()
    }
  }

  for (const { id, span } of pending2) {
    const hit = await showBGMRating(span, id)
    if (!hit) {
      await wait(100)
    }
  }
}

const showRating = async () => {
  const id = getBGMIdFromDoc(document)
  if (!id) return

  const spans = []

  // 旧版界面：说明栏的 Bangumi 番组计划链接
  const { subject } = getBGMSubjectFromDoc(document) || {}
  if (subject) {
    const br = document.createElement('br')
    subject.forEach(e => e.appendChild(br))
    const span = document.createElement('span')
    span.style.color = '#f39c12'
    span.style.fontWeight = 'bold'
    span.innerText = `Bangumi评分: ...`
    subject.forEach(e => e.appendChild(span))
    spans.push(span)
  }

  // 新版界面：电脑版横幅、手机版横幅的信息栏
  for (const meta of document.querySelectorAll('.yz-banner__meta, .yz-mbanner__meta')) {
    const span = document.createElement('span')
    span.style.color = '#f39c12'
    span.style.fontWeight = 'bold'
    span.innerText = `Bangumi评分: ...`
    meta.appendChild(span)
    spans.push(span)
  }

  const { value: score, hit } = await accessCache('bgm-rating', id, getBGMRating, ONE_DAY)
  console.log('bgm id', id, 'rating', score, 'cache hit:', hit)
  for (const span of spans) {
    if (score) {
      span.style.color = getColorForScore(score)
      span.innerText = `Bangumi评分: ${score}`
    } else {
      span.remove()
    }
  }
}

console.log('Mikan-bgm-rating script loaded')
console.log('Current URL:', location.href)

if (HOMEPAGES.includes(location.href)) {
  showRatings(location.hostname)
}

if (BANGUMI_PAGES.some(prefix => location.href.startsWith(prefix))) {
  showRating()
}
