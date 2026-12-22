//! 宿主到页面的数据投影、定向投递与设置刷新合并。

use std::time::Duration;

use serde_json::{json, Map, Value};
use tauri::{Emitter, EventTarget};

use crate::{
    backplate, connection, data, desk, island, now_ms, pet, plugins, settings, shared, tray,
    wallpaper, Shared,
};

// 只向宿主自己的目标投递。与 emit_to(label, ...) 的标签范围一致，一份数据只序列化一次。
fn page_target(target: &EventTarget, pet_hears: bool) -> bool {
    match target {
        EventTarget::AnyLabel { label }
        | EventTarget::Window { label }
        | EventTarget::Webview { label }
        | EventTarget::WebviewWindow { label } => {
            label == "island" || (pet_hears && label == "pet")
        }
        _ => false,
    }
}

// 桌面只收到小工具。借用本轮投影，不传完整页面或复制嵌套的详情。
#[derive(Clone, Copy, serde::Serialize)]
pub(crate) struct WidgetUpdate<'a> {
    pub widgets: &'a Value,
}

// 同一时间只允许一个任务生成设置快照，防止较慢的旧读取覆盖新的设置。
#[derive(Default)]
pub(super) struct SettingsPush {
    running: bool,
    dirty: bool,
}

impl SettingsPush {
    fn request(&mut self) -> bool {
        self.dirty = true;
        !std::mem::replace(&mut self.running, true)
    }

    fn begin(&mut self) {
        self.dirty = false;
    }

    fn finish(&mut self) -> bool {
        self.running = self.dirty;
        self.running
    }
}

fn widget_settings(config: &Map<String, Value>) -> (Vec<String>, Vec<String>) {
    let list = |key: &str| {
        config
            .get(key)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|v| v.as_str().map(str::to_owned))
            .collect()
    };
    (list("widgetsOff"), list("widgetOrder"))
}

impl Shared {
    // 会话与可视化配置来自同一次刷新，访问窗口和文件前释放状态锁。
    pub fn payload(&self) -> Value {
        let config = self.settings.lock().unwrap().clone();
        let details = Self::details_of(&config);
        let mut now = self.pet.lock().unwrap().page(now_ms(), details);
        let id = config.get("pet").and_then(Value::as_str).unwrap_or("");
        let found = data::pets(&self.dir);
        let sprite = found.iter().find(|p| p.id == id);
        let (temp, settings_open) = {
            let isl = self.island.lock().unwrap();
            (isl.temp, isl.settings_open)
        };
        now["dockPaperUrl"] = json!(data::dock_paper_url(
            &self.dir,
            config.get("dockLook").unwrap_or(&Value::Null)
        ));
        now["lang"] = json!(Self::lang_of(&config));
        now["sprite"] = sprite.map_or(Value::Null, |p| json!(data::asset_url(&p.sheet)));
        now["spriteVersion"] = json!(sprite.map_or(2, |p| p.version));
        now["islandTemp"] = json!(temp);
        now["settingsOpen"] = json!(settings_open);
        now["quiet"] = json!(self.is_quiet());
        now["fullScreen"] = json!(self.is_fullscreen());
        now["plate"] = json!(backplate::available());
        // 任务栏从 taskbar:look 接收系统配色。主岛只读亮暗，无需再读强调色。
        if Self::home_of(&config) != "taskbar" {
            now["winLight"] = json!(wallpaper::system_light());
            now["islandAt"] = json!(island::side(self).name());
        }
        now["widgets"] = self.said_with(widget_settings(&config));
        now["config"] = Value::Object(config);
        let unconnected = !connection::seems_connected();
        now["unconnected"] = json!(unconnected);
        if unconnected {
            now["tools"] = json!(connection::tools_here());
        }
        now
    }

    pub fn send_to_pet(&self) {
        let _ = self.app.emit_to("pet", "pet:update", self.payload());
    }

