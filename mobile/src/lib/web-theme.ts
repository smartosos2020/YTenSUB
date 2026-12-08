/**
 * 观看页 WebView 跟随应用"外观"模式（夜间 / 白天）。
 *
 * Android 13+ 上 WebView 的 prefers-color-scheme 取自宿主 Context 的主题，应用内手动切换改不动它，
 * 所以分两步（与桌面端 useGuestTheme 同一思路）：
 * - 开机注入 colorSchemeSpoofScript：让页面的 matchMedia('(prefers-color-scheme: …)') 报告应用当前模式，
 *   YouTube 整页加载时据此选对原生主题；
 * - 运行中切换模式不刷新页面，applyWebThemeScript 探测 YouTube 实际渲染的明暗，不一致就套反色滤镜，
 *   下次整页加载若原生已对上就摘掉滤镜。
 * 不在运行中向页面派发 change 事件：强行让 YouTube 运行中换主题会和它的 themeRefresh 冲突，页面渲染残缺。
 */

export const WEB_THEME_STYLE_ID = 'ytensub-theme-inv'

/** 反色滤镜：整页反色 + 媒体二次反色还原；网页全屏时播放器在 top layer，不受 html 滤镜影响，媒体的二次反色要撤掉 */
const INVERT_CSS =
  'html { filter: invert(1) hue-rotate(180deg) !important; }' +
  'video, img, canvas { filter: invert(1) hue-rotate(180deg) !important; }' +
  ':fullscreen video, :fullscreen img, :fullscreen canvas,' +
  ' :-webkit-full-screen video, :-webkit-full-screen img, :-webkit-full-screen canvas' +
  ' { filter: none !important; }'

/** 开机注入（injectedJavaScriptBeforeContentLoaded）：伪装 prefers-color-scheme，同一页面只装一次，之后只更新模式 */
export function colorSchemeSpoofScript(dark: boolean): string {
  return `
(function () {
  try {
    window.__ytensubDark = ${JSON.stringify(dark)};
    if (window.__ytensubMql) return;
    var orig = window.matchMedia ? window.matchMedia.bind(window) : null;
    var RE = /prefers-color-scheme\\s*:\\s*(dark|light)/i;
    window.matchMedia = function (q) {
      var m = RE.exec(String(q));
      if (!m) return orig ? orig(q) : null;
      var wantDark = m[1].toLowerCase() === 'dark';
      var listeners = [];
      var add = function (fn) { if (typeof fn === 'function' && listeners.indexOf(fn) < 0) listeners.push(fn); };
      var remove = function (fn) { var i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); };
      var mql = {
        media: String(q),
        onchange: null,
        addListener: add,
        removeListener: remove,
        addEventListener: function (type, fn) { add(fn); },
        removeEventListener: function (type, fn) { remove(fn); },
        dispatchEvent: function () { return true; }
      };
      Object.defineProperty(mql, 'matches', {
        enumerable: true,
        get: function () { return wantDark === !!window.__ytensubDark; }
      });
      return mql;
    };
    window.__ytensubMql = true;
  } catch (e) {}
})();
true;
`
}

/** 运行中断言主题：YouTube 实际明暗与应用模式不一致时套反色滤镜，一致时摘掉；回报一条 dbg 诊断 */
export function applyWebThemeScript(dark: boolean): string {
  return `
(function () {
  try {
    window.__ytensubDark = ${JSON.stringify(dark)};
    var ID = ${JSON.stringify(WEB_THEME_STYLE_ID)};
    var CSS = ${JSON.stringify(INVERT_CSS)};
    var check = function () {
      try {
        var html = document.documentElement;
        var app = document.querySelector('ytd-app');
        var appBg = app && typeof getComputedStyle === 'function' ? getComputedStyle(app).backgroundColor : '';
        var ytDark = html.hasAttribute('dark') || appBg === 'rgb(15, 15, 15)';
        var want = !!window.__ytensubDark;
        var st = document.getElementById(ID);
        if (ytDark !== want) {
          if (!st) {
            st = document.createElement('style');
            st.id = ID;
            st.textContent = CSS;
            (document.head || html).appendChild(st);
          }
        } else if (st && st.parentNode) {
          st.parentNode.removeChild(st);
        }
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            kind: 'dbg',
            msg: 'theme dark=' + want + ' yt=' + ytDark + ' invert=' + (ytDark !== want)
          }));
        }
      } catch (e) {}
    };
    window.__ytensubThemeCheck = check;
    check();
    setTimeout(function () { if (window.__ytensubThemeCheck) window.__ytensubThemeCheck(); }, 600);
    if (!window.__ytensubThemeObs && typeof MutationObserver === 'function') {
      window.__ytensubThemeObs = new MutationObserver(function () {
        if (window.__ytensubThemeCheck) window.__ytensubThemeCheck();
      });
      window.__ytensubThemeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['dark'] });
    }
  } catch (e) {}
})();
true;
`
}
