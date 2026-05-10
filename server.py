#!/usr/bin/env python3
# GoalLover ローカル開発サーバー
# - 静的ファイル配信（index.html, assets/, data/）
# - POST /api/chat で Claude API にリクエストを中継
# - サイト全体のコンテキスト（articles.json）を起動時に読み込み、
#   Anthropic の Prompt Caching を使って毎回の入力コストを削減する。
#
# 必要環境変数:
#   ANTHROPIC_API_KEY  ... 必須。チャット機能を有効化するため。
#   ANTHROPIC_MODEL    ... 任意。デフォルト claude-opus-4-7。
#                          コスト重視なら claude-haiku-4-5 / claude-sonnet-4-6 など。
#   PORT               ... 任意。デフォルト 8765。

import json
import os
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).parent.resolve()


# ----------------------------------------------------------------------
# .env を読み込む簡易ローダー（python-dotenv 依存を避けるため自前実装）
# .env は .gitignore 済みなのでコミットされない前提。
# ----------------------------------------------------------------------
def _load_dotenv(path: Path) -> None:
    if not path.is_file():
        return
    try:
        for raw in path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, value = line.partition("=")
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            # 既存の環境変数を尊重（シェルでの export を上書きしない）
            if key and key not in os.environ:
                os.environ[key] = value
    except Exception as exc:
        print(f"[warn] .env を読み込めませんでした: {exc}", file=sys.stderr)


_load_dotenv(ROOT / ".env")

PORT = int(os.environ.get("PORT", "8765"))
MODEL = os.environ.get("ANTHROPIC_MODEL", "claude-opus-4-7")
# 直近の往復のみを送る（暴走対策）。20 件 = 約 10 ターン。
MAX_HISTORY_MESSAGES = 20

# ----------------------------------------------------------------------
# Anthropic クライアントの遅延初期化
# ----------------------------------------------------------------------
_client = None
_client_error = None
try:
    import anthropic  # noqa: F401
    if os.environ.get("ANTHROPIC_API_KEY"):
        _client = anthropic.Anthropic()
    else:
        _client_error = "ANTHROPIC_API_KEY が設定されていません。"
except ImportError:
    _client_error = "anthropic パッケージが未インストールです。`pip install -r requirements.txt` を実行してください。"


# ----------------------------------------------------------------------
# サイトコンテキスト構築
# ----------------------------------------------------------------------
def _load_site_data():
    try:
        return json.loads((ROOT / "data" / "articles.json").read_text(encoding="utf-8"))
    except Exception as exc:
        print(f"[warn] articles.json を読み込めませんでした: {exc}", file=sys.stderr)
        return {}


SITE_DATA = _load_site_data()


