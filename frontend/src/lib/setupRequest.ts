// Keep the draft notice aligned with setupRequest in internal/app/setup.go.
// The server checks the intent and exact current grant independently.
const intent = /^(?:\/(?:立项|立項|project)[ \t]+|(?:我(?:们|們)?(?:现在|現在)?(?:想要|要|想)|(?:请|請)?[帮幫]我|请|請|开始|開始)(?:创建|創建|做|开发|開發|新建|搭建|启动|啟動|立项|立項)(?:一个新的|一?[个個款套家])?|(?:let['’]s |i (?:want|need) to |please )(?:build|create|start|develop|launch) )/iu
const negative = /[?？\r\n@＠]|不[要用是行做建需會会想开动启]|[别別][做建开立创动启]|暂缓|暂时|暂且|等我|暂不|暫不|先别|先不|再说|禁止|无需|无须|取消|只[想是要]/iu
const discussion = /总结|报告|文档|表格|会议|头脑风暴|聊聊|调研|研究一下|试想|打算|以后|将来|假如|讨论|討論|计划一下|方案|假设|如果|举例|比如|可[以能]吗|能否|建议|评估|先聊|测试一下|怎么|如何|什么|什麼|[吗嗎呢][。！! ]*$/iu
const otherRequest = /(?:招聘|招募|创建|創建|新建|建立|添加)(?:一?[个位名個])?(?:员工|員工|组员|組員|同事|团队|團隊|群聊?|角色|部门|部門|任务|工单)|\b(?:team|employee|role|report|spreadsheet|document|maybe|later|idea|draft|not|never|don['’]t|just|only|discuss|example|plan|if|without|simulate|dry.run)\b/iu

export function setupRequest(text:string) {
  const t = text.trim()
  const prefix = intent.exec(t)
  return !!prefix && !negative.test(t) && !discussion.test(t) && !otherRequest.test(t)
    && /[\p{L}\p{N}]/u.test(t.slice(prefix[0].length))
}