    pub(crate) fn to_pages(&self, event: &str, payload: impl serde::Serialize + Clone) {
        // 宠物回家后不再接收完整更新，重新出现时由 send_to_pet 补齐。
        let pet_hears = event != "pet:update" || pet::is_up(self);
        let _ = self
            .app
            .emit_filter(event, payload, |target| page_target(target, pet_hears));
    }

    pub fn redraw(&self) {
        let page = self.payload();
        self.to_pages("pet:update", &page);
        tray::refresh_with(self, &page);
        self.push_settings();
        desk::push_widgets(self, Some(&page["widgets"]));
    }

    pub fn redraw_widgets(&self) {
        let widgets = self.widgets_said();
        let _ = self
            .app
            .emit_to("island", "pet:widgets", WidgetUpdate { widgets: &widgets });
        self.push_settings();
        desk::push_widgets(self, Some(&widgets));
    }

    fn said_with(&self, (off, order): (Vec<String>, Vec<String>)) -> Value {
        self.widgets
            .lock()
            .unwrap()
            .said(now_ms(), &off, &order, &plugins::owner_of)
    }

    pub(crate) fn widgets_said(&self) -> Value {
        let lists = widget_settings(&self.settings.lock().unwrap());
        self.said_with(lists)
    }

    pub fn widgets_view(&self) -> Value {
        let (off, order) = widget_settings(&self.settings.lock().unwrap());
        self.widgets
            .lock()
            .unwrap()
            .view(now_ms(), &off, &order, &plugins::owner_of)
    }

    pub fn push_settings(&self) {
        if !self.island.lock().unwrap().settings_open
            || !self.push_pending.lock().unwrap().request()
        {
            return;
        }
        let sh = shared(&self.app);
        // 设置会访问磁盘和系统接口。在已有阻塞线程池中合并窗口内的刷新，不占用异步执行线程。
        tauri::async_runtime::spawn_blocking(move || loop {
            std::thread::sleep(Duration::from_millis(250));
            sh.push_pending.lock().unwrap().begin();
            if sh.island.lock().unwrap().settings_open {
                let snapshot = settings::snapshot(&sh);
                if sh.island.lock().unwrap().settings_open {
                    let _ = sh.app.emit_to("island", "settings:changed", snapshot);
                }
            }
            if !sh.push_pending.lock().unwrap().finish() {
                break;
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_burst_uses_one_snapshot_and_preserves_updates_during_delivery() {
        let mut pending = SettingsPush::default();
        assert!(pending.request());
        assert!(!pending.request());
        pending.begin();
        assert!(!pending.finish(), "等待期间的更新已被第一次快照覆盖");
        assert!(pending.request());
        pending.begin();
        assert!(!pending.request());
        assert!(!pending.request());
        assert!(pending.finish(), "读取或发送期间的更新要再读一次");
        pending.begin();
        assert!(!pending.finish());
        assert!(pending.request());
    }

    #[test]
    fn page_updates_never_target_plugins_or_the_desktop() {
        for pet_up in [false, true] {
            for target in [
                EventTarget::App,
                EventTarget::Any,
                EventTarget::from("desk-1"),
                EventTarget::from("plugin"),
            ] {
                assert!(!page_target(&target, pet_up));
            }
            for label in ["pet", "island"] {
                let want = label == "island" || pet_up;
                assert_eq!(page_target(&EventTarget::from(label), pet_up), want);
                assert_eq!(
                    page_target(&EventTarget::webview_window(label), pet_up),
                    want
                );
                assert_eq!(page_target(&EventTarget::webview(label), pet_up), want);
                assert_eq!(page_target(&EventTarget::window(label), pet_up), want);
            }
        }
    }

    #[test]
    fn a_widget_event_exposes_only_the_existing_widgets_field() {
        let page = json!({"widgets":[{"id":"monitor","value":2}],"config":{"private":true},"list":[{"project":"a"}]});
        let event = WidgetUpdate {
            widgets: &page["widgets"],
        };
        assert_eq!(
            serde_json::to_value(event).unwrap(),
            json!({"widgets":[{"id":"monitor","value":2}]})
        );
    }
}