def _build_static_system_text() -> str:
    """サイト全体の主要情報を 1 つの大きなテキストに整形する。
    これがプロンプトキャッシュの対象（バイト単位で安定している必要があるので、
    日付や乱数を入れない）。"""
    lines = [
        "あなたは GoalLover というサッカーニュースサイトの専属ガイドです。",
        "サイトは日本語 (ja) / ベトナム語 (vi) / 英語 (en) に対応しており、",
        "World Cup 2026 と欧州 5 大リーグ、移籍ニュース、ハイライト動画を扱う総合メディアです。",
        "",
        "回答ルール:",
        "  - ユーザーの質問にはサイト内の情報を根拠に答える。",
        "  - サイトに無い情報は推測せず、『サイト内にはまだ情報がありません』のように正直に言う。",
        "  - 3〜5 文程度に簡潔にまとめる。長文は避ける。",
        "  - サッカー絵文字 ⚽🏆🔥 を 1〜2 個まで自然に交える。",
        "  - リンクや UI の案内は『ナビの〇〇から』のように具体的に。",
        "  - 政治・差別など不適切な話題には答えず、サッカーの話題に戻すよう促す。",
        "",
        "=== サイトコンテンツ（スナップショット）===",
    ]

    # ヒーロー記事（多言語タイトル全部）
    hero = SITE_DATA.get("hero") or {}
    hero_i18n = hero.get("i18n") or {}
    hero_titles = [hero_i18n.get(lang, {}).get("title") for lang in ("ja", "vi", "en")]
    hero_titles = [t for t in hero_titles if t]
    if hero_titles:
        lines.append("")
        lines.append("【トップ記事】")
        for t in hero_titles:
            lines.append(f"  - {t}")
        ja_excerpt = hero_i18n.get("ja", {}).get("excerpt")
        if ja_excerpt:
            lines.append(f"    要旨: {ja_excerpt}")

    # 注目記事（subFeatured）
    sub = SITE_DATA.get("subFeatured") or []
    if sub:
        lines.append("")
        lines.append("【注目記事】")
        for a in sub:
            ja = (a.get("i18n") or {}).get("ja") or {}
            cat = ja.get("category", "")
            title = ja.get("title", "")
            lines.append(f"  - [{cat}] {title}")

    # 最新ニュース
    latest = SITE_DATA.get("latest") or []
    if latest:
        lines.append("")
        lines.append("【最新ニュース】")
        for a in latest:
            ja = (a.get("i18n") or {}).get("ja") or {}
            cat = ja.get("category", "")
            title = ja.get("title", "")
            lines.append(f"  - [{cat}] {title}")

    # 試合結果
    matches = SITE_DATA.get("matches") or {}
    results = matches.get("results") or []
    if results:
        lines.append("")
        lines.append("【直近の試合結果】")
        for m in results:
            home = ((m.get("home") or {}).get("name") or {}).get("ja", "?")
            away = ((m.get("away") or {}).get("name") or {}).get("ja", "?")
            sh = (m.get("home") or {}).get("score", "-")
            sa = (m.get("away") or {}).get("score", "-")
            league = (m.get("league") or {}).get("ja", "")
            lines.append(f"  - [{league}] {home} {sh}-{sa} {away}")

    # 予定試合
    fixtures = matches.get("fixtures") or []
    if fixtures:
        lines.append("")
        lines.append("【今後の予定試合】")
        for m in fixtures:
            home = ((m.get("home") or {}).get("name") or {}).get("ja", "?")
            away = ((m.get("away") or {}).get("name") or {}).get("ja", "?")
            kickoff = (m.get("kickoff") or "")[:10]
            league = (m.get("league") or {}).get("ja", "")
            lines.append(f"  - {kickoff} [{league}] {home} vs {away}")

    # WC2026 グループステージ
    worldcup = matches.get("worldcup") or []
    if worldcup:
        lines.append("")
        lines.append("【World Cup 2026 注目試合】")
        for m in worldcup:
            home = ((m.get("home") or {}).get("name") or {}).get("ja", "?")
            away = ((m.get("away") or {}).get("name") or {}).get("ja", "?")
            kickoff = (m.get("kickoff") or "")[:10]
            league = (m.get("league") or {}).get("ja", "")
            lines.append(f"  - {kickoff} [{league}] {home} vs {away}")

    # ハイライト動画
    highlights = SITE_DATA.get("highlights") or []
    if highlights:
        lines.append("")
        lines.append("【ハイライト動画（新着順）】")
        for h in highlights[:8]:
            ja = (h.get("i18n") or {}).get("ja") or {}
            title = ja.get("title", "") if isinstance(ja, dict) else str(ja)
            duration = h.get("duration", "")
            lines.append(f"  - {title} ({duration})")

    # 編集部
    authors = SITE_DATA.get("authors") or []
    if authors:
        lines.append("")
        lines.append("【編集部】")
        for a in authors:
            ja = (a.get("i18n") or {}).get("ja") or {}
            lines.append(f"  - {ja.get('name', '')}（{ja.get('role', '')}）")

    return "\n".join(lines)


STATIC_SYSTEM_TEXT = _build_static_system_text()

# 言語ごとの応答指示（短い動的ブロック。キャッシュ breakpoint の後ろに置く）
LANG_DIRECTIVES = {
    "ja": "次の応答は日本語で。フォーマルすぎず、フレンドリーに。",
    "vi": "Hãy trả lời bằng tiếng Việt, giọng văn thân thiện, ngắn gọn.",
    "en": "Reply in English. Friendly, concise, no jargon.",
}


