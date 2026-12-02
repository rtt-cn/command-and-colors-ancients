// CCA 指挥卡定义（60 张 / 29 种）——与 rules.js 共用
"use strict"

// 中文卡名 + 效果说明（UI/日志用）
const CARD_INFO = {
	"Order 2 Units Left": { cn: "指挥左翼两个部队", text: "激活左翼的2个部队和（或）指挥官。" },
	"Order 2 Units Center": { cn: "指挥中央两个部队", text: "激活中央的2个部队和（或）指挥官。" },
	"Order 2 Units Right": { cn: "指挥右翼两个部队", text: "激活右翼的2个部队和（或）指挥官。" },
	"Order 3 Units Left": { cn: "指挥左翼三个部队", text: "激活左翼的3个部队和（或）指挥官。" },
	"Order 3 Units Center": { cn: "指挥中央三个部队", text: "激活中央的3个部队和（或）指挥官。" },
	"Order 3 Units Right": { cn: "指挥右翼三个部队", text: "激活右翼的3个部队和（或）指挥官。" },
	"Order 4 Units Left": { cn: "指挥左翼四个部队", text: "激活左翼的4个部队和（或）指挥官。" },
	"Order 4 Units Center": { cn: "指挥中央四个部队", text: "激活中央的4个部队和（或）指挥官。" },
	"Order 4 Units Right": { cn: "指挥右翼四个部队", text: "激活右翼的4个部队和（或）指挥官。" },
	"Coordinated Attack": { cn: "协同进攻", text: "激活每个区域的1个部队和（或）指挥官。" },
	"Out Flanked": { cn: "两翼包抄", text: "激活左翼及右翼各2个部队和（或）指挥官。" },
	"Order Light Troops": { cn: "指挥轻装部队", text: "激活不超过手牌数的轻装步兵/骑兵（含辅助步兵）；轻步兵可穿越友军。无轻装部队则激活任意1个部队。" },
	"Order Medium Troops": { cn: "指挥中装部队", text: "激活不超过手牌数的中装步兵/骑兵。无中装部队则激活任意1个部队。" },
	"Order Heavy Troops": { cn: "指挥重装部队", text: "激活不超过手牌数的重装步兵/骑兵。无重装部队则激活任意1个部队。" },
	"Order Mounted": { cn: "指挥骑乘部队", text: "激活不超过手牌数的骑乘部队和（或）指挥官。无骑乘部队则激活任意1个部队。" },
	"Leadership": { cn: "统御力", text: "激活1名指挥官及其指挥范围（指挥官格+3个链式相邻格）内的所有部队；或激活任意1个部队。" },
	"Inspired Left Leadership": { cn: "发挥左翼统御力", text: "激活左翼1名指挥官及其指挥范围（+4个链式相邻格）内的所有部队；或激活任意1个部队。" },
	"Inspired Center Leadership": { cn: "发挥中央统御力", text: "激活中央1名指挥官及其指挥范围（+4个链式相邻格）内的所有部队；或激活任意1个部队。" },
	"Inspired Right Leadership": { cn: "发挥右翼统御力", text: "激活右翼1名指挥官及其指挥范围（+4个链式相邻格）内的所有部队；或激活任意1个部队。" },
	"Line Command": { cn: "列队命令", text: "激活一组链式相邻的步兵（可跨2-3个区域）。每单位只移动1格，可射击或近战；成功后可行推进并额外近战。无步兵则激活任意1个部队。" },
	"Double Time": { cn: "快步行进", text: "激活一组最多4个链式相邻的步行部队，可移动2格并近战（勇士可移动3格但必须近战）；不能射击。无步行部队则激活任意1个部队。" },
	"Clash of Shields": { cn: "盾之冲突", text: "激活所有与敌人相邻的部队；不能先移动；近战额外+2骰；成功后可推进并再次近战（正常骰数）。" },
	"Darken the Sky": { cn: "昏天暗地", text: "所有远程部队可以射击2次；不能移动；每次射击分别结算。无远程部队则激活任意1个部队。" },
	"Move-Fire-Move": { cn: "移动-射击-移动", text: "激活不超过手牌数的轻装步兵/骑兵；可移动→射击→再移动；第二次移动后不能战斗。轻步兵可穿越友军。" },
	"Mounted Charge": { cn: "骑兵突袭", text: "激活不超过手牌数的骑乘部队；近战+1骰（含额外近战）；重骑/重战车/战象可移动3格并战斗；不能射击。" },
	"First Strike": { cn: "先发制人", text: "在对手宣布近战、掷骰前打出：你的防御部队先攻击；对手若未被消灭/逼退仍可攻击；本战斗无普通反击。回合结束时你先补1张手牌。" },
	"Counter Attack": { cn: "反攻", text: "将对手刚打出的命令卡重新下达；左右翼互换，中央不变；任意区域统御力须选择对手相同的区域。" },
	"I Am Spartacus": { cn: "我是斯巴达克斯", text: "掷等同于手牌数的骰子：每个兵种符号激活1个对应类型部队（任意区域），头盔可激活任意部队/指挥官；被激活部队本回合近战+1骰；之后将弃牌堆洗回牌库。" },
	"Rally": { cn: "重整阵容", text: "掷等同于手牌数的骰子：每个兵种符号/头盔让1个对应类型部队回复1个木块（须在指挥官格或相邻格）；被重整部队被激活；战象/战车无法重整。" },
}

