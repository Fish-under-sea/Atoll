<div align="center">
<p>
<a href="README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/key-zh-zh-dark-v306.png"><img src="assets/readme/key-zh-zh-light-v306.png" width="74" alt="中文"></picture></a>
<a href="README.en.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/key-en-zh-dark-v306.png"><img src="assets/readme/key-en-zh-light-v306.png" width="108" alt="English"></picture></a>
<a href="#install"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/key-start-en-dark-v306.png"><img src="assets/readme/key-start-en-light-v306.png" width="126" alt="Get started"></picture></a>
</p>
<h1><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-en-dark-v306.png"><img src="assets/readme/hero-en-light-v306.png" width="1440" alt="Atoll: a quiet desktop island for AI sessions and plugins."></picture></h1>
<p>
<a href="https://github.com/Fish-under-sea/Atoll/releases/tag/v3.0.6"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/stat-version-en-dark-v306.png"><img src="assets/readme/stat-version-en-light-v306.png" width="23%" alt="Current version v3.0.6"></picture></a>
<a href="#install"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/stat-desktop-en-dark-v306.png"><img src="assets/readme/stat-desktop-en-light-v306.png" width="23%" alt="Two docking modes: taskbar and island"></picture></a>
<a href="#workspace"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/stat-mail-en-dark-v306.png"><img src="assets/readme/stat-mail-en-light-v306.png" width="23%" alt="Mail management: combined inbox and mark all as read"></picture></a>
<a href="https://github.com/Fish-under-sea/Atoll-Plugins"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/stat-channels-en-dark-v306.png"><img src="assets/readme/stat-channels-en-light-v306.png" width="23%" alt="Three independent official plugins"></picture></a>
</p>
<p>
<a href="https://github.com/Fish-under-sea/Atoll/releases/tag/v3.0.6"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/key-download-en-dark-v306.png"><img src="assets/readme/key-download-en-light-v306.png" width="168" alt="Downloads and Releases"></picture></a>
<a href="docs/releases/release-3.0.6.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/key-release-en-dark-v306.png"><img src="assets/readme/key-release-en-light-v306.png" width="112" alt="Changelog"></picture></a>
<a href="https://github.com/Fish-under-sea/Atoll/issues"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/key-issues-en-dark-v306.png"><img src="assets/readme/key-issues-en-light-v306.png" width="120" alt="Report an issue"></picture></a>
</p>
</div>

<table>
<tr>
<td>
<p><strong>3.0.6 · Windows 10/11 x64</strong> — a desktop island &amp; plugin workspace for Agent sessions, notifications, mail and independent plugins.</p>
<p><a href="https://github.com/Fish-under-sea/Atoll/releases/tag/v3.0.6">Download</a> · <a href="README.md">中文</a> · <a href="https://github.com/Fish-under-sea/Atoll-Plugins">Official plugins</a> · <a href="docs/releases/release-3.0.6.md">Release notes</a></p>
</td>
<td width="232" align="center" valign="middle">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="assets/readme/join-qq-dark.jpg">
<img src="assets/readme/join-qq-light.jpg" alt="Atoll beta group QR code, QQ 945310176" width="210">
</picture>
<p><sub>Scan to join the beta group · QQ 945310176</sub></p>
</td>
</tr>
</table>

## Features

What the host itself provides. Business content — models, notifications, proxy — arrives as plugins; where to find it and what you can do there is the next section.

| Capability | What it does |
| --- | --- |
| Settings | Five fixed pages (General / Agent / Appearance / Mail / Plugins) in a fixed section order; the regression test reads the spec file and compares. |
| Plugin install and update | Source, platform and resource digests are validated; official plugins resolve npm `@fish-under-sea/atoll-plugin-*` → npmmirror → GitHub release; install/update are journaled transactions (interrupted installs resume, unverifiable ones roll back) and only the current version is kept. One three-state autostart button per card: on "Turn off autostart", off "Start with Atoll", no-autostart capability "No autostart needed" (display only). The only solid button on a card is Update; uninstall and "Open plugin logs" move into More. |
| About and notes | Brand image first and centred, clickable to the official site (override `url.official_site`); notes show only the latest version's highlights with the full text collapsed; sources are GitHub → Gitee → local cache (Gitee is skipped explicitly when unconfigured); updates finish entirely in-app. |
| Global shortcuts | A recorder in Settings; an occupied combination is reported, and after 30 seconds without a usable one the recorder gives up instead of hanging. |
| Theme and legibility | White on dark, black on light; the contrast audit (`app/scripts/check-contrast.mjs`) reports zero violations. |
| Network and cache | Gallery and downloads use one egress (respecting proxy settings, falling back to direct); timeouts are tiered and configurable; the gallery has an offline LRU cache. Mail reconnects use exponential backoff, a circuit breaker and persisted state. |
| Memory | Hidden means resting (a hidden page gets `IsVisible=false` and a Low memory target); `check_quiet` no longer lifts hidden pages back to normal; a parked plugin iframe retires after five minutes. |

