//! 主岛几何只依赖当前状态。窗口使用物理像素，页面布局使用逻辑像素。
use super::{Island, Side, TOP};

/// 胶囊未上报尺寸时没有命中区。左、右贴边时和顶部保持相同间距。
pub(super) fn closed_rect(isl: &Island) -> Option<(i32, i32, i32, i32)> {
    // 2.2.0 §7：页面还没报过 closed 尺寸时**不再**用 500×36 的虚构矩形兜底——那个默认
    // 值会在没有任何订阅者、也没有真实胶囊的区域上捕获拖入（旧 stash 子岛就靠它）。
    // 没有真实尺寸就当作「胶囊不在」，拖放检测区随之不存在。
    let (w, h) = isl.stow.closed;
    if !isl.created || !(w > 0.0 && h > 0.0) {
        return None;
    }
    // 页面缩放可以与显示器缩放不同。
    let sf = isl.page_sf();
    let (w, h) = ((w * sf).round() as i32, (h * sf).round() as i32);
    let top = (TOP * sf).round() as i32;
    let x = match isl.at {
        Side::Left => isl.pos.0 + top,
        Side::Right => isl.pos.0 + isl.size.0 - w - top,
        Side::Center => isl.pos.0 + (isl.size.0 - w) / 2,
    };
    // 位移已是物理像素。仅平移胶囊，窗口和宽高保持不变。
    let [dx, dy] = isl.stow.oled;
    Some((x + dx, isl.pos.1 + top + dy, w, h))
}

// ---------------------------------------------------------------------------------------
// 2.2.2：给外部窗口 Hook 读的几何与状态（只读，不改变任何绘制）
// ---------------------------------------------------------------------------------------

/// 主岛的实时几何与状态，供 `plugin_window` 的 `dock.rect()` 与几何事件使用。
/// 只读快照：不改动 `island` 的任何字段，也不触发重排。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DockSnapshot {
    /// 主岛窗口矩形（物理像素）：非任务栏形态下宽 = 工作区宽、高 132 逻辑像素。
    pub window: Option<(i32, i32, i32, i32)>,
    /// 可见胶囊矩形（物理像素）；页面还没报过尺寸时为 None。
    pub capsule: Option<(i32, i32, i32, i32)>,
    /// 页面视图形态：compact / expanded / settings / ask。
    pub view: &'static str,
    /// 已滑出屏幕（isl-stowed）。
    pub stowed: bool,
    /// Dock 全局隐藏。
    pub hidden: bool,
    /// 有窗口全屏，主岛避让（over-full）。
    pub fullscreen: bool,
    /// 该屏 DPI。
    pub scale: f64,
}

impl Island {
    /// 动画期间上报的胶囊外框，只在足够新的时候采用。
    ///
    /// 页面用 `requestAnimationFrame` 逐帧上报，但 rAF 在窗口不可见时会被系统
    /// 暂停、页面崩溃时更是直接停掉。没有这道时效判断，胶囊就会永久停在最后
    /// 一帧的位置上，订阅者看到的几何从此是错的。
    fn fresh_capsule_anim(&self) -> Option<(i32, i32, i32, i32)> {
        let (rect, at) = self.capsule_anim?;
        // 动画本身 220ms，上报循环 320ms；给到 1 秒的宽容，之后交还 closed_rect。
        ((crate::now_ms() as u64).saturating_sub(at) <= 1000u64).then_some(rect)
    }

    pub(super) fn dock_snapshot(&self) -> DockSnapshot {
        let window = if self.created && self.size.0 > 0 && self.size.1 > 0 {
            Some((self.pos.0, self.pos.1, self.size.0, self.size.1))
        } else {
            None
        };
        DockSnapshot {
            window,
            capsule: self.fresh_capsule_anim().or_else(|| closed_rect(self)),
            // 页面还没上报过（或上报了不认识的值）时按 compact 算：那是默认形态。
            view: if self.view.is_empty() { "compact" } else { self.view },
            stowed: self.stow.stowed,
            hidden: !self.shown,
            fullscreen: self.over_full,
            scale: self.sf(),
        }
    }
}
