# AstrBot 和 OpenClaw 接入 VA

[VA 使用手册](../docs/sessions.zh-CN.md#openclaw-和-astrbot)汇总了频道、自拍、动作和语音的用法。

在 VA 打开「设置 → 智能体接入」，选择 **AstrBot** 或 **OpenClaw**。机器人按正常流程调用自己配置的模型并发送频道回复。VA 插件监听已发送的文字，只把选定频道的回复显示在桌面角色旁。是否朗读可在 VA 的频道设置里选择。机器人模型密钥在各自的配置里管理。选用机器人接入时，屏幕观察暂停。macOS 上可在「屏幕与音乐」开启本机音乐检测。

## 安装与配对

仓库包含两个插件的源码，安装包由本机生成。在仓库根目录运行 `bash scripts/package.sh integrations`，需要 Node.js、npm、Make 和 `zip`。输出在 `dist/integrations/`。

- **AstrBot** 在管理面板的「插件 → 安装插件 → 从文件安装」上传 `dist/integrations/astrbot_plugin_va.zip`。设置 `command` 为 Bot 运行环境可执行的 VA 命令，例如 `va`，远端可设置 `ssh_host`。在目标频道用授权账号运行 `/va route`，把返回的 UMO 填入 VA 的「目标频道」。插件监听 AstrBot 的 `after_message_sent`。部分 AstrBot 版本对流式发送不触发该钩子，这类频道需要更新 AstrBot 或关闭流式发送。[AstrBot 插件安装](https://docs.astrbot.app/use/plugin.html)
- **OpenClaw** 在 Gateway 所在环境进入 VA 仓库，运行 `openclaw plugins install --link "$PWD/integrations/openclaw"`。也可以用 `openclaw plugins install` 安装生成的 `dist/integrations/openclaw-va-desktop-<版本>.tgz`。把插件的 `command` 配置成命令数组，可按部署选择 `sshHost`。在目标频道运行 `/va route`，将返回的 `channel`、`target`、`accountId` 和 `sessionKey` 填入 VA。插件监听 Gateway 的 `message_sent`，成功送出的消息才镜像。[OpenClaw 插件安装](https://docs.openclaw.ai/cli/plugins/install)

同一台 Mac 上，Bot 和 VA 需以同一登录用户运行。远端机器可通过已验证主机密钥的 SSH 主机别名运行同一个 VA 命令。例如插件命令可以指定 `/opt/homebrew/bin/node /Users/你的用户名/VA/bin/va.js`。连接测试可在 Bot 的运行环境执行：

```sh
printf '%s\n' '{"op":"status"}' | va bridge
printf '%s\n' '{"op":"route","platform":"astrbot"}' | va bridge
```

## Docker

VA Desktop 和两个插件都要更新。插件 0.3.0 起支持共享目录。普通 IM 对话仍由机器人处理，桌面动作、自拍和回复展示需要 VA 运行。未创建目录时 VA 不启动监听。

1. 在运行 VA 的用户下创建需要的平台目录。默认角色在 macOS 上可以这样准备 OpenClaw 的目录。使用 AstrBot 时把 `openclaw` 换成 `astrbot`。

   ```sh
   root="$HOME/Library/Application Support/VA Desktop/docker-bridge"
   (umask 077 && mkdir -p "$root/openclaw")
   ```

   macOS 上根目录和平台目录都需要当前用户所有、权限为 0700。Windows 的默认目录是 `%APPDATA%\VA Desktop\docker-bridge\openclaw`，仅授权当前用户和受信任的容器访问。其他角色使用对应的 `profiles/role-<编号>/docker-bridge`。
2. 重启 VA，选择相应接入并绑定频道。平台目录出现 `.va-session` 表示 VA 已就绪。VA 退出时停止监听，重启会拒绝上一次运行留下的请求。
3. 在容器中仅挂载对应平台的子目录，可读写。例如在创建容器时加入 `--mount "type=bind,src=$root/openclaw,dst=/va-bridge"`。能写入此目录的程序可以向 VA 发命令，请勿共享给其他容器。
4. OpenClaw 的插件配置填 `{"bridgeDirectory":"/va-bridge"}`，AstrBot 的「Docker 共享目录」填 `/va-bridge`（`bridge_directory`）。目录配置优先于命令和 SSH。留空则使用原有命令或 SSH。
5. 从旧版本迁移时，停止原宿主机脚本，移除脚本挂载和原客户端命令，保留机器人配置、工作区和凭据。按新挂载重建容器，安装新版插件。在授权频道执行 `/va act wave` 验证。两个 Bot 共用一个 Telegram token 时只开启一个 Telegram 适配器。

## 频道操作

更新插件后重启对应的机器人。授权用户在 VA 配置的频道发「跳个舞吧」时，插件把请求交给 VA 本机处理，普通对话仍由机器人回复。OpenClaw 使用 `before_dispatch`，AstrBot 使用入站消息监听。

配对后就在 Bot 频道照常对话。授权账号可用 `/va selfie` 将角色 PNG 发回频道，也可用 `/va act dance` 让桌面角色跳舞。OpenClaw 工具策略可允许 `va_desktop_say`、`va_desktop_act`、`va_desktop_selfie` 和 `va_desktop_status`，AstrBot 也注册了 `va_desktop_selfie`。VA 关闭时跳过镜像，已错过的回复不补发。

参考 [AstrBot 发送后事件](https://docs.astrbot.app/dev/star/guides/listen-message-event.html) 和 [OpenClaw 消息与送达事件](https://docs.openclaw.ai/plugins/hooks/messages)。
