// 底部歌词条 · 主入口
// 负责：显示/隐藏浮窗、设置面板、全局快捷键、把设置广播给浮窗。
// 浮窗在独立渲染进程（overlay.js），两边各有一份 DEFAULTS，改时同步。

const CHANNEL_NAME = "bottom-lyrics-bar";
const WINDOW_ID = "bar";
const HANDLE_ID = "unlock-handle";

const DEFAULTS = {
  enabled: true,
  fontSize: 26, // px 18-44
  fontFamily: "follow",
  playedColor: "#22d3ee",
  unplayedColor: "#e2e8f0",
  nextLineColor: "#94a3b8",
  bgOpacity: 55, // 0-100 玻璃背景不透明度
  barOpacity: 100, // 30-100 整体不透明度
  barWidth: 880, // 560-1600
  showNextLine: true,
  showCover: true,
  showTitle: true,
  controlsMode: "hover", // hover | always | hidden
  karaoke: true,
  bold: true,
};

const COLOR_PRESETS = [
  { label: "青蓝", played: "#22d3ee", unplayed: "#e2e8f0" },
  { label: "霓虹粉", played: "#f472b6", unplayed: "#fce7f3" },
  { label: "暖橙", played: "#fb923c", unplayed: "#ffedd5" },
  { label: "薄荷绿", played: "#34d399", unplayed: "#d1fae5" },
  { label: "香芋紫", played: "#a78bfa", unplayed: "#ede9fe" },
  { label: "经典白", played: "#ffffff", unplayed: "#cbd5e1" },
  { label: "柠檬黄", played: "#facc15", unplayed: "#fef9c3" },
];

function normalizeSettings(raw) {
  const s = { ...DEFAULTS, ...(raw && typeof raw === "object" ? raw : {}) };
  s.enabled = s.enabled !== false;
  s.fontSize = Math.min(44, Math.max(18, Number(s.fontSize) || DEFAULTS.fontSize));
  s.bgOpacity = Math.min(100, Math.max(0, Number(s.bgOpacity ?? DEFAULTS.bgOpacity)));
  s.barOpacity = Math.min(100, Math.max(30, Number(s.barOpacity ?? DEFAULTS.barOpacity)));
  s.barWidth = Math.min(1600, Math.max(560, Number(s.barWidth) || DEFAULTS.barWidth));
  if (!["hover", "always", "hidden"].includes(s.controlsMode)) s.controlsMode = "hover";
  return s;
}

