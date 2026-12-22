//! 本地热点微基准。用同一构建配置和输入比较，CI 不设机器相关的时间门槛。
use crate::{
    plugins,
    state::{Hold, Pet},
    widgets::Widgets,
};
use serde_json::{json, Value};
use std::{hint::black_box, time::Instant};

fn measure<T>(name: &str, count: u32, mut run: impl FnMut() -> T) {
    for _ in 0..20 {
        black_box(run());
    }
    let mut samples = [0; 7];
    for sample in &mut samples {
        let start = Instant::now();
        for _ in 0..count {
            black_box(run());
        }
        *sample = start.elapsed().as_nanos() / u128::from(count);
    }
    samples.sort_unstable();
    eprintln!("{name}（每轮 {count} 次）中位数为 {} 纳秒/次", samples[3]);
}

#[test]
#[ignore = "手动测量会话、指针与小工具路径"]
fn render_hot_paths() {
    let mut pet = Pet::default();
    let mut widgets = Widgets::default();
    let mut order = Vec::new();
    for n in 0..32 {
        let id = format!("ci-{n}");
        let mood = if n % 5 == 0 { "waiting" } else { "working" };
        pet.apply(
            &json!({"session":id,"project":"atoll","mood":mood}),
            n,
            Hold::Seen,
        )
        .unwrap();
        widgets.put(&json!({"id":id,"label":"构建","value":"运行中","detail":{"sizes":["s","m"],"extra":"状态"}}), n).unwrap();
        order.push(id);
    }
    order.reverse();
    measure("指针读取心情", 10_000, || black_box(&pet).mood(100));
    measure("会话快照", 200, || {
        (pet.get(100, true), pet.second(), pet.list(true))
    });
    measure("小工具快照", 200, || {
        let all = widgets.view(100, &[], &order, &plugins::owner_of);
        Value::Array(
            all.as_array()
                .unwrap()
                .iter()
                .filter(|w| !w["value"].is_null())
                .cloned()
                .collect(),
        )
    });
}
