import type { TFunc } from './i18n'

export function stickerTitle(id: string, t: TFunc) {
  if (!isBuiltin(id)) return t('room.custom') + ' · ' + t('room.sticker')
  const [pack, n] = id.split('-')
  return t(pack === 'fox' ? 'room.fox' : 'room.bun') + ' · ' + t('room.stickerName').split(',')[Number(n) - 1]
}

// Curated, offline search. Keep compound emoji intact (skin tones, ZWJ,
// variation selectors). Individual glyphs are used as stable identifiers.
export const reactionChoices = ['👍', '❤️', '😂', '🎉', '🙏', '👀', '✅', '🚀', '🤝', '💡']
export const packs = ['fox', 'bun'] as const
export type Pack = typeof packs[number]

export const emojiGroups = [
  ['faces', [
    ['😀 😃 😄 😁', '开心 開心 高兴 高興 笑脸 笑顏 笑顔 happy smile joy'],
    ['😆 😅', '大笑 苦笑 尴尬 awkward laugh'],
    ['🤣 😂', '笑哭 哈哈 大笑 爆笑 laugh lol tears'],
    ['🙂', '微笑 笑顔 smile'],
    ['🙃', '倒脸 倒臉 upside'],
    ['🫠', '融化 melt'],
    ['😉', '眨眼 wink'],
    ['😊 😇', '微笑 害羞 笑顔 smile blush'],
    ['🥰 😍', '可爱 可愛 爱 愛 喜欢 喜歡 好き love'],
    ['🤩', '星星眼 star'],
    ['😘 😚', '亲亲 親親 kiss'],
    ['😋', '好吃 美味 yummy'],
    ['😛 😜 🤪 😝', '调皮 調皮 吐舌 playful'],
    ['🤗', '拥抱 擁抱 抱抱 hug'],
    ['🤭 🫢', '偷笑 捂嘴 oops'],
    ['🤫', '嘘 噓 安静 安靜 quiet'],
    ['🤔', '想 思考 疑问 疑問 考える think thinking'],
    ['🫡', '敬礼 敬禮 收到 了解 salute'],
    ['🤐', '闭嘴 閉嘴 zip'],
    ['🤨', '疑问 疑問 怀疑 doubt'],
    ['😐 😑 😶', '无语 無語 沉默 silent'],
    ['😏', '坏笑 壞笑 smirk'],
    ['😒 🙄', '无奈 無奈 白眼 stare'],
    ['😬', '尴尬 尷尬 awkward'],
    ['😮‍💨', '叹气 嘆氣 sigh'],
    ['😌', '放松 放鬆 relax'],
    ['😔', '难过 難過 sad'],
    ['😪 🤤 😴', '困 睡觉 睡覺 晚安 休息 おやすみ sleep tired'],
    ['😷 🤒 🤕', '生病 感冒 病気 sick'],
    ['🥳', '庆祝 慶祝 お祝い party'],
    ['😎', '酷 墨镜 墨鏡 cool'],
    ['🤓 🧐', '眼镜 眼鏡 nerd'],
    ['😮 😲', '惊讶 驚訝 wow'],
    ['😳', '害羞 脸红 臉紅 blush'],
    ['🥺', '委屈 拜托 拜託 please'],
    ['🥹', '感动 感動 tears'],
    ['😢 😭', '哭 哭泣 淚 难过 難過 泣く sad tears cry'],
    ['😱', '惊讶 驚訝 尖叫 scream'],
    ['😓 😩', '累 汗 tired'],
    ['😡', '生气 生氣 怒 angry'],
    ['🤯', '震惊 震驚 shocked'],
    ['😈', '调皮 調皮 devil'],
    ['👻', '鬼 ghost'],
    ['💀', '骷髅 骷髏 skull'],
    ['🤖', '机器人 機器人 ロボット robot'],
    ['😺 😹 😻', '猫脸 貓臉 にゃん kitty'],
    ['🙈', '猴子 害羞 monkey'],
  ]],
  ['hands', [
    ['👍', '赞 讚 棒 加油 好的 收到 同意 点赞 點讚 いいね like yes thumb'],
    ['👎', '踩 反对 反對 dislike thumb'],
    ['👌', '好的 收到 同意 没问题 沒問題 ok'],
    ['✌️', '胜利 勝利 耶 win'],
    ['🤞', '祈愿 祈願 cross'],
    ['🤟 🤘', '摇滚 搖滾 rock'],
    ['👋', '再见 再見 你好 拜拜 こんにちは wave hi bye'],
    ['🙌', '欢呼 歡呼 庆祝 慶祝 hooray'],
    ['👏', '鼓掌 拍手 clap'],
    ['🤝', '合作 握手 agreement shake'],
    ['🙏', '感谢 感謝 谢谢 謝謝 拜托 拜託 抱拳 ありがとう thank thanks pray'],
    ['💪 ✊ 👊', '加油 力量 强 強 頑張れ strong punch'],
    ['🫶', '比心 爱心 愛心 heart'],
    ['✋ 🤚 🖖', '举手 舉手 hand'],
    ['🫰', '比心 finger'],
    ['🫵 👈 👉 👆 👇', '手 指 方向 point hand'],
    ['👀 👁️', '看 收到 关注 關注 目 eyes watch'],
    ['🧠', '思考 脑 腦 think brain'],
    ['✍️', '记录 記錄 写 寫 write'],
    ['🤷', '摊手 攤手 shrug'],
    ['🤦', '捂脸 捂臉 facepalm'],
    ['🙋', '举手 舉手 hand'],
    ['💻', '电脑 電腦 laptop'],
    ['👩‍💻 👨‍💻', '开发 開發 程序员 程式設計師 工程师 工程師 coder developer engineer'],
    ['🧑‍🎨', '设计 設計 design'],
    ['🕵️', '侦探 偵探 detective'],
    ['🧑‍🚀', '宇航员 太空人 astronaut'],
    ['🧑‍🔧', '工程师 工程師 engineer'],
    ['🏃', '跑步 run'],
    ['💃', '跳舞 dance'],
  ]],
  ['hearts', [
    ['❤️', '爱 愛 心 红心 紅心 喜欢 喜歡 ハート heart love'],
    ['🧡 💛 💚 🩵 💙 💜 🩷', '爱 愛 心 喜欢 喜歡 ハート heart love'],
    ['💖 💕 💞 💗 💓 💝', '爱心 愛心 心动 心動 heart love'],
    ['💔', '心碎 失恋 失戀 broken'],
    ['❤️‍🔥', '热爱 熱愛 love'],
    ['💯', '满分 滿分 100'],
    ['✅ ☑️ ✔️', '正确 正確 完成 收到 对 對 通过 通過 确认 確認 完了 done ok check yes'],
    ['❌', '错 錯 拒绝 拒絕 no'],
    ['⭕', '圆 圓 circle'],
    ['❓', '问题 問題 疑问 疑問 问号 問號 question'],
    ['❗', '重要 注意 important'],
    ['⚠️', '警告 注意 warning'],
    ['🚫', '禁止 停止 stop'],
    ['⏳', '等待 等一下 waiting'],
    ['🔔', '提醒 remind'],
    ['🆗', '好的 ok'],
    ['🆕', '新 new'],
    ['🔄 ♻️', '更新 重试 重試 retry'],
    ['⬆️ ⬇️ ⬅️ ➡️', '箭头 箭頭 方向 arrow'],
    ['➕', '加 plus'],
    ['➖', '减 減 minus'],
    ['♾️', '无限 無限 infinity'],
    ['💬', '聊天 消息 chat'],
  ]],
  ['nature', [
    ['🐶', '小狗 狗 犬 动物 動物 dog'],
    ['🐱', '猫 貓 小猫 小貓 ねこ 動物 动物 cat'],
    ['🐭 🐹', '老鼠 仓鼠 倉鼠 动物 動物 mouse'],
    ['🐰', '兔子 兔 うさぎ 动物 動物 rabbit bunny'],
    ['🦊', '狐狸 狐 动物 動物 fox'],
    ['🐻', '熊 动物 動物 bear'],
    ['🐼', '熊猫 熊貓 动物 動物 panda'],
    ['🐯', '老虎 动物 動物 tiger'],
    ['🦁', '狮子 獅子 动物 動物 lion'],
    ['🐮', '牛 动物 動物 cow'],
    ['🐷', '猪 豬 动物 動物 pig'],
    ['🐵', '猴 动物 動物 monkey'],
    ['🐣', '小鸡 小雞 动物 動物 bird'],
    ['🐧', '企鹅 企鵝 动物 動物 penguin'],
    ['🐥', '小鸡 小雞 动物 動物 bird'],
    ['🦄', '独角兽 獨角獸 动物 動物 unicorn'],
    ['🐝', '蜜蜂 bee'],
    ['🦋', '蝴蝶 butterfly'],
    ['🐛 🐞', '虫 蟲 昆虫 昆蟲 bug'],
    ['🐢', '乌龟 烏龜 turtle'],
    ['🐬', '海豚 dolphin'],
    ['🐳', '鲸 鯨 whale'],
    ['🌱 🌿', '植物 plant'],
    ['🍀', '好运 好運 幸运 幸運 luck'],
    ['🌷 🌹 🌻 🌸 💐', '花 恭喜 flowers rose'],
    ['☀️', '太阳 太陽 晴天 sun'],
    ['🌙', '晚安 月亮 おやすみ goodnight moon'],
    ['⭐ 🌟', '星星 星 star'],
    ['🌈', '彩虹 rainbow'],
    ['☁️', '云 雲 cloud'],
    ['❄️', '雪 snow'],
    ['🔥', '火 热 熱 fire hot'],
  ]],
  ['food', [
    ['🍎', '苹果 蘋果 水果 fruit apple'],
    ['🍊', '橘子 橙子 水果 fruit orange'],
    ['🍋', '柠檬 檸檬 水果 fruit lemon'],
    ['🍉', '西瓜 吃瓜 水果 fruit watermelon'],
    ['🍇', '葡萄 水果 fruit grape'],
    ['🍓', '草莓 水果 fruit strawberry'],
    ['🍒', '樱桃 櫻桃 水果 fruit cherry'],
    ['🥭', '芒果 水果 fruit mango'],
    ['🥐 🍞', '面包 麵包 早饭 早飯 食物 bread'],
    ['🍳 🥪', '早餐 早饭 早飯 食物 breakfast'],
    ['🍔 🍟', '汉堡 漢堡 吃饭 吃飯 食物 burger fries'],
    ['🍕', '披萨 披薩 吃饭 吃飯 食物 pizza'],
    ['🌮', '卷饼 捲餅 食物 taco'],
    ['🍱 🍣 🍙', '吃饭 吃飯 午饭 午飯 晚饭 晚飯 food lunch sushi rice'],
    ['🍜', '面条 麵條 拉面 拉麵 noodles'],
    ['🥟', '饺子 餃子 dumpling'],
    ['🍤', '虾 蝦 shrimp'],
    ['🍚 🍲', '吃饭 吃飯 午饭 午飯 晚饭 晚飯 米饭 米飯 food lunch rice'],
    ['☕', '咖啡 喝 コーヒー coffee'],
    ['🍵', '茶 喝 お茶 tea'],
    ['🧋', '奶茶 喝 tea'],
    ['🍺 🍻', '啤酒 干杯 乾杯 喝 beer cheers'],
    ['🥂 🍷', '干杯 乾杯 喝 cheers wine'],
    ['🥤', '饮料 飲料 喝 drink'],
    ['🍦', '甜点 甜點 冰淇淋 icecream'],
    ['🍩', '甜点 甜點 甜甜圈 donut'],
    ['🍪', '饼干 餅乾 cookie'],
    ['🎂', '生日 蛋糕 甜点 甜點 誕生日 cake birthday'],
    ['🍰', '蛋糕 甜点 甜點 cake'],
    ['🍫', '巧克力 chocolate'],
    ['🍿', '吃瓜 爆米花 popcorn'],
    ['🍬', '糖果 candy'],
  ]],
  ['work', [
    ['🎉 🎊 🎈', '庆祝 慶祝 撒花 生日 成功 お祝い party celebrate tada'],
    ['🎁', '礼物 禮物 生日 gift'],
    ['🏆 🥇 🏅 👑', '成功 奖杯 獎杯 胜利 勝利 win'],
    ['🚀', '火箭 上线 上線 发布 發布 出发 出發 冲 衝 起飞 起飛 ロケット rocket ship launch release'],
    ['🛸', '飞碟 飛碟 ufo'],
    ['✈️', '起飞 起飛 飞机 飛機 plane'],
    ['🚗', '汽车 汽車 car'],
    ['🚲', '自行车 自行車 bike'],
    ['🚄', '高铁 高鐵 train'],
    ['🚢', '船 ship'],
    ['🏁', '终点 終點 finish'],
    ['💡', '主意 想法 灯泡 燈泡 idea light'],
    ['🛠️ 🔧 ⚙️', '工具 修复 修復 tools fix'],
    ['🔍', '搜索 搜尋 検索 search'],
    ['🔑 🔒 🛡️', '安全 锁 鎖 lock'],
    ['📌 📍', '标记 標記 位置 pin'],
    ['📅', '日期 日历 日曆 date'],
    ['📝', '笔记 筆記 note'],
    ['📋', '任务 任務 todo'],
    ['📎', '附件 attach'],
    ['📁', '文件 file'],
    ['📦', '包 package'],
    ['📈 📊', '进度 進度 指标 指標 progress'],
    ['🧪', '测试 測試 テスト test'],
    ['🎯', '目标 目標 target goal'],
    ['🔥', '火 热 熱 fire hot'],
    ['⚡', '加速 闪电 閃電 fast'],
    ['✨', '闪亮 閃亮 sparkles'],
    ['💥', '爆炸 boom'],
    ['🎮', '游戏 遊戲 game'],
    ['🎵', '音乐 音樂 music'],
    ['🎧', '耳机 耳機 headphones'],
    ['🎬', '电影 電影 movie'],
    ['📷', '摄影 攝影 照片 photo'],
    ['📢', '通知 announce'],
    ['⏰', '时间 時間 time'],
    ['🏖️', '休假 holiday'],
  ]],
] as const

