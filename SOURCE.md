# Atoll 3.0.0 源码与发行范围

本仓库维护桌面宿主与独立插件平台，不使用子模块或本机目录链接：

- `app/`：桌面窗口、审批与邮件、插件管理、统一存储、GitHub 设备登录、全屏恢复、安装器和测试。
- `sdk/`：Node 后台协议和浏览器桥接 SDK（`window.Atoll`）。
- `licenses/`：上游项目许可证原文；版权归属不因品牌升级或移除冗余代码而改变。
- `UPSTREAM.json`：原始基础提交、选择性移植范围和许可证来源。

飞书、Clash、Magpie 等官方插件在 [Atoll-Plugins](https://github.com/Fish-under-sea/Atoll-Plugins) 独立维护；Atoll 的模型网关能力由 Magpie 插件提供。

不纳入 Git 的内容：真实账号与邮件、API Key、Cookies、身份 ZIP、日志、运行状态、开发依赖、工具链缓存、官方下载运行时和生成的安装器。安装器通过 GitHub Release 单独分发。必要的合成协议样本和原始许可证保留。

GitHub 登录使用公开 OAuth Client ID 和设备授权流程；宿主加密保存令牌，不向插件传递。公开 Client ID 属于应用标识，不是客户端密钥。自建应用可通过 `ATOLL_GITHUB_CLIENT_ID` 配置。模型渠道的授权配置在对应业务插件仓维护。

[构建方法](README.md#development) · [3.0.1 更新记录](docs/releases/release-3.0.1.md)。
