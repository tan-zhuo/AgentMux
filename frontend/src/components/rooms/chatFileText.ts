import type { Lang } from '../../lib/i18n'
import { useI18n } from '../../store/useI18n'

const keys: Record<Lang, number> = { zh: 0, 'zh-Hant': 1, ja: 2, en: 3 }
const copy = {
  attach: ['添加图片或文件','加入圖片或檔案','画像・ファイルを添付','Attach images or files'],
  block: ['代码块','程式碼區塊','コードブロック','Code block'],
  drop: ['松开以添加到草稿','放開以加入草稿','ドロップして下書きに追加','Drop to add to your draft'],
  local: ['仅发到本群，不会交给 AI 或存入知识库','僅傳到本群組，不會交給 AI 或存入知識庫','このチャットのみに投稿。AI・ナレッジには送信しません','Chat only · Kept out of AI requests and knowledge bases'],
  caption: ['添加说明（可选）','加入說明（選填）','説明を追加（任意）','Add a caption (optional)'],
  conflict: ['附件只能发到群聊，请取消 @ 或回复后再试','附件只能傳到群組，請先取消 @ 或回覆','添付はグループ専用です。メンションや返信を解除してください','Attachments are for group posts. Remove mentions or exit the reply first.'],
  remove: ['移除','移除','削除','Remove'],
  convert: ['转为正文代码','轉為內文程式碼','本文のコードに変換','Convert to code in message'],
  count: ['每条消息最多 6 个附件','每則訊息最多 6 個附件','添付は最大 6 件です','Attach up to 6 files per message.'],
  size: ['附件合计不能超过 12 MiB','附件合計不能超過 12 MiB','添付は合計 12 MiB までです','Keep the total size under 12 MiB.'],
  empty: ['不能添加空文件或文件夹','無法加入空檔案或資料夾','空のファイルやフォルダーは添付できません','Empty files and folders are unsupported.'],
  missing: ['无法读取，请用回形针按钮选择文件','無法讀取，請用迴紋針按鈕選擇檔案','読み込めません。クリップから選択してください','Unable to read files. Choose them with the paperclip button.'],
  filename: ['文件名过长或含有特殊字符，请重命名','檔名過長或含有特殊字元，請重新命名','ファイル名が長すぎるか無効です。変更してください','Shorten the filename or remove special characters.'],
  failed: ['未能确认发送，请先查看群消息再重试','未能確認傳送，請先查看群組訊息再重試','送信を確認できません。チャットを確認してから再試行してください','Send unconfirmed. Check the conversation before retrying.'],
  invalid: ['图片损坏或分辨率过大，请换图或缩小后重试','圖片損壞或解析度過大，請換圖或縮小後重試','画像が破損しているか大きすぎます。縮小して再試行してください','Invalid or oversized image. Choose a smaller image and retry.'],
  changed: ['群成员或配置有变，请刷新群信息并核对后再发送','群組成員或設定已變更，請重新整理並確認後傳送','グループが変更されました。更新して確認後に再送してください','The group has changed. Refresh and review it before sending.'],
  binary: ['只能将非空的 UTF-8 文本转成代码','只能將非空的 UTF-8 文字轉成程式碼','空でない UTF-8 テキストのみ変換できます','Only non-empty UTF-8 text can be converted to code.'],
  sending: ['正在发送附件…','正在傳送附件…','添付を送信中…','Sending files…'],
}
export function useChatFileText() {
  const index = keys[useI18n(s => s.lang)]
  return (key: keyof typeof copy) => copy[key][index]
}
