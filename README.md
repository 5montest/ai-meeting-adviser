# ai-meeting-adviser (PoC)

ローカル実行の会話支援PoCです。  
Chrome拡張は右側サイドパネルとして動作します。

- 自分の声（マイク）字幕
- 相手の声（現在タブ音声）字幕
- 会話文脈から次の一言候補（3件）

## 1. 起動手順

### 1-1. バックエンド起動

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8765 --reload
```

### 1-2. 拡張機能読み込み

1. `chrome://extensions` を開く  
2. `Developer mode` をON  
3. `Load unpacked` で `extension/` を選択

### 1-3. サイドパネルを開く

1. 拡張アイコンをクリック  
2. ポップアップで `サイドパネルを開く` を押す

## 2. 権限と字幕の使い方

### 2-1. マイク（自分の声）

1. サイドパネルの `マイク権限を確認/許可` を押す  
2. Chromeの許可ダイアログでマイクを許可  
3. `マイク字幕を開始` を押す

`マイク権限` チップが `許可済み`、`マイク` が `ON` になれば入力開始です。

### 2-2. 相手音声（タブ音声）

1. 会議音声が出ているタブを前面にする  
2. サイドパネルの `相手音声字幕を開始` を押す

`相手音声` が `ON` になれば、タブ音声をチャンク処理して文字起こしします。

## 3. 環境変数

読み込み順:

1. `backend/.env.example`（基本値）
2. `backend/.env`（存在すれば上書き）

例:

```env
GOOGLE_API_KEY=YOUR_API_KEY
GEMINI_MODEL=gemini-3-flash-preview
GEMINI_TRANSCRIBE_MODEL=gemini-3-flash-preview
GEMINI_TRANSCRIBE_TIMEOUT=8.0
GEMINI_USE_LIVE=true
ADVISOR_COOLDOWN_SECONDS=2.0
```

## 4. API

- `GET /health`
- `POST /transcript`
- `POST /audio/transcribe`
- `WS /ws`

### `POST /audio/transcribe` 例

```json
{
  "source": "peer",
  "audio_b64": "<base64>",
  "mime_type": "audio/wav",
  "mode": "meeting",
  "is_final": true
}
```

## 5. トラブルシュート

- 話しても字幕が出ない（マイク）
  - `マイク権限` が `許可済み` か確認
  - `マイク` が `ON` か確認
  - バックエンドが `127.0.0.1:8765` で起動しているか確認

- 相手字幕が出ない
  - 音が出ているタブを前面にしてから `相手音声字幕を開始`
  - `相手音声` が `ON` か確認
  - 会議音声がミュートされていないか確認

- `バックエンド: 切断`
  - `chrome://extensions` で拡張を再読み込み
  - バックエンド再起動

- `provider: template`
  - `GOOGLE_API_KEY` を確認
  - 環境変数変更後にバックエンド再起動
