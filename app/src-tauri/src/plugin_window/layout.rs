//! 插件窗口的锚点、尺寸和工作区约束。只做计算，不访问窗口或锁。
use super::{Anchor, AnchorBase, Rec, Width};
use crate::island::DockSnapshot;

/// 整窗、可见胶囊和显示器的变化有不同的订阅范围。
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Change {
    Screens,
    Window,
    Capsule { width_changed: bool },
}

impl Change {
    pub(super) fn between(before: Option<DockSnapshot>, after: DockSnapshot) -> Option<Self> {
        let Some(before) = before else { return Some(Self::Window) };
        if before.window != after.window || before.scale != after.scale {
            return Some(Self::Window);
        }
        (before.capsule != after.capsule).then(|| Self::Capsule {
            width_changed: before.capsule.map(|r| r.2) != after.capsule.map(|r| r.2),
        })
    }

    pub(super) fn affects(self, rec: &Rec) -> bool {
        match self {
            Self::Screens => true,
            Self::Window => rec.anchor != Anchor::Screen,
            Self::Capsule { width_changed } => {
                rec.anchor != Anchor::Screen && (rec.anchor_base == AnchorBase::Capsule
                    || (width_changed && matches!(rec.width, Width::Dock { .. })))
            }
        }
    }
}

pub(super) fn fit_outer(area: crate::screen::Area, (x,y): (i32,i32), (iw,ih): (u32,u32), (ow,oh): (u32,u32)) -> (i32,i32,u32,u32) {
    let border_w = ow.saturating_sub(iw);
    let border_h = oh.saturating_sub(ih);
    let iw = iw.min((area.w.max(1) as u32).saturating_sub(border_w).max(1));
    let ih = ih.min((area.h.max(1) as u32).saturating_sub(border_h).max(1));
    (x.clamp(area.x, area.x + (area.w - (iw + border_w) as i32).max(0)),
     y.clamp(area.y, area.y + (area.h - (ih + border_h) as i32).max(0)), iw, ih)
}

pub(super) fn placement(rec: &Rec, screens: &crate::screen::Screens, dock: Option<(i32, i32, i32, i32)>, capsule: Option<(i32, i32, i32, i32)>, fallback_sf: f64) -> (i32, i32, i32, i32) {
    let base = screens.primary.or_else(|| screens.near(0, 0));
    let target = if rec.anchor == Anchor::Screen {
        let sf = base.map_or(fallback_sf, |area| area.sf);
        let (x,y) = base.map_or((0,0), |area| (area.x,area.y));
        screens.near(x + (rec.offset_x * sf).round() as i32, y + (rec.offset_y * sf).round() as i32)
    } else {
        dock.and_then(|(x,y,w,h)| screens.near(x+w/2,y+h/2)).or(base)
    };
    let sf = target.map_or(fallback_sf, |area| area.sf).max(0.5);
    // 2.2.2（C4）：width:'dock' 跟随胶囊当前宽度。胶囊是物理像素，先换成逻辑。
    let capsule_logical = capsule.map(|(_, _, w, _)| w as f64 / sf);
    let width = ((rec.width.resolve(capsule_logical) * sf).round() as i32).min(target.map_or(i32::MAX, |a| a.w.max(1)));
    let height = ((rec.height * sf).round() as i32).min(target.map_or(i32::MAX, |a| a.h.max(1)));
    let (x, y) = match rec.anchor {
        Anchor::Screen => {
            let origin = base.map(|a| (a.x, a.y)).unwrap_or((0, 0));
            let screen_sf = base.map_or(fallback_sf, |a| a.sf).max(0.5);
            (origin.0 + (rec.offset_x * screen_sf).round() as i32, origin.1 + (rec.offset_y * screen_sf).round() as i32)
        }
        Anchor::DockLeft | Anchor::DockBottom => {
            // 2.2.2（B2）：anchorBase 决定基准。缺省 window 保持 2.2.1 的行为；
            // capsule 让窗口贴可见胶囊；胶囊尺寸还没上报时回落到窗口。
            let reference = match rec.anchor_base {
                AnchorBase::Capsule => capsule.or(dock),
                AnchorBase::Window => dock,
            };
            match reference {
                Some((rx, ry, rw, rh)) => {
                    // 锚点：dock-left 取基准的左缘中点，dock-bottom 取其底边中点
                    // （2.3.4/P4：与 dock-left 对称，修正旧版取左下角导致长条贴屏幕最左）。
                    let point = match rec.anchor {
                        Anchor::DockLeft => (rx, ry + rh / 2),
                        _ => (rx + rw / 2, ry + rh),
                    };
                    let point = (point.0 + (rec.offset_x * sf).round() as i32, point.1 + (rec.offset_y * sf).round() as i32);
                    rec.align.offset(point, (width, height))
                }
                // 没有 Dock 窗口（主岛还没建）时退到主显示器工作区中央，不让窗口跑到屏幕外。
                None => {
                    let area = screens.primary;
                    area.map(|a| (a.x + (a.w - width) / 2, a.y + (a.h - height) / 2)).unwrap_or((0, 0))
                }
            }
        }
    };
    let (x, y) = target.map_or((x,y), |area| (
        x.clamp(area.x, area.x + area.w.max(width) - width),
        y.clamp(area.y, area.y + area.h.max(height) - height),
    ));
    (x, y, width, height)
}

/// 2.3.4（#88 H7）：`placement` 之上加「胶囊未知时保持上次位置」。
/// 只有 anchorBase=capsule 且这次拿不到胶囊、但有上次摆放结果时才保持；其余走既有 `placement`。
pub(super) fn placement_h7(rec: &Rec, screens: &crate::screen::Screens, dock: Option<(i32, i32, i32, i32)>, capsule: Option<(i32, i32, i32, i32)>, fallback_sf: f64, last_rect: Option<(i32, i32, i32, i32)>) -> (i32, i32, i32, i32) {
    if rec.anchor_base == AnchorBase::Capsule && capsule.is_none() {
        if let Some((lx, ly, lw, lh)) = last_rect {
            return (lx, ly, lw, lh);
        }
    }
    placement(rec, screens, dock, capsule, fallback_sf)
}
