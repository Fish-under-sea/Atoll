import test from 'node:test'
import assert from 'node:assert/strict'
import { browserAvailable, eventually, withPreview } from '../../tools/preview/chromium.mjs'

const skip = await browserAvailable() ? false : '设置 ATOLL_TEST_BROWSER 指向已安装的 Chromium'
const options = { timeout: 60000, skip }

test('#103 胶囊上报与实际 OLED 位移同步，定时换步、换屏和关闭都不残留', options, async () => {
  await withPreview(async ({ evaluate, resize }) => {
    await evaluate(`(() => {
      Fake.set({ home: 'island', reducedMotion: true, config: { oledShift: false } })
      Fake.push()
      const timer = window.setTimeout
      window.setTimeout = (fn, ms, ...args) => {
        if (ms === 150050) { window.nextOledStep = fn; return 0 }
        return timer(fn, ms, ...args)
      }
      window.capsule = () => {
        const r = document.querySelector('#island').getBoundingClientRect()
        const reports = Fake.called('island_stow')
        return { x: (r.x + r.width / 2 - innerWidth / 2) * devicePixelRatio,
          y: (r.y - 8) * devicePixelRatio, height: r.height, count: reports.length,
          offset: reports.at(-1).args.oled }
      }
    })()`)
    await eventually(() => evaluate('capsule().height === 36'))
    const initial = await evaluate('capsule()')
    await evaluate(`Date.now = () => 24 * 150000
      Fake.set({ config: { oledShift: true } })
      Fake.emit('pet:update', Fake.payload())`)
    const first = await evaluate('capsule()')
    assert.equal(first.x, 2)
    assert.equal(first.y, 2)
    assert.deepEqual(first.offset, [2, 2], '物理像素必须随胶囊尺寸送到宿主')
    assert.equal(first.count, initial.count + 1)
    await evaluate("Fake.emit('island:watch-dock', { on: true }); Fake.emit('island:under', { on: true })")
    const frame = await eventually(() => evaluate("Fake.called('island_capsule_rect')[0]?.args.rect"))
    const actual = await evaluate("document.getElementById('island').getBoundingClientRect().toJSON()")
    assert.equal(frame.x, actual.x, '动画帧包含横向位移')
    assert.equal(frame.y, actual.y, '动画帧包含纵向位移')
    await evaluate("Fake.emit('island:under', { on: false }); Fake.emit('island:watch-dock', { on: false })")
    await eventually(() => evaluate("Fake.called('island_capsule_rect').at(-1)?.args.rect === null"))
    const restored = await evaluate('capsule()')
    await evaluate("Fake.emit('pet:update', Fake.payload())")
    assert.equal((await evaluate('capsule()')).count, restored.count, '同一步不重复发')
    await evaluate('Date.now = () => 48 * 150000; nextOledStep()')
    const second = await evaluate('capsule()')
    assert.equal(second.x, -2)
    assert.equal(second.y, -2)
    assert.deepEqual(second.offset, [-2, -2])
    assert.equal(second.count, restored.count + 1)
    await resize(1.5, 1280)
    await eventually(() => evaluate('devicePixelRatio === 1.5 && Math.abs(capsule().x + 2) < 0.05'))
    const scaled = await evaluate('capsule()')
    assert.ok(Math.abs(scaled.y + 2) < 0.05)
    assert.deepEqual(scaled.offset, [-2, -2])
    await evaluate("Fake.set({ config: { oledShift: false } }); Fake.emit('pet:update', Fake.payload())")
    const off = await evaluate('capsule()')
    assert.deepEqual(off.offset, [0, 0])
    assert.equal(off.x, 0)
    assert.equal(off.y, 0)
  })
})

test('会话变化不重写外观，切换明暗和清空自定义颜色不残留样式', options, async () => {
  await withPreview(async ({ evaluate }) => {
    await evaluate(`Fake.set({ home: 'island', reducedMotion: true, sessions: [Fixtures.session('working')], config: {
      dockLook: { mode: 'glass', accentMode: 'custom', accent: '#AABBCC', textColor: '#bfaaaa',
        mutedColor: '#123456', glass: { surfaceOp: 8, surfaceBlur: 11 } } } })
      Fake.push()`)
    await eventually(() => evaluate("document.body.classList.contains('dock-clear')"))
    const result = await evaluate(`(() => {
      const root = document.documentElement
      const layer = document.getElementById('island-settings')
      const data = Fake.payload()
      const style = () => [root.dataset.dockMode, document.body.dataset.dockClear, root.style.getPropertyValue('--dock-accent'),
        layer.style.getPropertyValue('--g4'), root.style.getPropertyValue('--dock-fg'), root.style.getPropertyValue('--dock-glass-card-blur')]
      const before = style()
      const observer = new MutationObserver(() => {})
      for (const node of [root, document.body]) observer.observe(node, { attributes: true, attributeFilter: ['data-dock-mode','data-dock-glass','data-dock-clear','class'] })
      data.step.vars.file = 'changing.md'
      Fake.emit('pet:update', data)
      const rewrites = observer.takeRecords().map(m => m.attributeName)
      observer.disconnect()
      data.config.dockLook = { mode: 'light', accentMode: 'custom', accent: '' }
      Fake.emit('pet:update', data)
      return { before, rewrites, after: style(), tint: root.style.getPropertyValue('--dock-glass-tint-rim') }
    })()`)
    assert.deepEqual(result.before, ['glass', '1', '#aabbcc', '#123456', '#bfaaaa', '11px'])
    assert.deepEqual(result.after, ['light', '0', '#005fb8', '', '', '18px'])
    assert.equal(result.tint, '0%')
    assert.deepEqual(result.rewrites, [])
  })
})
