# 底部歌词条 · EchoMusic 插件

底部横条桌面歌词：玻璃拟态胶囊条贴在屏幕底部，当前句逐字卡拉 OK
填色、下一句（或翻译/音译）副行、换行动画，条上可直接切歌/暂停。

![效果图](preview.jpg)

## 功能

- **形态**：底部居中横条，毛玻璃 + 流光边框 + 顶部高光，
  首次显示自动贴到底部，可拖动并记住位置
- **歌词**：当前句大字居中，逐字时间轴卡拉 OK 填色（无逐字数据时
  整行推进），换行弹簧滑入 + 模糊消散动画；副行显示下一句，
  开翻译/音译时显示译文
- **控制**：悬停浮现上一首 / 播放暂停 / 下一首 / 锁定穿透 / 隐藏，
  也可设置常驻或隐藏；底部发丝线显示歌曲进度
- **封面与信息**：圆形封面播放时缓转，歌名/歌手在左侧
- **自定义**（插件设置面板，实时预览、改动即时生效）：
  字号 18–44px、字体（跟随全局或系统字体）、已唱/未唱/下一句颜色
  （取色器 + 7 套配色预设）、背景/整体不透明度、歌词条宽度、
  卡拉 OK 开关、加粗、封面/歌名/下一句显隐、控制按钮模式
- **锁定穿透**：点锁定按钮后歌词条鼠标穿透（不挡桌面操作），
  右上角会留一个半透明小锁按钮，**点它即可解锁**；也可以用
  `Ctrl+Alt+U` 或设置面板里的解锁按钮
- **快捷键**：`Ctrl+Alt+B` 显示/隐藏，`Ctrl+Alt+U` 解锁穿透

## 安装

要求 EchoMusic ≥ 2.3.0。

**方式一：插件源（推荐）**
在 EchoMusic「设置 → 插件」中添加插件源：
`https://github.com/nianjiu66622/Echomusic-bottom-lyrics-bar`
刷新后安装「底部歌词条」并启用。

**方式二：手动**
把整个 `bottom-lyrics-bar` 目录放到插件目录：

- Windows：`%APPDATA%\echo-music\plugins\bottom-lyrics-bar\`
- macOS：`~/Library/Application Support/echo-music/plugins/bottom-lyrics-bar/`
- Linux：`~/.config/echo-music/plugins/bottom-lyrics-bar/`

重启 EchoMusic（或打开一次设置 → 插件触发扫描），在插件列表启用
「底部歌词条」。设置在插件卡片的设置入口里。

> 提示：和 App 自带桌面歌词、其它歌词浮窗插件同时开会叠在一起，
> 用这个时建议关掉自带桌面歌词。

## 实现要点

- 主入口 `index.js`：设置面板（宿主 `ctx.ui.components`）、浮窗
  显示/隐藏、全局快捷键，设置经 `BroadcastChannel` 推给浮窗。
- 浮窗 `overlay.js`：`ctx.nowPlaying` 快照 + 本地时间推算
  （`currentTime + 经过时间 × 倍速 + 歌词偏移`），`requestAnimationFrame`
  直接改 DOM CSS 变量做逐字填色和进度线，不走虚拟 DOM。
- 插件不联网、不声明额外 capability。
