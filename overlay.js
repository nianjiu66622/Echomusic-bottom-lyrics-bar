// 底部歌词条 · 浮窗入口
// 读取 ctx.nowPlaying 快照，本地推算播放时间，逐字卡拉OK填色。
// 设置经 BroadcastChannel 与主入口同步（两边 DEFAULTS 需保持一致）。

const CHANNEL_NAME = "bottom-lyrics-bar";

const DEFAULTS = {
  enabled: true,
  fontSize: 26,
  fontFamily: "follow",
  playedColor: "#22d3ee",
  unplayedColor: "#e2e8f0",
  nextLineColor: "#94a3b8",
  bgOpacity: 55,
  barOpacity: 100,
  barWidth: 880,
  showNextLine: true,
  showCover: true,
  showTitle: true,
  controlsMode: "hover",
  karaoke: true,
  bold: true,
};

function normalizeSettings(raw) {
  return { ...DEFAULTS, ...(raw && typeof raw === "object" ? raw : {}) };
}

function estimatedMs(playback) {
  if (!playback) return 0;
  const base = Math.max(0, Number(playback.currentTime || 0) * 1000);
  if (!playback.isPlaying) return base;
  const updatedAt = Number(playback.updatedAt || Date.now());
  const rate = Math.max(0.1, Number(playback.playbackRate || 1));
  const elapsed = Math.max(0, Date.now() - updatedAt) * rate;
  const duration = Math.max(0, Number(playback.duration || 0) * 1000);
  return duration > 0 ? Math.min(base + elapsed, duration) : base + elapsed;
}

function lineStartMs(line) {
  const charStart = line?.characters?.[0]?.startTime;
  if (Number.isFinite(charStart)) return charStart;
  return Math.round((Number(line?.time) || 0) * 1000);
}

function lineEndMs(line, nextLine) {
  const chars = line?.characters;
  if (Array.isArray(chars) && chars.length) {
    const last = chars[chars.length - 1];
    if (Number.isFinite(last?.endTime)) return last.endTime;
  }
  if (nextLine) return lineStartMs(nextLine);
  return lineStartMs(line) + 4000;
}

// 当前行已唱比例 0-1：有逐字时间轴按字推进，否则按行时间线性推进。
function sungRatio(line, nextLine, seekMs) {
  const start = lineStartMs(line);
  const end = Math.max(start + 300, lineEndMs(line, nextLine));
  const chars = Array.isArray(line?.characters) ? line.characters : [];
  if (chars.length > 1) {
    let sung = 0;
    for (const ch of chars) {
      const cs = Number(ch?.startTime);
      const ce = Number(ch?.endTime);
      if (!Number.isFinite(cs)) continue;
      if (seekMs >= ce) sung += 1;
      else if (seekMs > cs && ce > cs) sung += (seekMs - cs) / (ce - cs);
    }
    return Math.min(1, Math.max(0, sung / chars.length));
  }
  return Math.min(1, Math.max(0, (seekMs - start) / (end - start)));
}

