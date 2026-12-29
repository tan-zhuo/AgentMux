import { Boxes, CodeXml, FlaskConical, Layers3, Palette, Rocket, ShoppingBag, UsersRound } from 'lucide-react'

const symbols = [Rocket, Layers3, CodeXml, Palette, FlaskConical, ShoppingBag, Boxes]
const colors = ['#2678fb', '#14b7a3', '#7464ee', '#ef8b43', '#2ea5d8', '#e06b91', '#566fdd']

function groupIcon(name: string, key: string) {
  if (/发布|版本|上线|launch|release/i.test(name)) return 0
  if (/产品|需求|规划|product/i.test(name)) return 1
  if (/技术|工程|开发|研发|接口|code|engineering/i.test(name)) return 2
  if (/设计|创意|视觉|design/i.test(name)) return 3
  if (/测试|质量|验证|test|qa/i.test(name)) return 4
  if (/商城|下单|订单|购物|shop/i.test(name)) return 5
  return Array.from(key).reduce((n, c) => (n * 31 + c.charCodeAt(0)) % symbols.length, 0)
}

export function GroupBadge({ id, name }: { id: string; name: string }) {
  const index = groupIcon(name, id)
  const Icon = id === 'all' ? UsersRound : symbols[index]
  const color = id === 'all' ? '#3d72f6' : colors[index]
  return <span className="mx-group-badge" aria-hidden style={{backgroundColor:color}}>
    <Icon size={22} strokeWidth={2.05} />
  </span>
}
