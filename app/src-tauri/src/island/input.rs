//! 主岛指针采样、拖放命中与事件边界。

use super::Island;

type Rect = (i32, i32, i32, i32);

// 胶囊、页面上报的逻辑区域、插件预留的物理区域，依次短路。只在前两者都没命中时请求插件列表。
fn dock_hit_rects<'a>(
    pill: Option<Rect>,
    solid: &'a [[f64; 4]],
    psf: f64,
    pos: (i32, i32),
    reservations: impl FnOnce() -> Vec<(f64, f64, f64, f64)> + 'a,
) -> impl Iterator<Item = Rect> + 'a {
    let page = solid.iter().filter_map(move |s| {
        let x = pos.0 + (s[0] * psf) as i32;
        let y = pos.1 + (s[1] * psf) as i32;
        let w = (s[2] * psf) as i32;
        let h = (s[3] * psf) as i32;
        (w > 2 && h > 2).then_some((x, y, w, h))
    });
    let external = std::iter::once_with(reservations)
        .flatten()
        .filter_map(|(x, y, w, h)| {
            let r = (
                x.round() as i32,
                y.round() as i32,
                w.round() as i32,
                h.round() as i32,
            );
            (r.2 > 2 && r.3 > 2).then_some(r)
        });
    pill.into_iter().chain(page).chain(external)
}

// 每次按下只有一个起点，状态随岛锁一起读写，避免在轮询里分别同步多个全局标记。
#[derive(Default)]
pub(super) enum Drag {
    #[default]
    Idle,
    Captured,
    Outside,
    Border(u64),
}

impl Drag {
    pub(super) fn captured(&self) -> bool {
        matches!(self, Self::Captured)
    }

    fn update(
        &mut self,
        down: bool,
        caught: impl FnOnce() -> bool,
        zone: impl FnOnce() -> Option<Rect>,
        now: impl FnOnce() -> u64,
    ) -> Option<Rect> {
        if !down {
            *self = Self::Idle;
            return None;
        }
        if self.captured() || (matches!(self, Self::Idle) && caught()) {
            *self = Self::Captured;
            return None;
        }
        let Some(rect) = zone() else {
            *self = Self::Outside;
            return None;
        };
        match *self {
            Self::Outside => Some(rect),
            Self::Border(since) => (now().saturating_sub(since) >= 260).then_some(rect),
            _ => {
                *self = Self::Border(now());
                None
            }
        }
    }
}

impl Island {
    pub(super) fn pointer_wait(
        &self,
        cursor: (i32, i32),
        pill: Option<Rect>,
        seen: &crate::pointer::Look,
        held: bool,
    ) -> u64 {
        if self.drop_zone.is_some() {
            return 40;
        }
        if held {
            return 50;
        }
        // 系统会把鼠标事件穿透给底下的窗口，靠这里发现首次移入。
        // 只在指针移动且有真实胶囊时加速，静止、拖放和任务栏仍走原节奏。
        let normal = if self.ct.over {
            50
        } else if seen.forward || self.editing || !self.solid.is_empty() {
            30
        } else if seen.near {
            80
        } else {
            200
        };
        let Some((x, y, w, h)) = pill.filter(|_| seen.moved) else {
            return normal;
        };
        let approaching =
            crate::pointer::within(cursor, (x, y), (w, h), (160.0 * self.sf()) as i32);
        normal.min(if approaching || self.ct.over { 16 } else { 64 })
    }

    pub(super) fn drag_zone(
        &mut self,
        cursor: (i32, i32),
        down: bool,
        pill: Option<Rect>,
    ) -> Option<Rect> {
        let sf = self.page_sf();
        let pos = self.pos;
        let pad = (12.0 * self.sf()) as i32;
        self.drag.update(
            down,
            || {
                self.holding || self.ct.over || self.ct.caught() || {
                    let x = (cursor.0 - pos.0) as f64 / sf;
                    let y = (cursor.1 - pos.1) as f64 / sf;
                    crate::pointer::on_solid(&self.solid, x, y)
                }
            },
            || {
                dock_hit_rects(pill, &self.solid, sf, pos, crate::plugin_dock::reservations)
                    .find(|r| crate::pointer::within(cursor, (r.0, r.1), (r.2, r.3), pad))
                    .map(|(x, y, w, h)| (x - pad, y - pad, w + 2 * pad, h + 2 * pad))
            },
            crate::now_ms,
        )
    }

