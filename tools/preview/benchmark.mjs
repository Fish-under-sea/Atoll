// 真实页面同步处理消息的开销，含预览桥复制与每次强制布局。不要把它解释成桌面帧率。
import { eventually, withPreview } from './chromium.mjs'

function exercise(channel, count) {
  const data = Fake.payload()
  const monitor = data.widgets.find(w => w.id === 'monitor')
  if (!monitor || !data.step) throw Error('预览样例缺少监控读数或会话步骤')
  const observer = new MutationObserver(() => {})
  observer.observe(document.documentElement, { subtree: true, attributes: true, childList: true, characterData: true })
  const island = document.getElementById('island')
  const start = performance.now()
  for (let n = 0; n < count; n++) {
    if (channel === 'pet:widgets') {
      monitor.value.parts[0].text = (10 + n % 80) + '%'
      Fake.emit(channel, { widgets: data.widgets })
    } else {
      data.step.vars.file = 'module-' + n + '.js'
      Fake.emit(channel, data)
    }
    void island.offsetWidth
  }
  const elapsed = performance.now() - start
  const records = observer.takeRecords()
  observer.disconnect()
  return { elapsed, mutations: records.length, childLists: records.filter(r => r.type === 'childList').length }
}

await withPreview(async ({ evaluate, call }) => {
  await call('Performance.enable')
  const metrics = async () => Object.fromEntries((await call('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]))
  const count = 50
  const results = []
  for (const scene of ['scene-island-home', 'scene-taskbar-full', 'scene-taskbar-monitor', 'scene-island-expanded']) {
    const expanded = scene === 'scene-island-expanded'
    await evaluate(`(() => {
      const visible = ${scene === 'scene-taskbar-monitor'}
      const patch = Scenes.worldFor(Scenes.byId(visible ? 'scene-taskbar-full' : '${expanded ? 'scene-island-home' : scene}'), Fixtures)
      if (visible) {
        const layout = patch.taskbarLayout
        patch.taskbarLayout = { ...layout, right: ['monitor', ...layout.right.filter(e => e.type !== 'stack')] }
      }
      Fake.set({ ...patch, sessions: [Fixtures.session('working')], reducedMotion: true,
        config: { ...patch.config, dockLook: { mode: 'glass', accentMode: 'system' } } })
      Fake.push()
      return document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))
    })()`)
    if (expanded) {
      await evaluate("Preview.hover('#island')")
      await eventually(() => evaluate("document.querySelector('#island[data-view=expanded] .wlist')?.offsetHeight"))
    }
    for (const channel of ['pet:update', 'pet:widgets']) {
      const measure = n => evaluate(`(${exercise})('${channel}', ${n})`)
      await measure(10)
      const sample = []
      for (let round = 0; round < 7; round++) {
        const before = await metrics()
        const result = await measure(count)
        const after = await metrics()
        sample.push({ ...result, layouts: after.LayoutCount - before.LayoutCount, styles: after.RecalcStyleCount - before.RecalcStyleCount })
      }
      const median = key => sample.map(r => r[key]).sort((a, b) => a - b)[3]
      results.push({ scene, channel, count, ms: +median('elapsed').toFixed(2), mutations: median('mutations'),
        childLists: median('childLists'), layouts: median('layouts'), styles: median('styles') })
    }
  }
  console.log(JSON.stringify({ browser: (await call('Browser.getVersion')).product, results }, null, 2))
})