export async function activate(ctx) {
  const channel = new BroadcastChannel(CHANNEL_NAME);
  let settings = normalizeSettings(await ctx.storage.get("settings").catch(() => null));
  let visible = false;
  let locked = false;

  const broadcast = (msg) => {
    try {
      channel.postMessage(msg);
    } catch {
      /* 浮窗未打开时忽略 */
    }
  };

  const showBar = async () => {
    await ctx.windows.show(WINDOW_ID, { width: settings.barWidth, alwaysOnTop: true });
    visible = true;
    broadcast({ type: "settings", settings });
  };
  const hideBar = async () => {
    if (locked) await unlockBar();
    await ctx.windows.hide(WINDOW_ID);
    visible = false;
  };
  // 锁定：歌词条鼠标穿透，同时在右上角显示一个可点击的解锁小按钮
  const lockBar = async (boundsHint) => {
    locked = true;
    try {
      await ctx.windows.setIgnoreMouseEvents(WINDOW_ID, true);
    } catch {
      /* ignore */
    }
    // 在歌词条右上角显示解锁小按钮；show 与 move 分开容错，
    // 定位失败时按钮至少会出现在默认位置，不会完全消失。
    let b = boundsHint;
    if (!b || !Number.isFinite(b.x)) {
      try {
        b = await ctx.windows.getBounds(WINDOW_ID);
      } catch {
        b = null;
      }
    }
    try {
      await ctx.windows.show(HANDLE_ID, { width: 40, height: 40, alwaysOnTop: true });
    } catch {
      /* ignore */
    }
    if (b && Number.isFinite(b.x) && Number.isFinite(b.width)) {
      try {
        await ctx.windows.move(HANDLE_ID, {
          x: Math.round(b.x + b.width - 52),
          y: Math.round(b.y - 14),
          width: 40,
          height: 40,
        });
      } catch {
        /* ignore */
      }
    }
  };
  const unlockBar = async () => {
    locked = false;
    try {
      await ctx.storage.set("lockState", { locked: false, nonce: Date.now() });
    } catch {
      /* ignore */
    }
    try {
      await ctx.windows.setIgnoreMouseEvents(WINDOW_ID, false);
    } catch {
      /* ignore */
    }
    try {
      await ctx.windows.hide(HANDLE_ID);
    } catch {
      /* ignore */
    }
    broadcast({ type: "unlock" });
  };
  const applyEnabled = async () => {
    if (settings.enabled) await showBar();
    else await hideBar();
  };

  // 浮窗发来的消息（锁定状态等）
  channel.onmessage = (event) => {
    const msg = event?.data;
    if (!msg) return;
    if (msg.type === "ready") broadcast({ type: "settings", settings });
    else if (msg.type === "lock-request") lockBar(msg.bounds);
    else if (msg.type === "unlock-request") unlockBar();
  };

  await applyEnabled();

  // 跨窗口同步兜底：轮询共享 storage 的锁定状态。
  // 歌词条锁定/解锁按钮点击都会写 lockState，BroadcastChannel 不通时靠它。
  // 启动时清掉上次会话可能残留的锁定状态，避免一打开就被锁
  try {
    await ctx.storage.set("lockState", { locked: false, nonce: Date.now() });
  } catch {
    /* ignore */
  }
  let lastLockNonce = 0;
  const lockPoll = setInterval(async () => {
    try {
      const ls = await ctx.storage.get("lockState");
      if (!ls || ls.nonce === lastLockNonce) return;
      lastLockNonce = ls.nonce;
      if (ls.locked && !locked) await lockBar(ls.bounds);
      else if (!ls.locked && locked) await unlockBar();
    } catch {
      /* ignore */
    }
  }, 400);
  ctx.dispose(() => clearInterval(lockPoll));

  // 全局快捷键：显示/隐藏、解锁鼠标穿透
  if (ctx.shortcuts?.registerGlobal) {
    try {
      await ctx.shortcuts.registerGlobal("CmdOrCtrl+Alt+B", async () => {
        if (visible) await hideBar();
        else await showBar();
      });
    } catch {
      ctx.toast?.warning?.("底部歌词条：Ctrl+Alt+B 已被占用，显示/隐藏快捷键未生效");
    }
    try {
      await ctx.shortcuts.registerGlobal("CmdOrCtrl+Alt+U", unlockBar);
    } catch {
      /* 与其它插件冲突时静默，设置面板里也能解锁 */
    }
  }

  // ---------- 设置面板 ----------
  const { defineAsyncComponent, defineComponent, h, reactive, ref } = ctx.vue;
  const Button = defineAsyncComponent(ctx.ui.components.Button);
  const Select = defineAsyncComponent(ctx.ui.components.Select);
  const Slider = defineAsyncComponent(ctx.ui.components.Slider);
  const Switch = defineAsyncComponent(ctx.ui.components.Switch);

  const SettingsPanel = defineComponent({
    setup() {
      const draft = reactive({ ...settings });
      const fontOptions = ref([{ label: "跟随全局", value: "follow" }]);
      ctx.fonts
        ?.getOptions({ includeFollow: true })
        .then((options) => {
          if (Array.isArray(options) && options.length) fontOptions.value = options;
        })
        .catch(() => {});

      let saveTimer = null;
      const save = (immediate = false) => {
        const run = async () => {
          settings = normalizeSettings({ ...draft });
          Object.assign(draft, settings);
          await ctx.storage.set("settings", settings);
          broadcast({ type: "settings", settings });
          await applyEnabled();
        };
        if (immediate) return run();
        clearTimeout(saveTimer);
        saveTimer = setTimeout(run, 260);
      };
      const set = (key, value) => {
        draft[key] = value;
        save();
      };

      const row = (label, control, hint) =>
        h("div", { style: "display:grid;gap:6px;" }, [
          h(
            "div",
            { style: "display:flex;justify-content:space-between;align-items:center;gap:12px;" },
            [h("span", { style: "font-size:14px;" }, label), control],
          ),
          hint
            ? h("div", { style: "font-size:12px;opacity:.6;line-height:1.5;" }, hint)
            : null,
        ]);

      const switchOf = (key) =>
        h(Switch, {
          modelValue: draft[key],
          "onUpdate:modelValue": (v) => set(key, Boolean(v)),
        });
      const sliderOf = (key, min, max, suffix) =>
        h(Slider, {
          modelValue: draft[key],
          min,
          max,
          step: 1,
          showValue: true,
          valueSuffix: suffix,
          style: "flex:1;max-width:320px;",
          "onUpdate:modelValue": (v) => set(key, Number(v)),
        });
      const colorOf = (key) =>
        h("input", {
          type: "color",
          value: draft[key],
          style:
            "width:52px;height:30px;border:none;background:none;cursor:pointer;padding:0;",
          onInput: (e) => set(key, e.target.value),
        });

      return () =>
        h("div", { style: "display:grid;gap:16px;padding:4px 2px;" }, [
          // 实时预览
          h(
            "div",
            {
              style:
                "border-radius:999px;padding:16px 26px;text-align:center;" +
                "background:rgba(10,14,28," +
                draft.bgOpacity / 100 +
                ");backdrop-filter:blur(14px);" +
                "border:1px solid rgba(148,163,184,.35);" +
                "box-shadow:0 12px 32px rgba(0,0,0,.35);opacity:" +
                draft.barOpacity / 100 +
                ";",
            },
            [
              h(
                "div",
                {
                  style:
                    "font-size:" +
                    draft.fontSize +
                    "px;font-weight:" +
                    (draft.bold ? 700 : 400) +
                    ";line-height:1.35;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" +
                    "background:linear-gradient(90deg," +
                    draft.playedColor +
                    " 55%," +
                    draft.unplayedColor +
                    " 55%);-webkit-background-clip:text;background-clip:text;color:transparent;",
                },
                "这一句正在唱，下一句在等你",
              ),
              draft.showNextLine
                ? h(
                    "div",
                    {
                      style:
                        "font-size:" +
                        Math.max(12, Math.round(draft.fontSize * 0.55)) +
                        "px;color:" +
                        draft.nextLineColor +
                        ";margin-top:2px;",
                    },
                    "下一句歌词预览",
                  )
                : null,
            ],
          ),

          row("启用底部歌词条", switchOf("enabled"), "快捷键 Ctrl+Alt+B 显示/隐藏；锁定穿透后 Ctrl+Alt+U 解锁"),
          row("字号", sliderOf("fontSize", 18, 44, "px")),
          row(
            "字体",
            h(Select, {
              filterable: true,
              modelValue: draft.fontFamily,
              options: fontOptions.value,
              style: "min-width:220px;",
              "onUpdate:modelValue": (v) => set("fontFamily", String(v || "follow")),
            }),
          ),
          row("已唱颜色", colorOf("playedColor")),
          row("未唱颜色", colorOf("unplayedColor")),
          row("下一句颜色", colorOf("nextLineColor")),
          h("div", { style: "display:flex;gap:8px;flex-wrap:wrap;align-items:center;" }, [
            h("span", { style: "font-size:13px;opacity:.75;" }, "配色预设"),
            ...COLOR_PRESETS.map((p) =>
              h(
                "button",
                {
                  title: p.label,
                  style:
                    "width:30px;height:30px;border-radius:50%;cursor:pointer;" +
                    "border:2px solid rgba(148,163,184,.5);" +
                    "background:linear-gradient(135deg," +
                    p.played +
                    " 50%," +
                    p.unplayed +
                    " 50%);",
                  onClick: () => {
                    draft.playedColor = p.played;
                    draft.unplayedColor = p.unplayed;
                    save(true);
                  },
                },
                "",
              ),
            ),
          ]),
          row("逐字卡拉OK填色", switchOf("karaoke")),
          row("歌词加粗", switchOf("bold")),
          row("显示下一句", switchOf("showNextLine")),
          row("显示封面", switchOf("showCover")),
          row("显示歌名/歌手", switchOf("showTitle")),
          row(
            "控制按钮",
            h(Select, {
              modelValue: draft.controlsMode,
              options: [
                { label: "悬停显示", value: "hover" },
                { label: "常驻显示", value: "always" },
                { label: "隐藏", value: "hidden" },
              ],
              style: "min-width:180px;",
              "onUpdate:modelValue": (v) => set("controlsMode", String(v)),
            }),
            "上一首 / 播放暂停 / 下一首 / 锁定穿透 / 关闭",
          ),
          row("背景不透明度", sliderOf("bgOpacity", 0, 100, "%")),
          row("整体不透明度", sliderOf("barOpacity", 30, 100, "%")),
          row("歌词条宽度", sliderOf("barWidth", 560, 1600, "px"), "改完重新显示浮窗生效"),
          h("div", { style: "display:flex;gap:8px;flex-wrap:wrap;" }, [
            h(
              Button,
              {
                size: "xs",
                onClick: async () => {
                  await showBar();
                  broadcast({ type: "reset-position" });
                },
              },
              { default: () => "重置到底部居中" },
            ),
            h(
              Button,
              {
                size: "xs",
                variant: "outline",
                onClick: async () => {
                  await unlockBar();
                },
              },
              { default: () => "解锁鼠标穿透" },
            ),
          ]),
        ]);
    },
  });

  ctx.ui.settings.define({ title: "底部歌词条设置", component: SettingsPanel });

  ctx.dispose(() => {
    try {
      channel.close();
    } catch {
      /* ignore */
    }
  });
}

export async function deactivate(ctx) {
  try {
    await ctx.windows.close(WINDOW_ID);
  } catch {
    /* ignore */
  }
}
