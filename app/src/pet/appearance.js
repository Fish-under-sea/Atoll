// 主岛、设置页与插件主题共用的外观投影。输入沿用宿主的 dockLook 和已解析的壁纸地址。
;(function (root) {
  'use strict'

  const presets = {
    off: { surfaceOp: 100, surfaceBlur: 0, cardOp: 100, cardBlur: 0, overlayOp: 100, overlayBlur: 0, controlOp: 100, controlBlur: 0 },
    light: { surfaceOp: 56, surfaceBlur: 12, cardOp: 56, cardBlur: 12, overlayOp: 86, overlayBlur: 20, controlOp: 48, controlBlur: 8 },
    balanced: { surfaceOp: 32, surfaceBlur: 18, cardOp: 32, cardBlur: 18, overlayOp: 84, overlayBlur: 22, controlOp: 26, controlBlur: 10 },
    clear: { surfaceOp: 0, surfaceBlur: 8, cardOp: 0, cardBlur: 8, overlayOp: 84, overlayBlur: 24, controlOp: 14, controlBlur: 6 },
  }
  const defaults = {
    mode: 'dark', accentMode: 'system', accent: '#0078d4',
    wallpaper: '', wallpaperDim: 58, wallpaperFit: 'auto', wallpaperPosX: 50, wallpaperPosY: 50, wallpaperZoom: 100,
    glass: { preset: 'balanced', ...presets.balanced },
    headingColor: '', textColor: '', mutedColor: '',
  }
  const modeOf = dl => ['light', 'glass'].includes(dl?.mode) ? dl.mode : 'dark'
  const valid = color => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)))

  function normalize(raw) {
    return { ...defaults, ...raw, glass: { ...defaults.glass, ...raw?.glass } }
  }

  function clear(dl) {
    const g = dl?.glass || defaults.glass
    const surface = g.surfaceOp ?? defaults.glass.surfaceOp
    return dl?.mode === 'glass' && (g.preset === 'clear' || Math.min(surface, g.cardOp ?? surface) <= 15)
  }

  function palette(dl) {
    if (dl?.mode === 'light') return { headingColor: '#0f172a', textColor: '#1e293b', mutedColor: '#475569' }
    if (clear(dl)) return { headingColor: '#ffffff', textColor: '#f8fafc', mutedColor: '#cbd5e1' }
    return { headingColor: '#ffffff', textColor: '#f5f5f7', mutedColor: '#a1a1a6' }
  }

  // 地址包含文件版本，只保留最近几张的尺寸。主岛和设置同时请求时只解码一次。
  const papers = new Map()
  const metadata = url => papers.get(url)?.size
  function probe(url, onReady, Picture = Image) {
    if (!url) return
    const known = papers.get(url)
    if (known) {
      known.listeners?.add(onReady)
      return
    }
    const record = { listeners: new Set([onReady]) }
    if (papers.size >= 8) papers.delete(papers.keys().next().value)
    papers.set(url, record)
    const img = new Picture()
    img.onload = () => {
      if (papers.get(url) !== record) return
      record.size = { w: img.naturalWidth || 0, h: img.naturalHeight || 0 }
      const listeners = record.listeners
      record.listeners = null
      for (const refresh of listeners) refresh(url)
    }
    img.onerror = () => {
      if (papers.get(url) === record) papers.delete(url)
    }
    img.src = url
  }

  function frame(dl, url) {
    if (dl.wallpaperFit === 'custom') {
      return { fit: 'custom', x: clamp(dl.wallpaperPosX ?? 50, 0, 100),
        y: clamp(dl.wallpaperPosY ?? 50, 0, 100), zoom: clamp(dl.wallpaperZoom ?? 100, 100, 250) }
    }
    const meta = metadata(url)
    const ratio = meta?.w > 0 ? meta.h / meta.w : 0
    const y = ratio > 1.08 ? clamp(34 - (ratio - 1.08) * 22, 16, 30) : 50
    return { fit: 'auto', x: 50, y, zoom: 100 }
  }

  function resolve(raw, systemAccent = '', url = '') {
    const dl = raw || {}
    const mode = modeOf(dl)
    const light = mode === 'light'
    const accent = dl.accentMode === 'custom' ? dl.accent : systemAccent
    const clearGlass = clear(dl)
    const colors = clearGlass ? palette(dl) : defaults
    const wp = frame(dl, url)
    const g = dl.glass || {}
    // 早期主岛只提供表面参数，卡片沿用表面值。设置页传入的是已补齐的各区参数。
    return {
      mode,
      baseMode: light ? 'light' : 'dark',
      accent: valid(accent) ? accent.toLowerCase() : light ? '#005fb8' : '#5e9bff',
      glassTinted: dl.accentMode === 'system' || valid(dl.accent),
      clearGlass,
      glass: {
        ...defaults.glass, ...g,
        cardOp: g.cardOp ?? g.surfaceOp ?? defaults.glass.cardOp,
        cardBlur: g.cardBlur ?? g.surfaceBlur ?? defaults.glass.cardBlur,
        enabled: mode === 'glass',
      },
      wallpaper: { url, dim: dl.wallpaperDim ?? defaults.wallpaperDim, fit: wp.fit, posX: wp.x, posY: wp.y, zoom: wp.zoom },
      typography: {
        headingColor: valid(dl.headingColor) ? dl.headingColor : colors.headingColor,
        textColor: valid(dl.textColor) ? dl.textColor : colors.textColor,
        mutedColor: valid(dl.mutedColor) ? dl.mutedColor : colors.mutedColor,
      },
    }
  }

  function variable(style, key, value) {
    if (!style || style.getPropertyValue(key) === value) return
    if (value) style.setProperty(key, value)
    else style.removeProperty(key)
  }

  // 主表面已模糊的区域不再给每个子控件重复取样。壁纸绘制在表面之上，
  // 卡片仍需采样它。独立弹层和用户单独调节的控件保留自己的半径。
  function filters({ glass: g, clearGlass, wallpaper }) {
    const filter = (area, effect, needed = true) => {
      const blur = g[area + 'Blur']
      if (!g.enabled || !needed || g[area + 'Op'] >= 100 || !(blur > 0)) return 'none'
      return 'blur(' + blur + 'px) ' + effect
    }
    return {
      surface: filter('surface', clearGlass ? 'saturate(1.18) brightness(0.84)' : 'saturate(1.24) brightness(0.66)'),
      card: filter('card', 'saturate(1.15)', !!wallpaper.url || g.cardBlur > g.surfaceBlur),
      control: filter('control', 'saturate(1.1)', g.preset === 'custom' || g.controlBlur > g.cardBlur),
      overlay: filter('overlay', 'saturate(1.2)'),
    }
  }

  // 主题属性也由插件页监听。重复写入相同的 dataset 或 class 会触发额外的主题通知。
  function apply(info, { taskbarLight = false, layer = document.getElementById('island-settings') } = {}) {
    const { mode, glass: g, clearGlass, glassTinted, typography, wallpaper: wp, accent } = info
    const html = document.documentElement
    const body = document.body
    const effects = filters(info)
    body.classList.toggle('dock-light', mode === 'light')
    body.classList.toggle('dock-glass', g.enabled)
    body.classList.toggle('dock-frosted', effects.surface !== 'none')
    body.classList.toggle('dock-clear', clearGlass)
    body.classList.toggle('tb-light', mode === 'light' || taskbarLight)
    body.classList.toggle('dock-has-paper', !!wp.url)
    for (const el of [html, body]) {
      if (!el.dataset) continue
      const data = el.dataset
      if (data.dockMode !== mode) data.dockMode = mode
      const glassFlag = g.enabled ? '1' : '0'
      const clearFlag = clearGlass ? '1' : '0'
      if (data.dockGlass !== glassFlag) data.dockGlass = glassFlag
      if (data.dockClear !== clearFlag) data.dockClear = clearFlag
    }
    const style = html.style
    const local = layer?.style
    const { headingColor, textColor, mutedColor } = typography
    for (const target of [style, local]) {
      variable(target, '--sys-accent', accent)
      variable(target, '--dock-heading', headingColor)
      variable(target, '--dock-fg', textColor)
      variable(target, '--dock-muted', mutedColor)
    }
    variable(local, '--fg', textColor)
    variable(local, '--g4', mutedColor)
    variable(local, '--g5', mutedColor)
    variable(style, '--dock-accent', accent)
    variable(style, '--dock-glass-tint-surface', glassTinted ? '14%' : '0%')
    variable(style, '--dock-glass-tint-card', glassTinted ? '10%' : '0%')
    variable(style, '--dock-glass-tint-overlay', glassTinted ? '12%' : '0%')
    variable(style, '--dock-glass-tint-rim', glassTinted ? '26%' : '0%')
    for (const area of ['surface', 'card', 'overlay', 'control']) {
      variable(style, '--dock-glass-' + area + '-op', String(g[area + 'Op'] / 100))
      variable(style, '--dock-glass-' + area + '-blur', g[area + 'Blur'] + 'px')
      variable(style, '--dock-glass-' + area + '-filter', effects[area])
    }
    variable(style, '--dock-wallpaper-url', wp.url ? 'url("' + wp.url + '")' : '')
    variable(style, '--dock-wallpaper-dim', String(wp.dim / 100))
    variable(style, '--dock-wallpaper-pos-x', wp.posX + '%')
    variable(style, '--dock-wallpaper-pos-y', wp.posY + '%')
    variable(style, '--dock-wallpaper-scale', (wp.zoom / 100).toFixed(3))
  }

  const api = { defaults, presets, normalize, modeOf, palette, metadata, probe, frame, resolve, filters, apply }
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  else root.DockAppearance = api
})(this)