export type Category = typeof emojiGroups[number][0]
export const categories = emojiGroups.map(([key, lines]) => ({
  key, items: lines.flatMap(([icons, keywords]) => icons.split(' ').map(icon => ({ icon, keywords }))),
}))
const all = categories.flatMap(group => group.items).map(({ icon, keywords }) => ({
  icon, value: icon.replaceAll('\uFE0F', ''), terms: keywords.split(' '),
}))
const icons = new Set(all.map(item => item.icon))

export function searchEmoji(query: string) {
  const q = query.trim().toLowerCase().replaceAll('\uFE0F', '')
  if (!q) return []
  // An exact word takes precedence over fragments such as 猫 in 熊猫 and 哭 in 笑哭.
  const exact = all.filter(e => e.value === q || e.terms.includes(q))
  const matches = exact.length ? exact : all.filter(e => e.terms.some(term => term.includes(q)))
  return [...new Set(matches.map(e => e.icon))]
}

export function emojiSearchEnter(query: string, event: Pick<KeyboardEvent, 'key' | 'isComposing' | 'keyCode'>) {
  // WebKit can end the composition just before dispatching keydown.
  if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return
  // Never use the visible grid here. Recents can contain one-click stickers.
  return searchEmoji(query)[0]
}

export function packItems(pack: Pack) {
  return Array.from({ length: 16 }, (_, i) => pack + '-' + String(i + 1).padStart(2, '0'))
}
export function isBuiltin(id: string) { return /^(fox|bun)-(0[1-9]|1[0-6])$/.test(id) }
export function recentItems(list: string[], first?: string) {
  return Array.from(new Set(first ? [first, ...list] : list))
    .filter(item => icons.has(item) || isBuiltin(item)).slice(0, 24)
}

export function insertRange(text: string, start: number, end: number, value: string, close = '') {
  const next = text.slice(0, start) + value + (close ? text.slice(start, end) : '') + close + text.slice(end)
  if (next.length > 4000) return null
  const caret = start + value.length
  return { text: next, start: caret, end: close ? end + value.length : caret }
}

export function emojiOnly(text: string) {
  return text.length < 80 && /^(?:\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*\s*){1,3}$/u.test(text)
}
