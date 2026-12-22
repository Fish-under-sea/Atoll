// 只管理胶囊视图的节点和读写布局。内容由主岛提供，固定项显示策略仍在 Capsule.fitPins。
;(function (root) {
  'use strict'

  function text(node, value) {
    if (node.textContent === value) return false
    if (node.firstChild) node.firstChild.data = value
    else node.textContent = value
    return true
  }

  function mount(compact, { el, stillHer }) {
    let portrait, row, pins
    let lastKey = ''
    let invalid = true

    function drawPortrait(photo) {
      if (!photo) {
        portrait = null
        return null
      }
      if (!portrait || portrait.key !== photo.key) portrait = { key: photo.key, node: stillHer(photo.px) }
      return portrait.node
    }

    function drawLine(line, animate) {
      const { key, kind, label, icon, value, color, extra, parts } = line
      const changed = key !== lastKey
      if (!row || changed || row.kind !== kind || row.icon !== icon) {
        const words = el('span', 'label' + (kind === 'hint' ? ' hint' : parts ? ' wparts' : icon ? ' wlabel' : ''))
        const clock = el('span', icon ? 'clock wvalue' : 'clock')
        if (kind === 'session') clock.dataset.live = 'time'
        const turning = el('span', 'turning')
        const more = el('span', 'more')
        const labelNode = document.createTextNode('')
        if (icon) words.innerHTML = icon
        if (!parts) words.append(labelNode)
        if (kind === 'hint') words.append(el('span', 'fi hchev', '\uE76C'))
        turning.append(words, clock)
        if (changed && lastKey && animate) {
          turning.classList.add('turn')
          turning.addEventListener('animationend', () => turning.classList.remove('turn'), { once: true })
        }
        row = { node: turning, kind, words, clock, more, labelNode, icon }
        lastKey = key
      }
      const { node, words, clock, more, labelNode } = row
      if (parts) root.Widgets.updateParts(words, parts)
      else if (labelNode.data !== label) labelNode.data = label
      if (icon) words.firstElementChild.style.color = color
      text(clock, value)
      clock.style.color = color
      if (extra) {
        if (!more.parentNode) node.insertBefore(more, clock)
        text(more, '+' + extra.count)
        more.style.color = extra.color
      } else if (more.parentNode) more.remove()
      return node
    }

    function drawPins(items) {
      if (!items.length) {
        pins = null
        return null
      }
      if (!pins) {
        const node = el('span', 'pinned')
        const more = el('span', 'wpmore')
        more.hidden = true
        node.append(more)
        pins = { node, more, cells: [], dirty: true }
      }
      const { cells, node } = pins
      while (cells.length > items.length) {
        cells.pop().node.remove()
        pins.dirty = true
      }
      items.forEach(({ id, icon, color, value, parts }, i) => {
        let cell = cells[i]
        if (!cell || cell.id !== id || cell.icon !== icon || cell.monitor !== !!parts) {
          const wrap = el('span', parts ? 'wpin wmon' : 'wpin')
          const glyph = parts ? el('span', 'wmico') : wrap
          glyph.innerHTML = icon
          const content = parts ? el('span', 'wmfull') : el('b')
          if (parts) wrap.append(content, glyph)
          else wrap.append(content)
          if (cell) cell.node.replaceWith(wrap)
          else node.append(wrap)
          cell = cells[i] = { id, icon, monitor: !!parts, node: wrap, glyph, content }
          pins.dirty = true
        }
        cell.glyph.style.color = color
        if (parts) {
          // 监控格子按固定列宽排版，读数和警戒色改变不会挤占相邻文字。
          if (cell.content.childElementCount !== parts.length) pins.dirty = true
          root.Widgets.updateParts(cell.content, parts)
        } else if (text(cell.content, value)) pins.dirty = true
      })
      return node
    }

    function fitPinned(room, title) {
      const { node, more, cells } = pins
      if (invalid || pins.dirty || pins.room !== room) {
        pins.room = room
        pins.dirty = false
        node.classList.toggle('gone', false)
        if (!more.hidden) more.hidden = true
        for (const cell of cells) {
          cell.node.classList.toggle('short', false)
          cell.node.classList.toggle('gone', false)
        }
        const style = getComputedStyle(node)
        const own = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.borderLeftWidth) || 0)
        const sizes = cells.map(cell => ({ full: cell.node.offsetWidth, monitor: cell.monitor }))
        const fit = root.Capsule.fitPins(sizes, room - own, {
          gap: parseFloat(style.columnGap) || 8,
          measure() {
            // 所有写操作先完成，整组图标共享一次布局。
            text(more, '+' + cells.length)
            more.hidden = false
            for (const cell of cells) cell.node.classList.toggle('short', true)
            return { plus: more.offsetWidth, icons: cells.map(cell => cell.node.offsetWidth) }
          },
        })
        cells.forEach((cell, i) => {
          cell.node.classList.toggle('short', fit.modes[i] === 'icon')
          cell.node.classList.toggle('gone', fit.modes[i] === 'hidden')
        })
        if (fit.more) text(more, '+' + fit.more)
        if (more.hidden !== !fit.more) more.hidden = !fit.more
        node.classList.toggle('gone', fit.modes.every(m => m === 'hidden') && !fit.more)
        pins.width = node.offsetWidth
        pins.modes = fit.modes
      }
      const tip = more.hidden ? '' : pins.modes.flatMap((mode, i) => mode === 'hidden' ? [title(i)] : []).join('、')
      if (more.title !== tip) more.title = tip
      return pins.width
    }

    function draw({ line, photo, items, title, slot, notch, room, pinTitle, animate, minWidth }) {
      if (compact.title !== title) compact.title = title
      const picture = drawPortrait(photo)
      const turning = drawLine(line, animate)
      const pinned = drawPins(items)
      const bare = !line.label && !line.icon && !line.parts?.length && !line.value && !line.extra && line.kind !== 'hint'
      const children = [picture, bare && pinned ? null : turning, pinned].filter(Boolean)
      if (compact.childElementCount !== children.length || children.some((child, i) => compact.children[i] !== child)) {
        compact.replaceChildren(...children)
        invalid = true
      }
      compact.classList.toggle('bare', bare)
      if (bare && compact.style.width) compact.style.width = ''
      let width = notch || slot
      if (pinned && !notch) {
        const available = room(bare ? compact.offsetWidth - pinned.offsetWidth : slot + 12)
        const taken = fitPinned(available, pinTitle)
        if (taken) width += taken + 12
      }
      if (notch && pins) pins.dirty = true
      invalid = false
      const wanted = bare && !notch ? '' : width + 'px'
      if (compact.style.width !== wanted) compact.style.width = wanted
      return wanted ? width : Math.max(minWidth, compact.offsetWidth)
    }

    return { draw, invalidate() { invalid = true } }
  }

  root.CapsuleView = { mount }
})(this)