# ----------------------------------------------------------------------
# HTTP ハンドラ
# ----------------------------------------------------------------------
class Handler(SimpleHTTPRequestHandler):
    # 静的配信のルートをスクリプト位置に固定するため、ベースを上書き
    def translate_path(self, path):
        rel = super().translate_path(path)
        # SimpleHTTPRequestHandler は cwd を基準にするので main で chdir 済み
        return rel

    def log_message(self, fmt, *args):
        sys.stderr.write(f"[{self.address_string()}] {fmt % args}\n")

    def do_POST(self):
        path = urlparse(self.path).path
        if path == "/api/chat":
            self._handle_chat()
        else:
            self.send_error(404, "Not found")

    # --------------------------------------------------------------
    def _handle_chat(self):
        if _client is None:
            self._send_json(503, {
                "error": _client_error or "AI クライアント未初期化",
                "code": "ai_unavailable",
            })
            return

        try:
            length = int(self.headers.get("Content-Length") or 0)
            body = json.loads(self.rfile.read(length) or b"{}")
        except Exception as exc:
            self._send_json(400, {"error": f"invalid JSON: {exc}", "code": "bad_request"})
            return

        user_message = (body.get("message") or "").strip()
        history = body.get("history") or []
        lang = body.get("lang") or "ja"
        if lang not in LANG_DIRECTIVES:
            lang = "ja"
        if not user_message:
            self._send_json(400, {"error": "message が空です", "code": "empty_message"})
            return

        # 履歴を user/assistant ペアだけに整形し、暴走対策で末尾だけ採用
        sanitized = []
        for m in history:
            role = m.get("role") if isinstance(m, dict) else None
            content = m.get("content") if isinstance(m, dict) else None
            if role in ("user", "assistant") and isinstance(content, str) and content.strip():
                sanitized.append({"role": role, "content": content})
        sanitized = sanitized[-MAX_HISTORY_MESSAGES:]

        # 履歴は user で始まり assistant/user 交互であることが望ましいが、
        # API は連続同 role も結合してくれるのでそのまま渡してよい。
        sanitized.append({"role": "user", "content": user_message})

        try:
            # system は [安定プレフィックス, 動的言語指示] の 2 ブロック構成。
            # 1 つ目に cache_control を置くと、tools+system の安定部が ~0.1x で再利用される。
            resp = _client.messages.create(
                model=MODEL,
                max_tokens=512,
                system=[
                    {
                        "type": "text",
                        "text": STATIC_SYSTEM_TEXT,
                        "cache_control": {"type": "ephemeral"},
                    },
                    {
                        "type": "text",
                        "text": LANG_DIRECTIVES[lang],
                    },
                ],
                messages=sanitized,
            )
        except anthropic.APIStatusError as exc:
            self._send_json(502, {
                "error": f"Anthropic API error ({exc.status_code}): {exc.message}",
                "code": "upstream_error",
            })
            return
        except anthropic.APIConnectionError as exc:
            self._send_json(502, {
                "error": f"Anthropic 接続エラー: {exc}",
                "code": "upstream_unreachable",
            })
            return
        except Exception as exc:
            self._send_json(500, {"error": f"server error: {exc}", "code": "server_error"})
            return

        # text ブロックを連結して返す
        reply_parts = [b.text for b in resp.content if getattr(b, "type", None) == "text"]
        reply = "\n\n".join(p for p in reply_parts if p).strip()

        usage = resp.usage
        self._send_json(200, {
            "reply": reply or "（応答なし）",
            "model": getattr(resp, "model", MODEL),
            "usage": {
                "input_tokens": getattr(usage, "input_tokens", 0),
                "output_tokens": getattr(usage, "output_tokens", 0),
                # Prompt Caching のヒット状況（デバッグに有用）
                "cache_creation_input_tokens": getattr(usage, "cache_creation_input_tokens", 0),
                "cache_read_input_tokens": getattr(usage, "cache_read_input_tokens", 0),
            },
        })

    # --------------------------------------------------------------
    def _send_json(self, status: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)


def main():
    os.chdir(ROOT)
    httpd = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    if _client:
        ai_status = f"✓ AI 有効 (model={MODEL})"
    else:
        ai_status = f"✗ AI 無効: {_client_error}"
    print(f"GoalLover server: http://localhost:{PORT}/")
    print(f"  チャット API:     POST http://localhost:{PORT}/api/chat")
    print(f"  {ai_status}")
    print(f"  サイトコンテキスト: {len(STATIC_SYSTEM_TEXT)} 文字 (キャッシュ対象)")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n停止します")


if __name__ == "__main__":
    main()
