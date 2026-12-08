//! 3.0.0 命令行开关单层兼容表：写出名统一为 `--atoll-*`，仅保留单层 2.x 旧名
//! `--fish-dock-*` 只读映射，彻底清除更早的历史开关。
//!
//! 表的方向是「旧 → 新」。只做整词替换，不做子串替换（`--fish-dock-x=1` 这种带值
//! 写法不属于这些开关，原样留着）。
pub const ALIASES: [(&str, &str); 12] = [
    ("--fish-dock-ensure-running", "--atoll-ensure-running"),
    ("--fish-dock-codex-hook", "--atoll-codex-hook"),
    ("--fish-dock-agy-hook", "--atoll-agy-hook"),
    ("--fish-dock-zcode-hook", "--atoll-zcode-hook"),
    ("--fish-dock-dsh-hook", "--atoll-dsh-hook"),
    ("--fish-dock-reasonix-hook", "--atoll-reasonix-hook"),
    ("--fish-dock-out-of-job", "--atoll-out-of-job"),
    ("--fish-dock-hw-dump", "--atoll-hw-dump"),
    ("--fish-dock-lhm", "--atoll-lhm"),
    ("--fish-dock-sensors", "--atoll-sensors"),
    ("--fish-dock-sensors-setup", "--atoll-sensors-setup"),
    ("--fish-dock-sensors-remove", "--atoll-sensors-remove"),
];

/// 一个参数归一到写出名：旧名换成新名，其余原样返回。
pub fn canonical(arg: &str) -> &str {
    ALIASES.iter().find(|(legacy, _)| *legacy == arg).map_or(arg, |(_, now)| *now)
}

/// 一个参数是不是 `flag`（新名）——旧名同样算，因为它是同一个开关。
pub fn is_flag(arg: &str, flag: &str) -> bool {
    canonical(arg) == flag
}

/// 命令行整体归一（保持顺序与个数：调用点按位置取参数）。
pub fn modernize(args: Vec<String>) -> Vec<String> {
    args.into_iter().map(|arg| canonical(&arg).to_string()).collect()
}

/// 旧名的全部写法：识别「这条命令里有没有我们的开关」时，新旧一起比。
pub fn legacy_names() -> impl Iterator<Item = &'static str> {
    ALIASES.iter().map(|(legacy, _)| *legacy)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_flag_names_are_read_as_the_new_ones() {
        assert_eq!(canonical("--fish-dock-codex-hook"), "--atoll-codex-hook");
        assert_eq!(canonical("--fish-dock-ensure-running"), "--atoll-ensure-running");
        assert_eq!(canonical("--atoll-codex-hook"), "--atoll-codex-hook");
        assert_eq!(canonical("--atoll-at-login"), "--atoll-at-login", "不在表里的开关原样");
        assert_eq!(canonical("Stop"), "Stop");
        assert_eq!(canonical("--fish-dock-hook"), "--fish-dock-hook", "不做子串/近似匹配");
        assert!(is_flag("--fish-dock-sensors", "--atoll-sensors"), "旧名与同名新开关是同一个");
        assert!(!is_flag("--fish-dock-sensors-setup", "--atoll-sensors"), "相邻开关不许混");
    }

    #[test]
    fn modernizing_keeps_the_command_line_shape() {
        let args: Vec<String> = ["Atoll.exe", "--fish-dock-sensors", "47213", "C:\\data"].iter().map(|a| a.to_string()).collect();
        assert_eq!(modernize(args), vec!["Atoll.exe", "--atoll-sensors", "47213", "C:\\data"]);
    }

    #[test]
    fn every_legacy_name_maps_to_a_distinct_new_name() {
        for (legacy, now) in ALIASES {
            assert!(legacy.starts_with("--fish-dock-"), "{legacy}");
            assert!(now.starts_with("--atoll-"), "{now}");
            assert_ne!(legacy, now);
        }
        for (_, now) in ALIASES {
            assert!(!ALIASES.iter().any(|(legacy, _)| *legacy == now), "{now} 仍是旧名写法");
        }
    }
}
