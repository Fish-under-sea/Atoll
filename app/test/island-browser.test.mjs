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