// 牌堆：60 张（顺序固定，开局用 rng 洗牌）
function buildDeck() {
	const deck = []
	const add = (type, name, n, zone, cnt) => {
		for (let i = 0; i < cnt; i++) deck.push({ type, name, n: n || 0, zone: zone || null })
	}
	// Order N Units（23）
	add("order_section", "Order 2 Units Left", 2, "left", 3)
	add("order_section", "Order 2 Units Center", 2, "center", 4)
	add("order_section", "Order 2 Units Right", 2, "right", 3)
	add("order_section", "Order 3 Units Left", 3, "left", 3)
	add("order_section", "Order 3 Units Center", 3, "center", 4)
	add("order_section", "Order 3 Units Right", 3, "right", 3)
	add("order_section", "Order 4 Units Left", 4, "left", 1)
	add("order_section", "Order 4 Units Center", 4, "center", 1)
	add("order_section", "Order 4 Units Right", 4, "right", 1)
	// 特殊卡（37）
	add("coordinated", "Coordinated Attack", 0, null, 2)
	add("out_flanked", "Out Flanked", 0, null, 2)
	add("order_type", "Order Light Troops", 0, "light", 4)
	add("order_type", "Order Medium Troops", 0, "medium", 3)
	add("order_type", "Order Heavy Troops", 0, "heavy", 2)
	add("order_mounted", "Order Mounted", 0, null, 1)
	add("leadership", "Leadership", 3, null, 3)
	add("leadership", "Inspired Left Leadership", 4, "left", 1)
	add("leadership", "Inspired Center Leadership", 4, "center", 1)
	add("leadership", "Inspired Right Leadership", 4, "right", 1)
	add("clash", "Clash of Shields", 0, null, 1)
	add("counter", "Counter Attack", 0, null, 2)
	add("darken", "Darken the Sky", 0, null, 1)
	add("double_time", "Double Time", 0, null, 2)
	add("first_strike", "First Strike", 0, null, 1)
	add("spartacus", "I Am Spartacus", 0, null, 1)
	add("line_command", "Line Command", 0, null, 4)
	add("move_fire_move", "Move-Fire-Move", 0, null, 2)
	add("mounted_charge", "Mounted Charge", 0, null, 2)
	add("rally", "Rally", 0, null, 1)
	return deck
}

module.exports = { CARD_INFO, buildDeck }