    pub(super) fn dock_events(
        &mut self,
        cursor: (i32, i32),
        pill: Option<Rect>,
        down: bool,
    ) -> DockEvents {
        let on = pill.is_some_and(|r| crate::pointer::within(cursor, (r.0, r.1), (r.2, r.3), 0));
        let boundary = (on != self.pointer_on).then_some(on);
        self.pointer_on = on;
        let view = if self.view.is_empty() {
            "compact"
        } else {
            self.view
        };
        let movement = on.then_some((view, self.stow.stowed, self.over_full));
        let mut click = None;
        if on && down {
            let now = crate::now_ms();
            let elapsed = now.saturating_sub(self.pill_click_at);
            if elapsed > 250 {
                click = Some(if elapsed <= 500 && self.pill_click_at != 0 {
                    "double"
                } else {
                    "left"
                });
                self.pill_click_at = now;
            }
        }
        DockEvents {
            boundary,
            movement,
            click,
        }
    }
}

pub(super) struct DockEvents {
    boundary: Option<bool>,
    movement: Option<(&'static str, bool, bool)>,
    click: Option<&'static str>,
}

impl DockEvents {
    // 调插件前已释放主岛锁，避免在窗口投递期间阻塞布局和指针。
    pub(super) fn send(self, (x, y): (i32, i32)) {
        if let Some(on) = self.boundary {
            crate::plugin_dock::notify_pointer(on);
        }
        if let Some((view, stowed, over_full)) = self.movement {
            crate::plugin_dock::notify_pointer_move(x, y, view, stowed, over_full);
        }
        if let Some(button) = self.click {
            crate::plugin_dock::notify_click(button, x, y);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pointer::ClickThrough;

    #[test]
    fn moving_towards_pill_is_fast_without_speeding_up_idle_or_drag() {
        let mut isl = Island {
            sf: 1.5,
            ..Island::default()
        };
        let pill = Some((-1790, 12, 630, 54));
        let mut seen = crate::pointer::Look {
            ignore: None,
            pointer: None,
            near: false,
            moved: true,
            forward: false,
        };
        let approaching = (-1400, 260);
        let far = (-1400, 900);
        assert!(isl.pointer_wait(approaching, pill, &seen, false) <= 16);
        assert!(isl.pointer_wait(far, pill, &seen, false) <= 64);
        assert_eq!(isl.pointer_wait(approaching, None, &seen, false), 200);
        assert_eq!(isl.pointer_wait(approaching, pill, &seen, true), 50);
        seen.moved = false;
        assert_eq!(isl.pointer_wait(approaching, pill, &seen, false), 200);
        seen.forward = true;
        assert_eq!(isl.pointer_wait(approaching, pill, &seen, false), 30);
        seen.moved = true;
        assert!(isl.pointer_wait(approaching, pill, &seen, false) <= 16);
        isl.drop_zone = pill;
        assert_eq!(isl.pointer_wait(approaching, pill, &seen, false), 40);
    }

    #[test]
    fn no_drag_work_on_release_or_a_captured_press() {
        let mut drag = Drag::default();
        let zone = || panic!("不应读取占位区域");
        let clock = || panic!("不应读取时间");
        assert_eq!(drag.update(false, || panic!(), zone, clock), None);
        assert_eq!(drag.update(true, || true, zone, clock), None);
        assert!(drag.captured());
        assert_eq!(drag.update(true, || panic!(), zone, clock), None);
        assert_eq!(drag.update(false, || panic!(), zone, clock), None);
        assert!(!drag.captured());
    }

    #[test]
    fn border_press_keeps_its_original_hold_threshold() {
        let mut drag = Drag::default();
        let rect = Some((1, 2, 30, 40));
        assert_eq!(drag.update(true, || false, || rect, || 100), None);
        assert_eq!(drag.update(true, || true, || rect, || 359), None);
        assert_eq!(drag.update(true, || true, || rect, || 360), rect);
    }

    #[test]
    fn matching_pill_never_reads_plugin_reservations() {
        let pill = Some((100, 10, 300, 36));
        let mut rows = dock_hit_rects(pill, &[], 1., (0, 0), || panic!("已有命中"));
        assert_eq!(rows.next(), pill);
    }

    // 2.3.4（#88 H10）：主岛命中集合 = 胶囊 + 页面 solid（经缩放/平移）+ 插件浮窗占位。
    #[test]
    fn reservations_and_solid_join_the_dock_hit_set() {
        // 胶囊在物理像素下 (100,8,300,36)。
        let pill = Some((100, 8, 300, 36));
        // 页面 solid：逻辑像素 (10, 40, 20, 20)，页面缩放 1.5、岛原点 (100, 0)
        // → 物理 (100+15, 0+60, 30, 30)。
        let solid: Vec<[f64; 4]> = vec![[10.0, 40.0, 20.0, 20.0]];
        // 插件浮窗占位（已是物理像素）：(694, 52, 531, 72) —— 就是 #88 B2 里那条长条。
        let reservations: Vec<(f64, f64, f64, f64)> = vec![(694.0, 52.0, 531.0, 72.0)];

        let rects =
            dock_hit_rects(pill, &solid, 1.5, (100, 0), || reservations).collect::<Vec<_>>();
        assert!(rects.contains(&(100, 8, 300, 36)), "胶囊在命中集合里");
        assert!(
            rects.contains(&(115, 60, 30, 30)),
            "页面上报的 solid 经缩放/平移到物理坐标"
        );
        assert!(
            rects.contains(&(694, 52, 531, 72)),
            "插件浮窗占位并入主岛命中集合（#88 H10）"
        );

        // 没有占位时，命中集合不含浮窗矩形——与 2.2.3 一致。
        let none = dock_hit_rects(pill, &solid, 1.5, (100, 0), Vec::new).collect::<Vec<_>>();
        assert!(!none.contains(&(694, 52, 531, 72)), "无占位时不含浮窗矩形");
        assert_eq!(none.len(), 2, "只有胶囊 + solid 两块");
    }

    // 在 Dock 内部用鼠标选中文字或长按拖动（>= 260ms）不得触发外部拖放穿透，
    // 且外部拖放结束后 ClickThrough 状态机必须立即恢复可点击（无需先点桌面）。
    #[test]
    fn selecting_or_dragging_inside_dock_never_locks_out_clicks() {
        let mut drag = Drag::default();
        let mut step = |down, over: bool, caught, now| {
            drag.update(down, || caught, || over.then_some((1, 2, 3, 4)), || now)
                .is_some()
        };

        // 1. 在已捕获鼠标的 Dock 内部按下并长按超过 260ms（框选/长按拖动），甚至中途移出 zone 再移回：
        assert!(!step(true, true, true, 1000));
        assert!(!step(true, true, true, 1300));
        assert!(!step(true, false, true, 1500));
        assert!(!step(true, true, true, 1800));
        // 松开鼠标：状态归零。
        assert!(!step(false, true, true, 2000));

        // 2. 从外部桌面按下（dock_caught = false, over_zone = false）并拖入检测区：
        assert!(!step(true, false, false, 3000));
        assert!(step(true, true, false, 3100));

        // 3. 外部拖放期间 ClickThrough 切为 Pass（Some(true)），松手后立即切回 Catch（Some(false)）：
        let mut ct = ClickThrough::default();
        let (pos, size) = ((0, 0), (1000, 200));
        assert_eq!(ct.set_over(true, false, false), Some(false));
        assert!(ct.caught());
        // 外部拖放激活（passive = true）→ 同步切为穿透 Some(true)
        let during_drag = ct.look((200, 20), pos, size, 1.0, 1.0, false, true, &[]);
        assert_eq!(during_drag.ignore, Some(true));
        assert!(!ct.caught());
        // 松开鼠标（passive = false），光标仍在原位 (200, 20) → 立即恢复不穿透 Some(false)
        let after_drop = ct.look((200, 20), pos, size, 1.0, 1.0, false, false, &[]);
        assert_eq!(after_drop.ignore, Some(false));
        assert!(ct.caught());
    }
}
