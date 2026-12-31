// 底部歌词条 · 解锁小按钮窗口
// 歌词条锁定（鼠标穿透）时，主入口在歌词条右上角显示这个小按钮，
// 点击即可解锁——不用再记快捷键。按钮本身不穿透，其余区域照常穿透。

const CHANNEL_NAME = "bottom-lyrics-bar";

export function activateWindow(ctx) {
  const channel = new BroadcastChannel(CHANNEL_NAME);
  const { defineComponent, h } = ctx.vue;

  const App = defineComponent({
    setup() {
      const unlock = async () => {
        // 双通道通知主入口解锁：共享 storage（可靠）+ BroadcastChannel（即时）
        try {
          await ctx.storage.set("lockState", { locked: false, nonce: Date.now() });
        } catch {
          /* ignore */
        }
        try {
          channel.postMessage({ type: "unlock-request" });
        } catch {
          /* ignore */
        }
      };
      return () =>
        h(
          "button",
          {
            class: "blb-unlock-handle",
            title: "点击解锁歌词条",
            "aria-label": "点击解锁歌词条",
            onClick: unlock,
          },
          [
            h(
              "svg",
              { viewBox: "0 0 24 24", width: 18, height: 18, fill: "currentColor", "aria-hidden": "true" },
              [
                h("path", {
                  d: "M12 2a5 5 0 0 0-5 5v3H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-1V7a5 5 0 0 0-5-5zm-3 8V7a3 3 0 1 1 6 0v3H9z",
                }),
              ],
            ),
          ],
        );
    },
  });

  const app = ctx.vue.createApp(App);
  app.mount(ctx.container);
  ctx.dispose(() => {
    app.unmount();
    channel.close();
  });
}