## Workspace

This section is only about entry points and operations; capability detail is above.

| Page | Where to find it | What you can do |
| --- | --- | --- |
| Island | Taskbar home or floating island home; the context menu switches docking mode | Read session and approval state, open a recent task, drag it to another spot, collapse back to the tray |
| Mail | The Mail page in the workspace | Combined inbox, filters, quick actions, one- and two-column layouts |
| Model workspace | A page that appears once a model plugin is installed | Configure provider accounts, model catalog and APIs inside that plugin's own UI |
| Plugin center | Settings → Plugins | After GitHub sign-in and the Star check: install, enable, disable, uninstall, and flip the three-state autostart switch |

## Changelog

Business code, plugin packages and the store catalog are maintained in [Atoll-Plugins](https://github.com/Fish-under-sea/Atoll-Plugins); this repository owns the desktop host, SDK, installer and plugin management.

- **3.0.6** · [Liquid Glass · Agent UI](docs/releases/release-3.0.6.md)
- **3.0.5** · [Prismux · `interactions-v1` · `/ask`](docs/releases/release-3.0.5.md)
- **3.0.4** · [Atoll · Liquid Glass](docs/releases/release-3.0.4.md)
- **3.0.3** · [Pi & Prismux](https://github.com/Fish-under-sea/Atoll/pull/104) · [OLED & Liquid Glass](https://github.com/Fish-under-sea/Atoll/pull/105) · [3.0.3](docs/releases/release-3.0.3.md)
- **3.0.2**: adds `atoll:theme` delivery and live `plugin:theme-changed` broadcasting to external native plugin windows (#102) so child islands/floating windows follow liquid glass and transparency in real time; fixes silent in-app update relaunch (`/S /RELAUNCH` + `Quit::Wakeable`) and multi-source digest fallback; adds single-hop compatibility for 2.x `fish-dock/*` mail & backup formats and aligns the backup panel layout. [Full notes](docs/releases/release-3.0.2.md).
- **3.0.1**: introduces concurrent pre-download probing (reachability, TTFB, Range throughput) with weighted endpoint ranking and per-read stall timeouts replacing the 30s global cutoff across updates and plugins; simplifies liquid glass to 3 collapsible zones (`Surfaces & cards`, `Overlays & sheets`, `Controls & pills`), tunes `clear` to 0% + 8px micro-blur with high-contrast default typography; bundles all 3.0.0 upgrade & data migration hotfixes. [Full notes](docs/releases/release-3.0.1.md).
- **3.0.0**: complete rebranding & refactoring to **Atoll** (`Atoll.exe`, `com.fish.atoll`, `ATOLL_*`, `window.Atoll`, `.atoll-plugin`, `atoll.*` official plugin IDs, and `@fish-under-sea/atoll-plugin-*` npm packages), purging all legacy names; adds single-hop verified migration from 2.x FISH Dock to `%LOCALAPPDATA%\Atoll` and `%USERPROFILE%\.atoll` with SHA-256 verification and automatic silent cleanup. [Full notes](docs/releases/release-3.0.0.md).

See [release notes](docs/releases) or [GitHub Releases](https://github.com/Fish-under-sea/Atoll/releases) for earlier versions (2.4.2 and prior).

## Install

**3.0.6 provides the unified Setup installer.** Download from the [v3.0.6 release](https://github.com/Fish-under-sea/Atoll/releases/tag/v3.0.6) and verify it with `Atoll-Setup-3.0.6.exe.sha256` from that same release.

| Package | When to use it |
| --- | --- |
| `Atoll-Setup-3.0.6.exe` | First installation, repair, in-app update, and upgrading from 2.x; includes Node.js. **Requires the system Evergreen WebView2 Runtime.** If missing, Setup offers the official download page and exits without installing dependencies. |

Exit the previous version from the tray before upgrading. The installer bundles Node.js 24.14.0 and uses the system Evergreen WebView2 runtime. When upgrading from 2.x FISH Dock, user data directories are copied and verified file-by-file via SHA-256 before old directories are silently removed; any failure leaves legacy data untouched. The installer is currently unsigned.

## Data

The complete data root is resolved from `--data-root`, then `ATOLL_HOME`, then `.atoll` under the current user profile. The host uses `host`; official plugins use separate `.atoll-plugin-*` namespaces. Disabling or uninstalling a plugin preserves its data. Use **General → Atoll configuration and backups** for a whole-configuration archive; the default export folder is `host/exports`. Caches, temporary files, downloadable program packages and old backups are excluded. Exported ZIPs contain plaintext secrets.

## Development

The desktop host, SDK and installer belong in this repository. Plugin business code and distribution belong in [Atoll-Plugins](https://github.com/Fish-under-sea/Atoll-Plugins). All directories, ports, URLs, timeouts and intervals live in one entry point, `app/src-tauri/src/config.rs` (`ATOLL_*` overridable); `app/scripts/check-hardcoded.mjs` and `app/scripts/check-contrast.mjs` are part of the test run.

```powershell
cargo run --locked --no-default-features --manifest-path app/src-tauri/Cargo.toml
node --test --test-isolation=none 'sdk/node/*.test.mjs' 'app/test/*.test.js' 'app/test/*.test.mjs' 'app/scripts/*.test.mjs'
cargo test --locked --no-default-features --manifest-path app/src-tauri/Cargo.toml -- --test-threads=1
```

Plugin code, packaging, store catalog and plugin Hook docs all live in the [official plugin repository](https://github.com/Fish-under-sea/Atoll-Plugins). Start with the [developer guide](https://github.com/Fish-under-sea/Atoll-Plugins/blob/main/docs/developers/README.md); see the [native window Hook](https://github.com/Fish-under-sea/Atoll-Plugins/blob/main/docs/developers/native-window-hook.md), [liquid glass & theme Hook](https://github.com/Fish-under-sea/Atoll-Plugins/blob/main/docs/developers/liquid-glass-hooks.md), and the [complete protocol example](sdk/examples/window-file-drop/README.md) in this repo.

Build inputs are pinned in `app/scripts/runtime-sources.json`. Prepare a new resource directory with `prepare-installer.mjs`, then build with `build-installer.ps1` and NSIS.

## Contributors

**How to contribute**: file issues and pull requests for the desktop host, SDK and installer in this repository's [GitHub Issues](https://github.com/Fish-under-sea/Atoll/issues); changes to plugins, plugin packages and the store catalog go to [Atoll-Plugins](https://github.com/Fish-under-sea/Atoll-Plugins) — plugin work belongs in the plugin repository, not here.

**Contributors**: the desktop host is based on [Wakuwaku](https://github.com/zhoupengjie/Wakuwaku) by **Pengjie Zhou (zhoupengjie)**; plugins, plugin packages and the store catalog are maintained by the **contributors of [Atoll-Plugins](https://github.com/Fish-under-sea/Atoll-Plugins)**; Atoll is maintained by **Fish-under-sea**.

## Acknowledgements

Upstream copyright and the [MIT license](LICENSE) are retained (Wakuwaku, Copyright 2026 Pengjie Zhou); model capabilities are provided by the Magpie plugin. The Node.js license ships with the installed resources; WebView2 is provided by the system Evergreen runtime. Source and redistribution bounds of the original brand assets are in [asset credits](assets/readme/SOURCES.md): pet sprites and the application icon keep their own asset rights and are not relicensed by the open-source code. People and repository ownership are listed under Contributors above.

Maintenance: [documentation index](docs/README.md) · [repository tools](tools/README.md) · [Agent instructions](AGENTS.md).
