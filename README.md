# Suno Singer for SillyTavern

让酒馆里的角色卡真正"唱出来"：模型自己写词定曲风，插件调用 Suno 生成音频并在界面播放。

- 版本：2.4.0
- 适配：SillyTavern 1.19.x（release 分支）
- 后端：任意兼容 [gcui-art/suno-api](https://github.com/gcui-art/suno-api) 接口的服务（默认 `http://127.0.0.1:3000`）

## 功能

- 右侧抽屉 GUI：创作 / 曲库 / 设置三页
- 三个入口：可拖动悬浮球、输入框左侧 🎵、魔法棒菜单「写歌」
- 曲风胶囊、随机歌名、歌词框、纯音乐、排除风格（`negative_tags`）
- 「按剧情写」：读取最近 N 楼剧情，用主模型或独立 OpenAI 兼容 API 写词
- 「先压缩剧情再写」：长聊天省 token
- 函数工具 `compose_song`：支持 tool calling 的模型可自己决定写歌
- `song###...###` 歌块 / `<song>` 标签：不支持工具的模型也能触发，插件会自动从消息里移除
- 曲库：搜索、播放、下载、复制链接、删除、导出/导入 JSON
- 写歌提示词可编辑；旧版模板自动迁移

## 安装

方式一（推荐）：酒馆 → 扩展 → Install extension → 填仓库地址

```
https://github.com/Shikoa/sillytavern-suno-singer
```

方式二：手动复制整个文件夹到

```
SillyTavern/public/scripts/extensions/third-party/suno-singer/
```

刷新酒馆页面。

## 配置

1. 起 Suno 后端（示例）：

```bash
git clone https://github.com/gcui-art/suno-api
cd suno-api
npm install
# .env:
# SUNO_COOKIE=...
# TWOCAPTCHA_KEY=...
# BROWSER=chromium
# BROWSER_HEADLESS=true
npm run dev
```

2. 插件设置 → API 地址填 `http://127.0.0.1:3000`，API Key 可留空（只有你在反代上加了鉴权才需要填）。
3. 点「测试 Suno」，看到 `credits_left` 即成功。
4. 模型侧开启 function calling；角色卡/世界书里提示「需要唱歌时调用 compose_song」。

## 世界书（不在本仓库内）

仓库只包含插件本体。世界书由插件生成，避免导入扩展时一起被 clone：

- 设置 → 「导出主世界书」：主协议、写歌手册、专业词汇表、歌词手册
- 设置 → 「导出 10 本曲风书」：流行 City Pop、古风国风、民谣、摇滚、电子、说唱、爵士 R&B、悲伤钢琴、管弦史诗、童谣

导出后在酒馆「世界书 → 导入」分别导入，再绑定到角色或设为全局。

## 使用

- GUI：点悬浮球 → 填曲风/歌词 → 生成
- 按剧情：创作页「按剧情写」/「按剧情直接生成」
- 命令：`/sing style="city pop" lyrics="..."`、`/sing scene=true`、`/sing-panel`
- 模型自动：`compose_song` 工具，或消息里输出 `song###` 块

## 免责声明

本项目是第三方非官方工具，Suno 官方未提供公开 API。使用 cookie 逆向方案可能违反 Suno 服务条款并导致封号，请使用小号并自行承担风险。请勿将 Cookie、API Key 提交到本仓库或公开分享。

## License

MIT
