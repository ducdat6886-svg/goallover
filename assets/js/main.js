// GoalLover メインスクリプト
// articles.json の取得・テンプレート描画・モバイルナビ・チャットボット UI・i18n を担当

(() => {
  "use strict";

  // データソース。将来 API に差し替える場合はここを変更する。
  const DATA_URL = "data/articles.json";

  // 対応言語と localStorage キー
  const SUPPORTED_LANGS = ["ja", "vi", "en"];
  const LANG_STORAGE_KEY = "goallover.lang";

  // ワールドカップ 2026 開幕戦キックオフ時刻
  // 2026 年 6 月 11 日 11:00 (Mexico City 時間, UTC-6) = 17:00 UTC
  const KICKOFF_AT = new Date("2026-06-11T17:00:00Z").getTime();

  // i18n 状態
  let currentLang = "ja";
  let dataset = null;        // articles.json の生データ全体
  let uiStrings = {};        // 現在の言語の UI 文字列辞書

  // 記事本文をモーダルで参照するため、ID をキーにキャッシュしておく
  // 値は { i18n: {ja:{...}, vi:{...}, en:{...}}, ...共通フィールド } 形式
  const articleStore = new Map();

  // 公開日時を「○分前 / 時間前 / YYYY/MM/DD」に整形（言語ごとの locale を考慮）
  const formatDate = (iso) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const diffMin = Math.round((Date.now() - d.getTime()) / 60000);
    const minLabel = { ja: "分前", vi: "phút trước", en: "min ago" }[currentLang];
    const hourLabel = { ja: "時間前", vi: "giờ trước", en: "h ago" }[currentLang];
    if (diffMin < 60) return `${Math.max(diffMin, 1)} ${minLabel}`;
    if (diffMin < 60 * 24) return `${Math.floor(diffMin / 60)} ${hourLabel}`;
    const localeMap = { ja: "ja-JP", vi: "vi-VN", en: "en-US" };
    return d.toLocaleDateString(localeMap[currentLang], { year: "numeric", month: "2-digit", day: "2-digit" });
  };

  // 要素生成ヘルパー
  const create = (tag, props = {}, children = []) => {
    const el = document.createElement(tag);
    Object.entries(props).forEach(([k, v]) => {
      if (k === "class") el.className = v;
      else if (k === "dataset") Object.assign(el.dataset, v);
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v);
    });
    children.forEach((c) => {
      if (c == null) return;
      el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    });
    return el;
  };

  // ----------------------------------------
  // i18n
  // ----------------------------------------

  // 記事の i18n オブジェクトから現在言語の値を取り出す。フォールバック: ja → en → 何でも
  const localized = (i18nObj) => {
    if (!i18nObj) return {};
    return i18nObj[currentLang] || i18nObj.ja || i18nObj.en || Object.values(i18nObj)[0] || {};
  };

  // data-i18n / data-i18n-attr を持つ要素のテキストを差し替える
  const applyStaticI18n = () => {
    document.documentElement.lang = currentLang;

    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      const text = uiStrings[key];
      if (text == null) return;
      // multiline 指定があれば改行を <br> に変換して innerHTML で流し込む
      if (el.hasAttribute("data-i18n-multiline")) {
        el.innerHTML = text
          .split("\n")
          .map((line) => line.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]))
          .join("<br>");
      } else {
        el.textContent = text;
      }
    });

    // data-i18n-attr="attrName:i18nKey" の形式で属性ごと差し替える
    document.querySelectorAll("[data-i18n-attr]").forEach((el) => {
      const spec = el.getAttribute("data-i18n-attr");
      const [attr, key] = spec.split(":");
      const text = uiStrings[key];
      if (text != null && attr) el.setAttribute(attr, text);
    });
  };

  // 言語切替ボタンの見た目を更新
  const updateLangSwitchUI = () => {
    document.querySelectorAll("[data-lang-switch] button").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.lang === currentLang);
    });
  };

  // 言語を切り替える。データロード後に呼ばれる前提で、再描画も走らせる。
  const setLang = (lang, { rerender = true } = {}) => {
    if (!SUPPORTED_LANGS.includes(lang)) return;
    currentLang = lang;
    try { localStorage.setItem(LANG_STORAGE_KEY, lang); } catch (_) {}
    if (dataset && dataset.ui) uiStrings = dataset.ui[lang] || {};
    applyStaticI18n();
    updateLangSwitchUI();
    if (rerender && dataset) renderAll();
  };

  // ----------------------------------------
  // レンダリング
  // ----------------------------------------

  // 記事を articleStore に登録（i18n 構造も丸ごと保持）
  const registerArticle = (article) => {
    if (article && article.id) articleStore.set(article.id, article);
  };

  // ヒーロー画像が CDN 側で取得できなかった場合のフォールバック（同等の構図で軽い画像）
  const HERO_FALLBACK = "https://images.unsplash.com/photo-1637203727770-3fff478fb1ef?auto=format&fit=crop&w=1600&q=70";

  const renderHero = (hero) => {
    const main = document.querySelector("[data-hero-main]");
    if (!main || !hero) return;
    registerArticle(hero);
    const t = localized(hero.i18n);
    main.innerHTML = "";
    const img = create("img", { src: hero.image, alt: t.title || "", loading: "eager" });
    // ローカル画像が無ければ JSON 側の imageFallback、それも無理なら定数の URL に切替
    img.addEventListener("error", () => {
      const next = hero.imageFallback || HERO_FALLBACK;
      if (img.src.indexOf(next) === -1) {
        img.src = next;
      } else if (next !== HERO_FALLBACK) {
        img.src = HERO_FALLBACK;
      }
    });
    main.appendChild(img);
    const text = create("div", { class: "hero-text" }, [
      create("span", { class: "chip" }, [t.category || ""]),
      create("h1", {}, [t.title || ""]),
      create("p", {}, [t.excerpt || ""]),
      create("div", { class: "hero-meta" }, [
        create("span", {}, [formatDate(hero.publishedAt)]),
        create("span", {}, [t.author || uiStrings["chat.byline"] || ""]),
      ]),
    ]);
    main.appendChild(text);
    main.dataset.articleId = hero.id;
  };

  const renderSubFeatured = (items = []) => {
    const wrap = document.querySelector("[data-hero-side]");
    if (!wrap) return;
    wrap.innerHTML = "";
    items.forEach((it) => {
      registerArticle(it);
      const t = localized(it.i18n);
      const card = create("a", { class: "sub-card", href: "#", dataset: { articleId: it.id } }, [
        create("img", { src: it.image, alt: t.title || "", loading: "lazy" }),
        create("div", {}, [
          create("span", { class: "chip muted" }, [t.category || ""]),
          create("h3", {}, [t.title || ""]),
          create("div", { class: "meta" }, [formatDate(it.publishedAt)]),
        ]),
      ]);
      wrap.appendChild(card);
    });
  };

  const renderLatest = (items = []) => {
    const wrap = document.querySelector("[data-latest]");
    if (!wrap) return;
    wrap.innerHTML = "";
    items.forEach((it) => {
      registerArticle(it);
      const t = localized(it.i18n);
      const card = create("a", { class: "article-card", href: "#", dataset: { articleId: it.id } }, [
        create("div", { class: "thumb" }, [
          create("img", { src: it.image, alt: t.title || "", loading: "lazy" }),
        ]),
        create("div", { class: "body" }, [
          create("span", { class: "chip muted" }, [t.category || ""]),
          create("h3", {}, [t.title || ""]),
          create("div", { class: "meta" }, [formatDate(it.publishedAt)]),
        ]),
      ]);
      wrap.appendChild(card);
    });
  };

  const renderPopular = (items = []) => {
    const wrap = document.querySelector("[data-popular]");
    if (!wrap) return;
    wrap.innerHTML = "";
    items.forEach((it, idx) => {
      const title = it.i18n?.[currentLang] || it.i18n?.ja || "";
      const li = create("li", {}, [
        create("span", { class: "rank" }, [String(idx + 1)]),
        create("a", { href: "#" }, [title]),
      ]);
      wrap.appendChild(li);
    });
  };

  const renderAuthors = (items = []) => {
    const wrap = document.querySelector("[data-authors]");
    if (!wrap) return;
    wrap.innerHTML = "";
    items.forEach((a) => {
      const t = localized(a.i18n);
      const card = create("div", { class: "author-card" }, [
        create("img", { src: a.avatar, alt: t.name || "", loading: "lazy" }),
        create("div", {}, [
          create("div", { class: "name" }, [t.name || ""]),
          create("div", { class: "role" }, [t.role || ""]),
        ]),
      ]);
      wrap.appendChild(card);
    });
  };

  // ----------------------------------------
  // 試合結果・日程
  // ----------------------------------------

  // 現在選択中のタブ（results / fixtures）
  let matchesActiveTab = "results";

  // チーム名から短縮イニシャル（旗代わりの丸バッジ用）を生成
  const teamInitial = (name = "") => {
    const cleaned = name.replace(/[（）()・·\.\s]/g, " ").trim();
    if (!cleaned) return "?";
    const parts = cleaned.split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  };

  // 国旗バッジ。iso があれば flagcdn の SVG を使用、なければチーム名イニシャル
  const buildTeamBadge = (team = {}) => {
    const name = team.name?.[currentLang] || team.name?.ja || "";
    if (team.iso) {
      const flag = create("img", {
        class: "team-flag flag-img",
        src: `https://flagcdn.com/${team.iso}.svg`,
        alt: `${name} flag`,
        loading: "lazy",
        width: "22",
        height: "16",
      });
      // 画像が落ちたらイニシャル表示にフォールバック
      flag.addEventListener("error", () => {
        const fallback = create("span", { class: "team-flag" }, [teamInitial(name)]);
        flag.replaceWith(fallback);
      }, { once: true });
      return flag;
    }
    return create("span", { class: "team-flag" }, [teamInitial(name)]);
  };

  // kickoff 文字列を「MM/DD HH:mm」形式（言語別 locale）で整形
  const formatKickoff = (iso) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const localeMap = { ja: "ja-JP", vi: "vi-VN", en: "en-US" };
    return d.toLocaleString(localeMap[currentLang], {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  };

  // 1 試合分のカードを生成
  const buildMatchRow = (match) => {
    const league = match.league?.[currentLang] || match.league?.ja || "";
    const venue = match.venue?.[currentLang] || match.venue?.ja || "";
    const homeName = match.home?.name?.[currentLang] || match.home?.name?.ja || "";
    const awayName = match.away?.name?.[currentLang] || match.away?.name?.ja || "";
    const isFixture = match.status === "scheduled";

    // ステータスラベルは i18n から（フォールバック付き）
    const statusKey = `matches.status.${match.status === "ft" ? "ft" : match.status === "live" ? "live" : "scheduled"}`;
    const statusLabel = uiStrings[statusKey] || match.status.toUpperCase();

    // 中央：結果ならスコア、予定ならキックオフ時刻
    const center = isFixture
      ? create("div", { class: "match-kickoff" }, [formatKickoff(match.kickoff)])
      : create("div", { class: "match-score" }, [
          create("span", {}, [String(match.home?.score ?? "-")]),
          create("span", { class: "sep" }, [":"]),
          create("span", {}, [String(match.away?.score ?? "-")]),
        ]);

    const row = create("a", {
      class: "match-row",
      href: match.articleId ? "#" : "javascript:void(0)",
      ...(match.articleId ? { dataset: { articleId: match.articleId } } : {}),
    }, [
      // 左：リーグ・日時・会場
      create("div", { class: "match-meta" }, [
        create("span", { class: "league" }, [league]),
        create("span", { class: "when" }, [formatKickoff(match.kickoff)]),
        venue ? create("span", { class: "venue" }, [venue]) : null,
      ]),
      // 中央：チーム + スコア / キックオフ（home は名前→旗、away は旗→名前で対称配置）
      create("div", { class: "match-teams" }, [
        create("div", { class: "team home" }, [
          create("span", { class: "team-name" }, [homeName]),
          buildTeamBadge(match.home),
        ]),
        center,
        create("div", { class: "team away" }, [
          buildTeamBadge(match.away),
          create("span", { class: "team-name" }, [awayName]),
        ]),
      ]),
      // 右：ステータスバッジ
      create("span", { class: `match-status ${match.status}` }, [statusLabel]),
    ]);

    return row;
  };

  // 試合一覧を描画。dataset.matches[tab] を読み、空なら案内を出す。
  const renderMatches = () => {
    const wrap = document.querySelector("[data-matches-list]");
    if (!wrap) return;
    wrap.innerHTML = "";
    const items = dataset?.matches?.[matchesActiveTab] || [];
    if (!items.length) {
      wrap.appendChild(create("div", { class: "matches-empty" }, [uiStrings["matches.empty"] || "No matches."]));
      return;
    }
    // 結果は新しい順、予定は近い順に並べる
    const sorted = [...items].sort((a, b) => {
      const ta = new Date(a.kickoff).getTime();
      const tb = new Date(b.kickoff).getTime();
      return matchesActiveTab === "results" ? tb - ta : ta - tb;
    });
    sorted.forEach((m) => wrap.appendChild(buildMatchRow(m)));
  };

  // タブクリックでアクティブ切替
  const initMatchesTabs = () => {
    const tabs = document.querySelector("[data-matches-tabs]");
    if (!tabs) return;
    tabs.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-matches-tab]");
      if (!btn) return;
      const next = btn.dataset.matchesTab;
      if (next === matchesActiveTab) return;
      matchesActiveTab = next;
      tabs.querySelectorAll("button").forEach((b) => {
        const active = b.dataset.matchesTab === next;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-selected", String(active));
      });
      renderMatches();
    });
  };

  // ----------------------------------------
  // ハイライト動画（常時更新型・複数本）
  // ----------------------------------------

  // 「新着」と判定する閾値（24 時間以内）
  const HIGHLIGHT_NEW_WINDOW_MS = 24 * 60 * 60 * 1000;

  // 現在メインで再生中のハイライト ID
  let highlightActiveId = null;
  // 60 秒タイマー（タイムスタンプ自動更新）
  let highlightTimerId = null;

  // i18n を含む / 含まない両方の旧データ形式に対応してタイトルを取り出す
  const highlightTitle = (h) => {
    const v = h.i18n?.[currentLang] || h.i18n?.ja || h.i18n?.en;
    return typeof v === "string" ? v : v?.title || "";
  };
  const highlightMatch = (h) => {
    const v = h.i18n?.[currentLang] || h.i18n?.ja || h.i18n?.en;
    return typeof v === "object" ? v?.match || "" : "";
  };

  // 経過時間を「○分前 / ○時間前 / ○日前 / たった今」に整形
  const formatRelative = (iso) => {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const diffSec = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
    if (diffSec < 60) return uiStrings["highlights.justNow"] || "just now";
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)} ${uiStrings["highlights.minAgo"] || "min"}`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} ${uiStrings["highlights.hourAgo"] || "h"}`;
    return `${Math.floor(diffSec / 86400)} ${uiStrings["highlights.dayAgo"] || "d"}`;
  };

  // 現在時刻を HH:mm 形式（locale 別）で返す（最終更新フッター用）
  const formatNowClock = () => {
    const localeMap = { ja: "ja-JP", vi: "vi-VN", en: "en-US" };
    return new Date().toLocaleTimeString(localeMap[currentLang], {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  };

  // メインプレーヤーに動画をロード
  const loadHighlightToPlayer = (h) => {
    const frame = document.querySelector("[data-highlight-frame]");
    const caption = document.querySelector("[data-highlight-caption]");
    const matchEl = document.querySelector("[data-highlight-match]");
    const timeEl = document.querySelector("[data-highlight-time]");
    if (!frame || !h) return;

    highlightActiveId = h.id || null;
    frame.innerHTML = "";
    frame.appendChild(create("iframe", {
      src: `https://www.youtube.com/embed/${h.youtubeId}`,
      title: highlightTitle(h),
      loading: "lazy",
      allow: "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture",
      allowfullscreen: "true",
    }));
    if (caption) caption.textContent = highlightTitle(h);
    if (matchEl) matchEl.textContent = highlightMatch(h);
    if (timeEl) timeEl.textContent = formatRelative(h.publishedAt);

    // サイドリストのアクティブ状態を更新
    document.querySelectorAll("[data-highlight-id]").forEach((el) => {
      el.classList.toggle("is-active", el.dataset.highlightId === highlightActiveId);
    });
  };

  // サイドリスト 1 件のサムネカードを生成
  const buildHighlightCard = (h) => {
    const isNew = h.publishedAt && (Date.now() - new Date(h.publishedAt).getTime()) < HIGHLIGHT_NEW_WINDOW_MS;
    const isLive = !!h.isLive;
    const title = highlightTitle(h);
    const match = highlightMatch(h);

    // サムネ部
    const thumbChildren = [
      create("img", { src: h.thumbnail, alt: title, loading: "lazy" }),
    ];
    if (isLive) {
      thumbChildren.push(create("span", { class: "highlight-badge live" }, [uiStrings["highlights.live"] || "LIVE"]));
    } else if (isNew) {
      thumbChildren.push(create("span", { class: "highlight-badge new" }, [uiStrings["highlights.new"] || "NEW"]));
    }
    if (h.duration) {
      thumbChildren.push(create("span", { class: "highlight-duration" }, [h.duration]));
    }

    // タイトル下のメタ（試合 + 経過時間）
    const subChildren = [];
    if (match) subChildren.push(create("span", { class: "match" }, [match]));
    if (match && h.publishedAt) subChildren.push(create("span", {}, ["·"]));
    if (h.publishedAt) subChildren.push(create("span", { class: "ago" }, [formatRelative(h.publishedAt)]));

    const card = create("li", {
      class: "highlight-item",
      role: "option",
      tabindex: "0",
      dataset: { highlightId: h.id || "" },
    }, [
      create("div", { class: "highlight-thumb" }, thumbChildren),
      create("div", { class: "highlight-info" }, [
        create("div", { class: "title" }, [title]),
        create("div", { class: "sub" }, subChildren),
      ]),
    ]);

    return card;
  };

  const renderHighlights = (items = []) => {
    const frame = document.querySelector("[data-highlight-frame]");
    const list = document.querySelector("[data-highlights-list]");
    if (!frame || !items.length) return;

    // 新しい順に並べ替え
    const sorted = [...items].sort((a, b) => {
      const ta = a.publishedAt ? new Date(a.publishedAt).getTime() : 0;
      const tb = b.publishedAt ? new Date(b.publishedAt).getTime() : 0;
      return tb - ta;
    });

    // サイドリスト描画
    if (list) {
      list.innerHTML = "";
      sorted.forEach((h) => list.appendChild(buildHighlightCard(h)));
    }

    // メインは現在再生中があればそれ、なければ先頭
    const stillExists = sorted.find((h) => h.id === highlightActiveId);
    loadHighlightToPlayer(stillExists || sorted[0]);

    // フッターの最終更新時刻
    const updatedEl = document.querySelector("[data-highlights-updated]");
    if (updatedEl) updatedEl.textContent = formatNowClock();
  };

  // タイムスタンプ表示を 60 秒ごとに更新（NEW バッジが切れる瞬間にも追従）
  const initHighlightAutoRefresh = () => {
    if (highlightTimerId) clearInterval(highlightTimerId);
    highlightTimerId = setInterval(() => {
      if (!dataset?.highlights) return;
      // 経過時間ラベルだけを書き換える（プレーヤーは触らない）
      document.querySelectorAll("[data-highlights-list] .highlight-item").forEach((card) => {
        const id = card.dataset.highlightId;
        const h = dataset.highlights.find((x) => x.id === id);
        if (!h) return;
        const ago = card.querySelector(".sub .ago");
        if (ago) ago.textContent = formatRelative(h.publishedAt);
        // NEW バッジが期限切れなら外す
        const isStillNew = h.publishedAt && (Date.now() - new Date(h.publishedAt).getTime()) < HIGHLIGHT_NEW_WINDOW_MS;
        if (!isStillNew) {
          const newBadge = card.querySelector(".highlight-badge.new");
          if (newBadge) newBadge.remove();
        }
      });
      // メインプレーヤー横の経過時間も更新
      const active = dataset.highlights.find((x) => x.id === highlightActiveId);
      const timeEl = document.querySelector("[data-highlight-time]");
      if (active && timeEl) timeEl.textContent = formatRelative(active.publishedAt);
    }, 60_000);
  };

  // クリック / キーボード操作で動画切替
  const initHighlightInteractions = () => {
    const list = document.querySelector("[data-highlights-list]");
    if (!list) return;
    const swap = (id) => {
      const h = dataset?.highlights?.find((x) => x.id === id);
      if (h) loadHighlightToPlayer(h);
    };
    list.addEventListener("click", (e) => {
      const item = e.target.closest("[data-highlight-id]");
      if (item) swap(item.dataset.highlightId);
    });
    list.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const item = e.target.closest("[data-highlight-id]");
      if (item) {
        e.preventDefault();
        swap(item.dataset.highlightId);
      }
    });
  };

  // 全セクションを再描画（言語切替時に呼ぶ）
  const renderAll = () => {
    if (!dataset) return;
    renderHero(dataset.hero);
    renderSubFeatured(dataset.subFeatured);
    renderLatest(dataset.latest);
    renderPopular(dataset.popular);
    renderAuthors(dataset.authors);
    renderHighlights(dataset.highlights);
    renderMatches();
  };

  // ----------------------------------------
  // データ取得
  // ----------------------------------------
  const loadData = async () => {
    try {
      const res = await fetch(DATA_URL, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      dataset = await res.json();
      uiStrings = dataset.ui?.[currentLang] || {};
      applyStaticI18n();
      updateLangSwitchUI();
      renderAll();
    } catch (err) {
      console.error("articles.json の読み込みに失敗しました:", err);
      const banner = document.querySelector("[data-load-error]");
      if (banner) banner.hidden = false;
    }
  };

  // ----------------------------------------
  // 記事モーダル
  // ----------------------------------------
  const initArticleModal = () => {
    const modal = document.querySelector("[data-article-modal]");
    if (!modal) return;
    const closeBtn = modal.querySelector("[data-article-modal-close]");
    const imgEl = modal.querySelector("[data-article-modal-image]");
    const categoryEl = modal.querySelector("[data-article-modal-category]");
    const titleEl = modal.querySelector("[data-article-modal-title]");
    const metaEl = modal.querySelector("[data-article-modal-meta]");
    const contentEl = modal.querySelector("[data-article-modal-content]");

    const open = (article) => {
      if (!article) return;
      const t = localized(article.i18n);
      imgEl.src = article.image;
      imgEl.alt = t.title || "";
      categoryEl.textContent = t.category || "";
      titleEl.textContent = t.title || "";
      metaEl.innerHTML = "";
      metaEl.appendChild(create("span", {}, [formatDate(article.publishedAt)]));
      if (t.author) {
        metaEl.appendChild(create("span", {}, [`${uiStrings["by"] || "by "}${t.author}`]));
      }
      contentEl.innerHTML = "";
      const paragraphs = Array.isArray(t.body) ? t.body : t.body ? [t.body] : [t.excerpt || ""];
      paragraphs.forEach((p) => contentEl.appendChild(create("p", {}, [p])));

      modal.hidden = false;
      requestAnimationFrame(() => modal.classList.add("is-open"));
      document.body.classList.add("modal-open");
    };

    const close = () => {
      modal.classList.remove("is-open");
      modal.hidden = true;
      document.body.classList.remove("modal-open");
    };

    document.addEventListener("click", (e) => {
      const trigger = e.target.closest("[data-article-id]");
      if (!trigger) return;
      e.preventDefault();
      const id = trigger.dataset.articleId;
      open(articleStore.get(id));
    });

    closeBtn?.addEventListener("click", close);
    modal.addEventListener("click", (e) => {
      if (e.target === modal) close();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !modal.hidden) close();
    });
  };

  // ----------------------------------------
  // カウントダウン（World Cup 2026 開幕戦まで）
  // ----------------------------------------
  const initCountdown = () => {
    const grid = document.querySelector("[data-countdown]");
    const kicked = document.querySelector("[data-countdown-kicked]");
    if (!grid) return;
    const daysEl = grid.querySelector("[data-cd-days]");
    const hoursEl = grid.querySelector("[data-cd-hours]");
    const minutesEl = grid.querySelector("[data-cd-minutes]");
    const secondsEl = grid.querySelector("[data-cd-seconds]");

    // 桁が 1 桁なら 0 を補う（時/分/秒のみ。日数は 3 桁になる場合があるのでそのまま）
    const pad = (n, w = 2) => String(n).padStart(w, "0");

    const tick = () => {
      const diff = KICKOFF_AT - Date.now();
      if (diff <= 0) {
        // 開幕後は数字を 0 表示にし、キックオフメッセージを出す
        daysEl.textContent = "0";
        hoursEl.textContent = "00";
        minutesEl.textContent = "00";
        secondsEl.textContent = "00";
        if (kicked) kicked.hidden = false;
        return false;
      }
      const days = Math.floor(diff / 86_400_000);
      const hours = Math.floor((diff / 3_600_000) % 24);
      const minutes = Math.floor((diff / 60_000) % 60);
      const seconds = Math.floor((diff / 1_000) % 60);
      daysEl.textContent = String(days);
      hoursEl.textContent = pad(hours);
      minutesEl.textContent = pad(minutes);
      secondsEl.textContent = pad(seconds);
      return true;
    };

    if (tick()) {
      // 1 秒ごとに更新。開幕済みなら停止
      const id = setInterval(() => {
        if (!tick()) clearInterval(id);
      }, 1000);
    }
  };

  // ----------------------------------------
  // モバイルナビ / 言語切替 / チャットボット
  // ----------------------------------------
  const initNav = () => {
    const toggle = document.querySelector("[data-menu-toggle]");
    const nav = document.querySelector("[data-primary-nav]");
    if (!toggle || !nav) return;
    toggle.addEventListener("click", () => {
      const open = nav.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", String(open));
    });
  };

  const initLangSwitch = () => {
    const switcher = document.querySelector("[data-lang-switch]");
    if (!switcher) return;
    // 起動時に保存済み言語を復元
    let saved = null;
    try { saved = localStorage.getItem(LANG_STORAGE_KEY); } catch (_) {}
    if (saved && SUPPORTED_LANGS.includes(saved)) {
      currentLang = saved;
    }
    updateLangSwitchUI();
    switcher.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-lang]");
      if (!btn) return;
      setLang(btn.dataset.lang);
    });
  };

  // チャットボット応答の多言語対応（簡易ルールベース）
  const generateReply = (q) => {
    const text = q.toLowerCase();
    const replies = {
      ja: {
        worldcup: "World Cup 2026 特集ページをチェックしてみてください！上部ナビの『World Cup 2026』からアクセスできます。",
        highlight: "最新ハイライトはページ中段の『Highlights』セクションで再生できます。",
        schedule: "試合日程・順位表はナビの『日程・順位』からどうぞ。週ごとの結果も近日公開予定です。",
        transfer: "最新の移籍ニュースは『最新ニュース』カテゴリ内の Transfer タグでまとめています。",
        default: "ご質問ありがとうございます！主要メニューからお探しのコンテンツが見つかります。",
      },
      vi: {
        worldcup: "Bạn có thể xem chuyên trang World Cup 2026 ngay từ menu trên cùng.",
        highlight: "Xem highlight mới nhất ở phần 'Highlights' giữa trang.",
        schedule: "Lịch và bảng xếp hạng nằm ở menu 'Lịch & BXH'. Kết quả từng tuần sắp được cập nhật.",
        transfer: "Tin chuyển nhượng được tổng hợp tại tag Transfer trong 'Tin mới nhất'.",
        default: "Cảm ơn câu hỏi! Bạn có thể tìm nội dung từ menu chính.",
      },
      en: {
        worldcup: "Check out the World Cup 2026 hub from the top menu.",
        highlight: "The latest highlights play in the 'Highlights' section in the middle of the page.",
        schedule: "Fixtures and standings are under 'Fixtures & Table' in the nav. Weekly results are coming soon.",
        transfer: "Transfer news lives under the Transfer tag in 'Latest News'.",
        default: "Thanks for asking! You can find what you need from the main menu.",
      },
    };
    const r = replies[currentLang] || replies.ja;
    if (/world\s*cup|ワールドカップ|wc/.test(text)) return r.worldcup;
    if (/ハイライト|動画|highlight|video/.test(text)) return r.highlight;
    if (/日程|順位|schedule|fixture|lịch|bxh/.test(text)) return r.schedule;
    if (/移籍|transfer|chuyển nhượng/.test(text)) return r.transfer;
    return r.default;
  };

  // チャット会話履歴（API へ送る）。greeting は履歴に含めない
  const chatState = {
    history: [],   // [{role: "user"|"assistant", content: string}, ...]
    pending: false,
  };

  // バックエンド (/api/chat) に問い合わせ。失敗したらルールベースにフォールバック
  const requestAIReply = async (userText) => {
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: userText,
          history: chatState.history,
          lang: currentLang,
        }),
      });
      if (!res.ok) {
        let detail = "";
        try { detail = (await res.json())?.error || ""; } catch (_) {}
        throw new Error(`HTTP ${res.status}${detail ? `: ${detail}` : ""}`);
      }
      const data = await res.json();
      return { reply: data.reply || "", source: "ai", usage: data.usage };
    } catch (err) {
      console.warn("AI 応答取得失敗、ルールベースに切替:", err);
      return { reply: generateReply(userText), source: "fallback", error: err };
    }
  };

  const initChatbot = () => {
    const fab = document.querySelector("[data-chat-fab]");
    const win = document.querySelector("[data-chat-window]");
    const closeBtn = document.querySelector("[data-chat-close]");
    const body = document.querySelector("[data-chat-body]");
    const form = document.querySelector("[data-chat-form]");
    const input = document.querySelector("[data-chat-input]");
    const submitBtn = form?.querySelector("button[type='submit']");
    const suggest = document.querySelector("[data-chat-suggest]");
    if (!fab || !win || !body || !form || !input) return;

    const append = (text, who = "bot", { extraClass = "" } = {}) => {
      const msg = create("div", { class: `chat-msg ${who}${extraClass ? " " + extraClass : ""}` }, [text]);
      body.appendChild(msg);
      body.scrollTop = body.scrollHeight;
      return msg;
    };

    const setPending = (flag) => {
      chatState.pending = flag;
      input.disabled = flag;
      if (submitBtn) submitBtn.disabled = flag;
      suggest?.querySelectorAll("button").forEach((b) => { b.disabled = flag; });
    };

    const sendMessage = async (text) => {
      const trimmed = (text || "").trim();
      if (!trimmed || chatState.pending) return;

      append(trimmed, "user");
      chatState.history.push({ role: "user", content: trimmed });
      setPending(true);

      // タイピング表示
      const typingLabel = uiStrings["chat.thinking"] || "Thinking…";
      const typingEl = append(typingLabel, "bot", { extraClass: "is-typing" });

      const { reply, source } = await requestAIReply(trimmed);
      typingEl.remove();

      if (!reply) {
        append(uiStrings["chat.errorOffline"] || "(error)", "bot", { extraClass: "is-error" });
      } else {
        append(reply, "bot");
        if (source === "fallback") {
          append(uiStrings["chat.errorOffline"] || "", "bot", { extraClass: "is-note" });
        }
        chatState.history.push({ role: "assistant", content: reply });
      }

      setPending(false);
      input.focus();
    };

    fab.addEventListener("click", () => {
      win.classList.toggle("is-open");
      if (win.classList.contains("is-open") && body.children.length === 0) {
        append(uiStrings["chat.greeting"] || "Hello!");
      }
    });

    closeBtn?.addEventListener("click", () => win.classList.remove("is-open"));

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = input.value;
      input.value = "";
      sendMessage(text);
    });

    suggest?.addEventListener("click", (e) => {
      const btn = e.target.closest("button");
      if (btn) sendMessage(btn.textContent);
    });
  };

  document.addEventListener("DOMContentLoaded", () => {
    initLangSwitch();
    initNav();
    initArticleModal();
    initCountdown();
    initMatchesTabs();
    initHighlightInteractions();
    initHighlightAutoRefresh();
    initChatbot();
    loadData();
  });
})();