export function activateWindow(ctx) {
  const { h, createApp, ref, computed, onMounted, onBeforeUnmount } = ctx.vue;
  const channel = new BroadcastChannel(CHANNEL_NAME);

  const App = {
    setup() {
      const snapshot = ref(null);
      const settings = ref({ ...DEFAULTS });
      const locked = ref(false);
      const hovered = ref(false);
      const lineKey = ref(0);
      const barEl = ref(null);
      const lyricEl = ref(null);
      const progressEl = ref(null);

      let disposeSnapshot = null;
      let rafId = 0;
      let pollTimer = null;
      let lastSettingsJson = "";
      let lastIndex = -2;

      const playback = computed(() => snapshot.value?.playback || null);
      const lyric = computed(() => snapshot.value?.lyric || null);
      const lines = computed(() =>
        Array.isArray(lyric.value?.lines) ? lyric.value.lines : [],
      );
      const isPlaying = computed(() => Boolean(playback.value?.isPlaying));
      const title = computed(
        () => playback.value?.title || playback.value?.name || "EchoMusic",
      );
      const artist = computed(() => {
        const a = playback.value?.artist || playback.value?.artists || "";
        return Array.isArray(a) ? a.join(" / ") : String(a);
      });
      const coverUrl = computed(() => playback.value?.coverUrl || "");

      const currentIndex = () => {
        const ls = lines.value;
        if (!ls.length) return -1;
        const seekMs = estimatedMs(playback.value) + Number(lyric.value?.timeOffset || 0);
        let idx = -1;
        for (let i = 0; i < ls.length; i++) {
          if (lineStartMs(ls[i]) <= seekMs) idx = i;
          else break;
        }
        if (idx < 0 && Number.isFinite(lyric.value?.currentIndex)) {
          idx = lyric.value.currentIndex;
        }
        return idx;
      };

      const currentLine = computed(() => {
        const idx = currentIndex();
        return idx >= 0 ? lines.value[idx] : null;
      });
      const nextLine = computed(() => {
        const idx = currentIndex();
        return idx >= 0 && idx + 1 < lines.value.length ? lines.value[idx + 1] : null;
      });
      const secondary = computed(() => {
        const line = currentLine.value;
        if (!line) return "";
        const translated = String(line.translated || "").trim();
        const romanized = String(line.romanized || line.romanization || "").trim();
        if (lyric.value?.wantTranslation && lyric.value?.hasTranslation && translated) {
          return translated;
        }
        if (lyric.value?.wantRomanization && lyric.value?.hasRomanization && romanized) {
          return romanized;
        }
        return "";
      });

      // 逐帧：卡拉OK填色 + 歌曲进度发丝线 + 换行检测（直接改 DOM，不走虚拟 DOM）
      const tick = () => {
        rafId = requestAnimationFrame(tick);
        const idx = currentIndex();
        if (idx !== lastIndex) {
          lastIndex = idx;
          lineKey.value += 1;
        }
        const seekMs = estimatedMs(playback.value) + Number(lyric.value?.timeOffset || 0);
        if (lyricEl.value) {
          const line = currentLine.value;
          const ratio =
            settings.value.karaoke && line
              ? sungRatio(line, nextLine.value, seekMs)
              : 1;
          lyricEl.value.style.setProperty("--fill", (ratio * 100).toFixed(2) + "%");
        }
        if (progressEl.value) {
          const duration = Number(playback.value?.duration || 0) * 1000;
          const ratio = duration > 0 ? Math.min(1, estimatedMs(playback.value) / duration) : 0;
          progressEl.value.style.transform = "scaleX(" + ratio.toFixed(4) + ")";
        }
      };

      const placeAtBottom = async () => {
        try {
          const bounds = await ctx.window.getBounds();
          const width = bounds?.width || settings.value.barWidth;
          const height = bounds?.height || 104;
          const availW = window.screen?.availWidth || width;
          const availH = window.screen?.availHeight || height;
          await ctx.window.move({
            x: Math.max(0, Math.round((availW - width) / 2)),
            y: Math.max(0, availH - height - 28),
            width,
            height,
          });
        } catch {
          /* 宿主不支持时保持默认位置 */
        }
      };

      const applySettings = (raw) => {
        settings.value = normalizeSettings(raw);
      };

      channel.onmessage = async (event) => {
        const msg = event?.data;
        if (!msg) return;
        if (msg.type === "settings") applySettings(msg.settings);
        else if (msg.type === "unlock") {
          locked.value = false;
          try {
            await ctx.window.setIgnoreMouseEvents(false);
          } catch {
            /* ignore */
          }
        } else if (msg.type === "reset-position") {
          await placeAtBottom();
        }
      };

      onMounted(async () => {
        try {
          applySettings(await ctx.storage.get("settings"));
        } catch {
          /* 用默认设置 */
        }
        try {
          snapshot.value = await ctx.nowPlaying.getSnapshot();
        } catch {
          /* 等订阅推送 */
        }
        disposeSnapshot = ctx.nowPlaying.onSnapshot((next) => {
          snapshot.value = next;
        });
        channel.postMessage({ type: "ready" });

        // 首次显示贴到底部居中，之后尊重用户拖动的位置
        try {
          const placed = await ctx.storage.get("placedAtBottom");
          if (!placed) {
            await placeAtBottom();
            await ctx.storage.set("placedAtBottom", true);
          }
        } catch {
          /* ignore */
        }

        if (barEl.value && ctx.window.drag?.bind) {
          ctx.dispose(ctx.window.drag.bind(barEl.value));
        }
        rafId = requestAnimationFrame(tick);

        // 跨窗口同步兜底：BroadcastChannel 在独立浮窗间可能不通，
        // 改用共享 storage 轮询锁定状态与设置（500ms）。
        pollTimer = setInterval(async () => {
          try {
            const ls = await ctx.storage.get("lockState");
            if (ls && ls.locked === false && locked.value) {
              locked.value = false;
              hovered.value = true; // 解锁后立即浮现控制按钮
              try {
                await ctx.window.setIgnoreMouseEvents(false);
              } catch {
                /* ignore */
              }
            }
          } catch {
            /* ignore */
          }
          try {
            const raw = await ctx.storage.get("settings");
            const json = JSON.stringify(raw || null);
            if (raw && json !== lastSettingsJson) {
              lastSettingsJson = json;
              applySettings(raw);
            }
          } catch {
            /* ignore */
          }
        }, 500);
      });

      onBeforeUnmount(() => {
        cancelAnimationFrame(rafId);
        disposeSnapshot?.();
        if (pollTimer) clearInterval(pollTimer);
      });

      const command = (cmd) => {
        try {
          ctx.nowPlaying.command(cmd);
        } catch {
          /* ignore */
        }
      };
      const toggleLock = async () => {
        locked.value = true;
        hovered.value = false;
        try {
          await ctx.window.setIgnoreMouseEvents(true);
        } catch {
          /* ignore */
        }
        // 通知主入口在歌词条右上角显示解锁小按钮（点击即可解锁）。
        // BroadcastChannel + 共享 storage 双通道，任一通即可。
        let bounds = null;
        try {
          bounds = await ctx.window.getBounds();
        } catch {
          /* ignore */
        }
        try {
          await ctx.storage.set("lockState", {
            locked: true,
            nonce: Date.now(),
            bounds,
          });
        } catch {
          /* ignore */
        }
        try {
          channel.postMessage({ type: "lock-request", bounds });
        } catch {
          /* 主入口未就绪时仍可用 Ctrl+Alt+U 解锁 */
        }
      };

      const iconBtn = (label, path, onClick, extraClass = "") =>
        h(
          "button",
          {
            class: "blb-btn " + extraClass,
            title: label,
            "aria-label": label,
            onClick: (e) => {
              e.stopPropagation();
              onClick();
            },
            onPointerdown: (e) => e.stopPropagation(),
          },
          [
            h(
              "svg",
              { viewBox: "0 0 24 24", width: 18, height: 18, fill: "currentColor" },
              [h("path", { d: path })],
            ),
          ],
        );

      const PATHS = {
        prev: "M6 5h2v14H6zM20 5v14L9.5 12z",
        next: "M16 5h2v14h-2zM4 5v14l10.5-7z",
        play: "M8 5v14l11-7z",
        pause: "M6 5h4v14H6zM14 5h4v14h-4z",
        lock: "M12 2a5 5 0 0 0-5 5v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-1V7a5 5 0 0 0-5-5zm-3 8V7a3 3 0 1 1 6 0v3H9z",
        close:
          "M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z",
      };

      return () => {
        const s = settings.value;
        const line = currentLine.value;
        const mainText = line?.text?.trim() || (playback.value ? title.value : "EchoMusic");
        const subText = secondary.value ||
          (s.showNextLine ? nextLine.value?.text?.trim() || "" : "");
        const showControls =
          !locked.value &&
          (s.controlsMode === "always" || (s.controlsMode === "hover" && hovered.value));

        const fontFamily =
          s.fontFamily && s.fontFamily !== "follow" && ctx.fonts?.buildFamily
            ? ctx.fonts.buildFamily(s.fontFamily)
            : undefined;

        return h(
          "div",
          {
            class: "blb-root",
            onMouseenter: () => (hovered.value = true),
            onMouseleave: () => (hovered.value = false),
          },
          [
            h(
              "div",
              {
                ref: barEl,
                class: ["blb-bar", locked.value ? "is-locked" : ""],
                style: {
                  "--blb-bg-opacity": String(s.bgOpacity / 100),
                  opacity: String(s.barOpacity / 100),
                  fontFamily,
                },
              },
              [
                // 封面
                s.showCover
                  ? h("div", { class: ["blb-cover", isPlaying.value ? "is-spinning" : ""] }, [
                      coverUrl.value
                        ? h("img", { src: coverUrl.value, alt: "", draggable: false })
                        : h("div", { class: "blb-cover-fallback" }, "♪"),
                    ])
                  : null,

                // 歌名/歌手
                s.showTitle
                  ? h("div", { class: "blb-meta" }, [
                      h("div", { class: "blb-title", title: title.value }, title.value),
                      h("div", { class: "blb-artist", title: artist.value }, artist.value || "—"),
                    ])
                  : null,

                // 歌词
                h("div", { class: "blb-lyrics" }, [
                  h(
                    "div",
                    {
                      key: lineKey.value,
                      ref: lyricEl,
                      class: "blb-line",
                      style: {
                        fontSize: s.fontSize + "px",
                        fontWeight: s.bold ? 700 : 400,
                        "--blb-played": s.playedColor,
                        "--blb-unplayed": s.unplayedColor,
                      },
                      title: mainText,
                    },
                    mainText,
                  ),
                  subText
                    ? h(
                        "div",
                        {
                          key: "sub-" + lineKey.value,
                          class: "blb-next",
                          style: {
                            fontSize: Math.max(12, Math.round(s.fontSize * 0.55)) + "px",
                            color: s.nextLineColor,
                          },
                          title: subText,
                        },
                        subText,
                      )
                    : null,
                ]),

                // 控制按钮
                s.controlsMode !== "hidden"
                  ? h(
                      "div",
                      { class: ["blb-controls", showControls ? "is-visible" : ""] },
                      [
                        iconBtn("上一首", PATHS.prev, () => command("previousTrack")),
                        iconBtn(
                          isPlaying.value ? "暂停" : "播放",
                          isPlaying.value ? PATHS.pause : PATHS.play,
                          () => command("togglePlayback"),
                          "blb-btn-main",
                        ),
                        iconBtn("下一首", PATHS.next, () => command("nextTrack")),
                        iconBtn("锁定（鼠标穿透，点右上角小锁或 Ctrl+Alt+U 解锁）", PATHS.lock, toggleLock),
                        iconBtn("隐藏歌词条（Ctrl+Alt+B 呼出）", PATHS.close, () =>
                          ctx.window.hide(),
                        ),
                      ],
                    )
                  : null,

                // 歌曲进度发丝线
                h("div", { class: "blb-progress" }, [
                  h("div", {
                    ref: progressEl,
                    class: "blb-progress-fill",
                    style: { background: s.playedColor },
                  }),
                ]),
              ],
            ),
          ],
        );
      };
    },
  };

  const app = createApp(App);
  app.mount(ctx.container);
  ctx.dispose(() => {
    try {
      channel.close();
    } catch {
      /* ignore */
    }
    app.unmount();
  });
}
