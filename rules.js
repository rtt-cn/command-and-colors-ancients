// Command & Colors: Ancients (CCA) — RTT 模块服务端引擎
// 规则依据：繁体规则书（优先）+ 玩家辅助表 + 反混淆 Java 5.1（参考）
"use strict"

const fs = require("fs")
const path = require("path")
const { CARD_INFO, buildDeck } = require("./cards")

const EXTRACTED = path.join(__dirname, "extracted")
const SIDES = [1, 2]
const SIDE_NAME = { 1: "Side 1", 2: "Side 2" }

// ============================================================
// 确定性随机
// ============================================================
function mulberry32(a) {
	return function () {
		a |= 0; a = (a + 0x6D2B79F5) | 0
		let t = Math.imul(a ^ (a >>> 15), 1 | a)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}
function normalizeSeed(seed) {
	let n = 0
	const s = String(seed === undefined || seed === null ? 1 : seed)
	if (/^-?\d+$/.test(s)) n = Number(s) >>> 0
	else for (let i = 0; i < s.length; i++) n = (Math.imul(n, 31) + s.charCodeAt(i)) >>> 0
	return n >>> 0
}
let _rngState = 1
var game = null
function rngStateGet() { return game ? game.rngState : _rngState }
function rngStateSet(v) { if (game) game.rngState = v; else _rngState = v }
function seedRng(seed) { _rngState = normalizeSeed(seed) || 1; if (game) game.rngState = _rngState }
function rng() {
	rngStateSet((rngStateGet() + 0x6D2B79F5) >>> 0)
	return mulberry32(rngStateGet())()
}
const DIE = ["light", "medium", "heavy", "leader", "flag", "sword"]
const DIE_CN = { light: "绿圆", medium: "蓝三角", heavy: "红方", leader: "头盔", flag: "旗帜", sword: "剑" }
function rollDice(n) {
	game.rolledSinceSnapshot = true
	const out = []
	for (let i = 0; i < n; i++) out.push(DIE[Math.floor(rng() * 6)])
	return out
}

// ============================================================
// 六角几何（平顶棋盘转置后：奇数行右移；有效格：奇数行 c≤11）
// ============================================================
const ROWS = 9
const COLS = 13
function validHex(r, c) {
	if (!(r >= 0 && r < ROWS && c >= 0 && c < COLS)) return false
	if (r % 2 === 1 && c === 12) return false
	return true
}
function hexNeighbors(r, c) {
	const d = r % 2 === 1
		? [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, 1], [1, 1]]
		: [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [1, -1]]
	const out = []
	for (const [dr, dc] of d) {
		const nr = r + dr, nc = c + dc
		if (validHex(nr, nc)) out.push([nr, nc])
	}
	return out
}
function hexDistance(h1, h2) {
	const [r1, c1] = String(h1).split(",").map(Number)
	const [r2, c2] = String(h2).split(",").map(Number)
	const q1 = c1 - ((r1 - (r1 & 1)) >> 1)
	const q2 = c2 - ((r2 - (r2 & 1)) >> 1)
	const dx = q1 - q2, dz = r1 - r2, dy = -dx - dz
	return Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz))
}
function adjacent(h1, h2) { return hexDistance(h1, h2) === 1 }

// 分区（物理，以 Side1 视角）：偶数行：左 c≤4 / 中 4..8 / 右 c≥8；奇数行：左 c≤3 / 中 4..7 / 右 c≥8
function zonesOf(hex) {
	const [r, c] = String(hex).split(",").map(Number)
	const out = []
	if (r % 2 === 0) {
		if (c <= 4) out.push("left")
		if (c >= 4 && c <= 8) out.push("center")
		if (c >= 8) out.push("right")
	} else {
		if (c <= 3) out.push("left")
		if (c >= 4 && c <= 7) out.push("center")
		if (c >= 8) out.push("right")
	}
	return out
}
function zoneForSide(hex, side) {
	const zs = zonesOf(hex)
	if (side === 1) return zs
	return zs.map(z => z === "left" ? "right" : z === "right" ? "left" : z)
}
function inPlayerZone(hex, side, zone) { return zoneForSide(hex, side).includes(zone) }
function zoneLabel(z) { return z === "left" ? "左翼" : z === "right" ? "右翼" : "中央" }
function zoneLabelForSide(z, side) { return zoneLabel(side === 1 ? z : (z === "left" ? "right" : z === "right" ? "left" : z)) }

// 视角翻转（Side2）：180° 关于棋盘中心（六角格自同构）
function flipHex(hex) {
	const [r, c] = String(hex).split(",").map(Number)
	return (8 - r) + "," + (r % 2 === 1 ? 11 - c : 12 - c)
}
function flipArg(arg) {
	if (arg === undefined || arg === null) return arg
	if (typeof arg !== "string") return arg
	return arg.split("_").map(p => /^\d+,\d+$/.test(p) ? flipHex(p) : p).join("_")
}

// 像素坐标（仅供视线采样）
function hexXY(hex) {
	const [r, c] = String(hex).split(",").map(Number)
	return { x: Math.sqrt(3) * (c + (r % 2) * 0.5), y: 1.5 * r }
}
function pixelToHex(x, y) {
	const r = Math.round(y / 1.5)
	let best = null, bd = 1e9
	for (let rr = Math.max(0, r - 1); rr <= Math.min(ROWS - 1, r + 1); rr++) {
		for (let cc = 0; cc < COLS; cc++) {
			if (!validHex(rr, cc)) continue
			const p = hexXY(rr + "," + cc)
			const d = (p.x - x) ** 2 + (p.y - y) ** 2
			if (d < bd) { bd = d; best = rr + "," + cc }
		}
	}
	return best
}

// ============================================================
// 单位表
// ============================================================
const UNIT_TYPES = {
	light_infantry: { cn: "轻装步兵", ab: "L", color: "light", cat: "light", foot: true, move: 2, range: 2, melee: 2, retreat: 2, sword: false, evade: true, blocks: 4 },
	light_bow: { cn: "轻装弓兵", ab: "LB", color: "light", cat: "light", foot: true, move: 2, range: 3, melee: 2, retreat: 2, sword: false, evade: true, blocks: 4 },
	light_slinger: { cn: "轻装投石兵", ab: "LS", color: "light", cat: "light", foot: true, move: 2, range: 3, melee: 2, retreat: 2, sword: false, evade: true, blocks: 4 },
	auxilia: { cn: "辅助步兵", ab: "A", color: "light", cat: "light", foot: true, move: 2, range: 2, fireDice: 2, melee: 3, retreat: 1, sword: true, blocks: 4, move2NoBattle: true },
	warrior: { cn: "勇士", ab: "W", color: "medium", cat: "medium", foot: true, move: 2, melee: 3, retreat: 2, sword: true, blocks: 4, rush: true, fullBonus: true, bonusCC: true },
	medium_infantry: { cn: "中装步兵", ab: "M", color: "medium", cat: "medium", foot: true, move: 1, melee: 4, retreat: 1, sword: true, blocks: 4 },
	heavy_infantry: { cn: "重装步兵", ab: "H", color: "heavy", cat: "heavy", foot: true, move: 1, melee: 5, retreat: 1, sword: true, blocks: 4 },
	sacred_band: { cn: "圣团", ab: "SB", color: "heavy", cat: "heavy", foot: true, move: 1, melee: 5, retreat: 1, sword: true, blocks: 4, helmetHits: true, ignoreFlags: 1 },
	silver_shields: { cn: "银盾兵", ab: "SS", color: "heavy", cat: "heavy", foot: true, move: 1, melee: 5, retreat: 1, sword: true, blocks: 4, helmetHits: true, ignoreFlags: 1 },
	tenth_legion: { cn: "第十军团", ab: "X", color: "heavy", cat: "heavy", foot: true, move: 2, range: 2, melee: 5, retreat: 1, sword: true, blocks: 4 },
	persian_immortals: { cn: "波斯不朽者", ab: "I", color: "heavy", cat: "heavy", foot: true, move: 1, range: 3, melee: 4, retreat: 1, sword: true, blocks: 4 },
	light_cavalry: { cn: "轻装骑兵", ab: "LC", color: "light", cat: "light", mounted: true, move: 4, range: 2, melee: 2, retreat: 4, sword: false, evade: true, retreatBonusVsCE: true, blocks: 3, bonusMove: true },
	light_bow_cavalry: { cn: "轻装弓骑兵", ab: "LBC", color: "light", cat: "light", mounted: true, move: 4, range: 3, melee: 2, retreat: 4, sword: false, evade: true, retreatBonusVsCE: true, blocks: 3, bonusMove: true },
	medium_cavalry: { cn: "中装骑兵", ab: "MC", color: "medium", cat: "medium", mounted: true, move: 3, melee: 3, retreat: 3, sword: true, evade: "footHeavy", retreatBonusVsCE: true, blocks: 3, bonusMove: true },
	heavy_cavalry: { cn: "重装骑兵", ab: "HC", color: "heavy", cat: "heavy", mounted: true, move: 2, melee: 4, retreat: 2, sword: true, evade: "footElephant", retreatBonusVsCE: true, blocks: 3, bonusMove: true },
	camel: { cn: "骆驼骑兵", ab: "C", color: "medium", cat: "medium", mounted: true, move: 3, melee: 3, counterMelee: 2, retreat: 3, sword: true, evade: "footHeavy", blocks: 3, ignoreHitVsCav: 1 },
	light_chariot: { cn: "轻装战车", ab: "LCH", color: "light", cat: "light", mounted: true, move: 3, range: 3, fireDice: 2, melee: 2, retreat: 3, sword: true, ignoreSword: 1, evade: true, retreatBonusVsCE: true, blocks: 2 },
	barbarian_light_chariot: { cn: "蛮族轻战车", ab: "BLC", color: "light", cat: "light", mounted: true, move: 3, melee: 3, retreat: 3, sword: true, ignoreSword: 1, retreatBonusVsCE: true, blocks: 3, weakAt2: true },
	heavy_chariot: { cn: "重装战车", ab: "HCH", color: "heavy", cat: "heavy", mounted: true, move: 2, melee: 4, counterMelee: 3, retreat: 2, sword: true, ignoreSword: 1, evade: "footElephant", retreatBonusVsCE: true, blocks: 2 },
	elephant: { cn: "战象", ab: "E", color: "heavy", cat: "heavy", mounted: true, move: 2, melee: "mirror", retreat: 1, sword: true, blocks: 2, ignoreAllSwords: true, rampage: true, noLeaderBenefit: true },
	light_war_machine: { cn: "轻装战争机械", ab: "LWM", color: "light", cat: "light", move: 1, range: 5, melee: 2, retreat: 1, sword: false, blocks: 2, moveNoBattle: true, evadeRemove: true, noBonusCC: true },
	heavy_war_machine: { cn: "重装战争机械", ab: "HWM", color: "heavy", cat: "heavy", move: 1, range: 6, melee: 2, retreat: 1, sword: false, blocks: 2, moveNoBattle: true, evadeRemove: true, noBonusCC: true },
	companion_cavalry: { cn: "伙伴骑兵", ab: "CC", color: "medium", cat: "medium", mounted: true, move: 3, melee: 3, retreat: 3, sword: true, ignoreSword: 1, ignoreFlags: 1, blocks: 3, bonusMove: true },
	leader: { cn: "指挥官", ab: "Ld", leader: true, move: 3, blocks: 1 },
}
const CAT_CN = { light: "轻装", medium: "中装", heavy: "重装" }

// ============================================================
// 地形表
// ============================================================
const TERRAIN = {
	"forest": { cn: "森林", stop: true, blocksLos: true, meleeTargetCap: 2, rangedTargetCap: 1, noBattleUnless: true },
	"hill": { cn: "丘陵", blocksLos: "hill", hill: true },
	"broken ground": { cn: "碎石地", stopMounted: true, noWarMachine: true, meleeTargetCap: 2, meleeAttackerCap: 2, rangedTargetCap: 2, rangedAttackerCap: 2 },
	"ditch": { cn: "沟渠", stop: true },
	"fortified camp": { cn: "强化营地", blocksLos: true, ignoreSword: 1, ignoreFlag: 1, noMountedBenefit: true },
	"fordable river": { cn: "浅滩", stop: true, meleeTargetCap: 2, meleeAttackerCap: 2, rangedTargetCap: 2, rangedAttackerCap: 1 },
	"fordable river (no reductions)": { cn: "浅滩（无减骰）", stop: true },
	"marsh": { cn: "沼泽", impassable: true },
	"river": { cn: "河流", impassable: true },
	"seacoast": { cn: "海岸", impassable: true },
	"lake": { cn: "湖泊", impassable: true },
	"impassable hill": { cn: "不可通行丘陵", impassable: true, blocksLos: "hill" },
	"steep hill": { cn: "陡峭丘陵", hill: true, steep: true, blocksLos: "hill" },
	"open terrain": { cn: "开阔地" },
}
const TERRAIN_DESC = {
	"forest": "进入后停止；进入当回合不能攻击（轻装步兵/轻弓/投石/辅助/勇士除外）；在森林近战≤2骰；射击森林内目标≤1骰；阻挡视线。",
	"hill": "攻击丘陵上的目标≤2骰；丘陵上的步兵攻低处或丘陵≤3骰，坐骑≤2骰；阻挡视线（双方都在丘陵时不挡）。",
	"broken ground": "坐骑进入后停止；战争机械不能进入；在碎石地近战≤2骰、射击≤2骰；不挡视线。",
	"ditch": "进入后停止；无其他战斗限制；不挡视线。",
	"fortified camp": "防守方近战忽略1剑1旗，射击忽略1旗；坐骑不享受；阻挡视线；进入可占领（按剧本）。",
	"fordable river": "进入后停止；可正常战斗；浅滩内近战≤2骰、射击≤1骰；不挡视线。",
	"fordable river (no reductions)": "进入后停止；不减少战斗骰；不挡视线。",
	"marsh": "不可通行。",
	"river": "不可通行（浅滩除外）。",
	"seacoast": "不可通行；不阻挡视线。",
	"lake": "不可通行。",
	"impassable hill": "不可通行；阻挡视线。",
	"steep hill": "从低处进入必须停止且当回合不能战斗；丘陵战斗骰上限见剧本特殊规则。",
	"open terrain": "无地形效果。",
}
for (const k in TERRAIN_DESC) if (TERRAIN[k]) TERRAIN[k].desc = TERRAIN_DESC[k]

function tileOf(hex) { return game.tiles[hex] || null }
function terrainInfo(hex) {
	const t = tileOf(hex)
	return (t && TERRAIN[t]) || null
}
function isImpassable(hex, unit) {
	const ti = terrainInfo(hex)
	if (!ti) return false
	if (ti.impassable) return true
	if (unit && ti.noWarMachine && /war_machine/.test(unit.type)) return true
	return false
}
function isStopTerrain(hex, unit) {
	const ti = terrainInfo(hex)
	if (!ti) return false
	if (ti.stop) return true
	if (ti.steep && game.scenario === "Cefn Carnedd - 51 AD") return true
	if (ti.stopMounted && unit && UNIT_TYPES[unit.type].mounted) return true
	return false
}
function blocksLos(hex) {
	const ti = terrainInfo(hex)
	if (!ti) return false
	return !!ti.blocksLos
}
function onHill(hex) {
	const ti = terrainInfo(hex)
	return !!(ti && ti.hill)
}
// 壁垒：返回该格所属的 rampart 保护边
function rampartsProtecting(hex) {
	return (game.ramparts || []).filter(rp => rp.protect.includes(hex))
}
function hasRampartProtection(defHex, attHex, defUnit) {
	if (defUnit && UNIT_TYPES[defUnit.type].mounted) return false
	for (const rp of rampartsProtecting(defHex)) {
		// 从另一个受保护格攻击 = 沿墙内侧，不享受保护
		if (rp.protect.includes(attHex)) continue
		return true
	}
	return false
}

// ============================================================
// 脚本/索引
// ============================================================
const SCENARIO_GROUPS = (() => {
	try { return JSON.parse(fs.readFileSync(path.join(EXTRACTED, "scenario-groups.json"), "utf8")) } catch (e) { return { groups: {}, dirByDisplay: {} } }
})()
exports.scenarios = SCENARIO_GROUPS.groups
exports.default_scenario = Object.values(SCENARIO_GROUPS.groups)[0]?.[0] || "The Battle of Akragas - 406 BC"
exports.roles = ["Side 1", "Side 2"]

function scenarioToDir(name) {
	const d = SCENARIO_GROUPS.dirByDisplay[name]
	if (d) return d
	if (/^\d+$/.test(String(name))) return String(name).padStart(2, "0")
	return null
}

// ============================================================
// 开局
// ============================================================
exports.setup = function (seed, scenario, options) {
	game = null
	seedRng(seed)
	const dir = scenarioToDir(scenario)
	if (!dir) throw new Error("未知剧本: " + scenario)
	const map = JSON.parse(fs.readFileSync(path.join(EXTRACTED, dir, "map.json"), "utf8"))

	const units = []
	let uid = 0
	for (const u of map.units) {
		const id = "u" + (++uid)
		const [r, c] = u.hex.split(",").map(Number)
		if (u.leader) {
			units.push({
				id, side: u.side, type: "leader", leader: true, name: u.leader, hex: u.hex, row: r, col: c,
				blocks: 1, maxBlocks: 1, attachedTo: null, moved: false, activated: false,
			})
		} else {
			const ut = UNIT_TYPES[u.type]
			if (!ut) throw new Error("未知单位类型 " + u.type)
			units.push({
				id, side: u.side, type: u.type, name: ut.cn, hex: u.hex, row: r, col: c,
				blocks: u.blocks, maxBlocks: u.blocks,
				attachedLeader: null, moved: false, reallyMoved: false, activated: false, attacked: false, fired: 0,
				evaded: false, charged: false,
			})
		}
	}
	// 同格指挥官 → 自动附属（每格最多1名指挥官）
	const byHex = {}
	for (const u of units) if (u.hex) (byHex[u.hex] = byHex[u.hex] || []).push(u)
	for (const h in byHex) {
		const list = byHex[h]
		const leader = list.find(x => x.leader)
		const unit = list.find(x => !x.leader)
		if (leader && unit) { unit.attachedLeader = leader.id; leader.attachedTo = unit.id; leader.hex = unit.hex; leader.row = unit.row; leader.col = unit.col }
		if (list.filter(x => x.leader).length > 1) {
			// 多个指挥官同格：仅保留第一个附属，其余向相邻空格散开
			const extras = list.filter(x => x.leader).slice(1)
			for (const ex of extras) {
				const [r, c] = ex.hex.split(",").map(Number)
				for (const [nr, nc] of hexNeighbors(r, c)) {
					const hh = nr + "," + nc
					if (!units.some(x => x.hex === hh)) { ex.hex = hh; ex.row = nr; ex.col = nc; break }
				}
			}
		}
	}

	const tiles = {}
	for (const t of map.tiles) tiles[t.hex] = t.terrain

	const deck = buildDeck()
	for (let i = deck.length - 1; i > 0; i--) {
		const j = Math.floor(rng() * (i + 1));
		[deck[i], deck[j]] = [deck[j], deck[i]]
	}

	game = {
		seed, rngState: _rngState, dir, scenario: map.name, group: map.group,
		sides: map.sides, first: map.first || 1, active: "Side " + (map.first || 1), turnSide: map.first || 1, turn: 1,
		state: "play_card", log: [], undo: [], rolledSinceSnapshot: false,
		units, tiles, ramparts: map.edges || [], mapInfo: map,
		deck, discard: [], hands: { 1: [], 2: [] },
		handLimit: { 1: map.sides[1].hand || 5, 2: map.sides[2].hand || 5 },
		banners: { 1: 0, 2: 0 },
		bannerTarget: { 1: map.sides[1].banners || 5, 2: map.sides[2].banners || 5 },
		card: null, cardInfo: null, cardUsed: false, lastCardInfo: null,
		activated: [], candidates: [], activationsLeft: 0, zoneLimits: null, zoneUsed: null,
		currentMoving: null, currentReach: null, currentMaxMove: null,
		currentAttacker: null, currentTargets: null, currentAttackMode: null,
		pendingEvade: null, pendingFirstStrike: null, pendingAdvance: null, pendingBonus: null,
		pendingLeaderLoss: null, pendingBattle: null, combatChain: [], lastCombat: null,
		flags: { 1: {}, 2: {} }, objectives: {}, cardFx: {},
		garrisonSeq: 0,
	}
	for (const s of SIDES) for (let i = 0; i < game.handLimit[s]; i++) game.hands[s].push(game.deck.pop())
	// 剧本初始化钩子
	const H = (SCENARIO_HOOKS[map.name] || {})
	if (H.setup) H.setup(game, map)
	log("游戏开始：" + map.name + "　" + sideArmy(map.first) + " 先手")
	log("手牌：Side 1 " + game.handLimit[1] + " 张 / Side 2 " + game.handLimit[2] + " 张；胜利旗帜：" +
		game.bannerTarget[1] + "（" + map.sides[1].army + "） / " + game.bannerTarget[2] + "（" + map.sides[2].army + "）")
	if (map.rules) log("特殊规则：" + map.rules)
	if (H.onTurnStart) H.onTurnStart(game, activeSide())
	logTurn()
	return game
}

function sideArmy(side) { return game.sides[side].army || SIDE_NAME[side] }
function activeSide() { return turnSideNum() }
function turnSideNum() {
	if (game.turnSide === 1 || game.turnSide === 2) return game.turnSide
	// 兼容旧存档：响应阶段 active 已临时切换给防御方，回合方需反推
	if (game.pendingEvade) return game.pendingEvade.defSide === 1 ? 2 : 1
	if (game.pendingFirstStrike) return game.pendingFirstStrike.defSide === 1 ? 2 : 1
	return game.active === "Side 2" ? 2 : 1
}

// ============================================================
// 常用工具
// ============================================================
function log(s) {
	if (!game) return
	game.log.push("T" + game.turn + " " + s)
	if (game.log.length > 4000) game.log.splice(0, 1000)
}
function logTurn() {
	log("━━ 第 " + game.turn + " 回合 · " + sideArmy(activeSide()) + " ━━")
}
function findUnit(id) { return game.units.find(u => u.id === id) }
function unitsAt(hex) { return game.units.filter(u => u.hex === hex) }
function unitAt(hex) { return game.units.find(u => u.hex === hex && !u.leader) || null }
function leaderAt(hex) { return game.units.find(u => u.hex === hex && u.leader) || null }
function attachedLeader(unit) {
	if (!unit || unit.leader || !unit.attachedLeader) return null
	const l = findUnit(unit.attachedLeader)
	return l && l.hex && l.hex === unit.hex ? l : null
}
function unitName(u) {
	if (!u) return "?"
	if (u.leader) return u.name
	return UNIT_TYPES[u.type].cn
}
function sideCn(side) { return sideArmy(side) }

function canStackEnter(mover, hex) {
	const list = unitsAt(hex)
	if (!list.length) return true
	// 只能进入"单独的己方指挥官"格（进入后停止）；步兵/骑兵不可进入任何部队格
	if (mover.leader) {
		// 指挥官可穿过友军，但不能停在有指挥官或敌军格；战象不能接收指挥官
		if (list.some(x => x.leader)) return false
		if (list.some(x => x.type === "elephant")) return false
		if (list.some(x => x.side !== mover.side)) return false
		return true
	}
	if (list.some(x => x.side !== mover.side)) return false
	if (mover.type === "elephant" && list.some(x => x.leader)) return false
	if (list.some(x => !x.leader)) return false
	return true
}

// ============================================================
// 移动
// ============================================================
function baseMove(u) {
	if (u.leader) return 3
	return UNIT_TYPES[u.type].move
}
function cardAllowsPassThrough(u) {
	if (!u || u.leader) return false
	const ci = game.cardInfo
	if (!ci) return false
	if (ci.type === "leadership" && u.attachedLeader) return false
	if (ci.type === "order_type" && ci.zone === "light" && UNIT_TYPES[u.type].foot && UNIT_TYPES[u.type].cat === "light") return true
	if (ci.type === "move_fire_move") return !!UNIT_TYPES[u.type].foot
	return false
}
function unitMaxMove(u) {
	let m = baseMove(u)
	const ci = game.cardInfo
	if (!ci) return m
	if (ci.type === "double_time") {
		if (u.leader) return m
		const t = UNIT_TYPES[u.type]
		if (t.foot) {
			m = 2
			if (u.type === "warrior") m = 3
		}
	}
	if (ci.type === "line_command") m = Math.min(m, 1)
	if (ci.type === "mounted_charge") {
		if (UNIT_TYPES[u.type].mounted && (u.type === "heavy_cavalry" || u.type === "heavy_chariot" || u.type === "elephant")) m = 3
	}
	if (game.cardFx && game.cardFx.moveBonus) m += game.cardFx.moveBonus
	return m
}
function reachableHexes(u, maxMove) {
	const out = {}
	const passThrough = cardAllowsPassThrough(u)
	const visited = { [u.hex]: 0 }
	let frontier = [u.hex]
	const exitRow = u.side === 1 ? 0 : 8
	if (u.row === exitRow && scenarioExitAllowed(u)) out["exit"] = 1
	for (let d = 1; d <= maxMove; d++) {
		const next = []
		for (const hex of frontier) {
			const [r, c] = hex.split(",").map(Number)
			for (const [nr, nc] of hexNeighbors(r, c)) {
				const nh = nr + "," + nc
				if (visited[nh] !== undefined) continue
				if (isImpassable(nh, u)) continue
				const occ = unitsAt(nh)
				if (occ.length) {
					if (occ.some(x => x.side !== u.side)) continue
					if (u.leader) {
						// 指挥官可穿过友军/友方指挥官格，但只能停在"没有指挥官"的友军格
						if (occ.some(x => x.leader)) {
							visited[nh] = d
							if (!isStopTerrain(nh, u)) next.push(nh)
							continue
						}
						visited[nh] = d
						out[nh] = d
						continue
					}
					// 只有指挥官的格：任何部队可停下合并（战象/已有附属指挥官除外）
					if (occ.every(x => x.leader)) {
						if (u.attachedLeader || u.type === "elephant") continue
						visited[nh] = d
						out[nh] = d
						if (passThrough && !isStopTerrain(nh, u)) next.push(nh)
						continue
					}
					// 友军部队格：仅轻装部队在特定卡下可穿过
					if (!passThrough) continue
					visited[nh] = d
					if (!isStopTerrain(nh, u)) next.push(nh)
					continue
				}
				visited[nh] = d
				out[nh] = d
				if (isStopTerrain(nh, u)) continue
				next.push(nh)
			}
		}
		frontier = next
	}
	// 勇士突袭：移动 2 格（或快步行进 3 格）必须结束在与敌人相邻的格
	if (u.type === "warrior" && !u.leader && maxMove >= 2) {
		for (const h in out) {
			if (h === "exit" || out[h] < 2) continue
			const [r, c] = h.split(",").map(Number)
			const nearEnemy = hexNeighbors(r, c).some(([nr, nc]) => unitsAt(nr + "," + nc).some(x => x.side !== u.side))
			if (!nearEnemy) delete out[h]
		}
	}
	return out
}
function scenarioExitAllowed(u) {
	const H = SCENARIO_HOOKS[game.scenario] || {}
	return !!(H.exitAllowed && H.exitAllowed(game, u))
}
function canBattleAfterMove(u, dist) {
	const t = UNIT_TYPES[u.type]
	if (u.leader) return false
	if (game.scenario === "Cefn Carnedd - 51 AD" && u.moved && terrainInfo(u.hex) && terrainInfo(u.hex).steep) return false
	// 进入森林当回合不能攻击（轻步兵/投石/轻弓/辅助/勇士除外）
	if (u.moved && terrainInfo(u.hex) && terrainInfo(u.hex).noBattleUnless && !["light_infantry", "light_slinger", "light_bow", "auxilia", "warrior"].includes(u.type)) return false
	if (game.cardInfo && game.cardInfo.type === "double_time" && t.foot) return true   // 快步行进：步行部队移2仍可近战
	if (t.moveNoBattle && dist > 0) return false
	if (t.move2NoBattle && dist >= 2) return false
	return true
}

// ============================================================
// 攻击目标
// ============================================================
function effectiveRange(u) {
	const t = UNIT_TYPES[u.type]
	let r = t.range || 0
	// Marius Legions：罗马中装步兵可投掷（射程2）
	if (game.marius && u.side === 2 && u.type === "medium_infantry") r = 2
	return r
}
function canAttack(u) {
	if (!u || !u.hex || u.leader || u.attacked) return false
	if (u.moved && !canBattleAfterMove(u, u.movedDist || 1)) return false
	if (game.cardInfo && game.cardInfo.type === "darken" && !effectiveRange(u) && !game.cardFx.fallback) return false
	if (game.cardInfo && game.cardInfo.type === "clash" && u.moved) return false
	return true
}
function hasAdjacentEnemy(u) {
	const [r, c] = u.hex.split(",").map(Number)
	return hexNeighbors(r, c).some(([nr, nc]) => {
		const list = unitsAt(nr + "," + nc)
		return list.some(x => x.side !== u.side)
	})
}
function attackTargets(u, mode) {
	const out = []
	if (!canAttack(u)) return out
	const t = UNIT_TYPES[u.type]
	const adjacentEnemy = hasAdjacentEnemy(u)
	const noFire = !!(game.cardFx && game.cardFx.noFire)
	const canFire = !noFire && !adjacentEnemy
	for (const v of game.units) {
		if (!v.hex || v.side === u.side) continue
		const dist = hexDistance(u.hex, v.hex)
		if (v.leader) {
			// 与部队同格的领袖不是独立目标（由部队承受攻击）
			if (game.units.some(x => x.hex === v.hex && x.side === v.side && !x.leader)) continue
			if (dist === 1 && (!mode || mode === "melee") && canBattleAfterMove(u, u.movedDist || 1) && !(game.cardInfo && game.cardInfo.type === "move_fire_move")) out.push({ unit: v, hex: v.hex, melee: true })
			if (canFire && effectiveRange(u) && dist >= 2 && dist <= effectiveRange(u) && (!mode || mode === "fire") && hasLineOfSight(u.hex, v.hex)) out.push({ unit: v, hex: v.hex, melee: false })
			continue
		}
		if (dist === 1) {
			if ((!mode || mode === "melee") && canBattleAfterMove(u, u.movedDist || 1) && !(game.cardInfo && game.cardInfo.type === "move_fire_move")) out.push({ unit: v, hex: v.hex, melee: true })
			continue
		}
		if ((!mode || mode === "fire") && canFire && effectiveRange(u) && dist >= 2 && dist <= effectiveRange(u) && hasLineOfSight(u.hex, v.hex)) {
			out.push({ unit: v, hex: v.hex, melee: false })
		}
	}
	return out
}

// 视线：采样中心连线；单位/指挥官与阻挡地形阻挡（起点/终点格地形不计）
function hasLineOfSight(fromHex, toHex) {
	const a = hexXY(fromHex), b = hexXY(toHex)
	const dist = hexDistance(fromHex, toHex)
	if (dist <= 1) return true
	const steps = Math.max(12, dist * 8)
	let prev = null
	for (let i = 1; i < steps; i++) {
		const t = i / steps
		const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t
		const h = pixelToHex(x, y)
		if (!h || h === fromHex || h === toHex || h === prev) { prev = h; continue }
		prev = h
		if (unitsAt(h).length) return false
		if (blocksLos(h)) {
			// 双方都在丘陵：丘陵不阻挡（其他地形仍阻挡）
			const bothHill = onHill(fromHex) && onHill(toHex)
			const ti = terrainInfo(h)
			if (bothHill && ti && ti.blocksLos === "hill") continue
			return false
		}
	}
	return true
}

// ============================================================
// 战斗
// ============================================================
function unitDice(u, def, ranged) {
	const t = UNIT_TYPES[u.type]
	if (ranged) {
		if (!effectiveRange(u)) return 0
		if (t.moveNoBattle && u.reallyMoved) return 0
		if (t.move2NoBattle && u.reallyMoved && (u.movedDist || 0) >= 2) return 0
		let d = t.fireDice || (u.reallyMoved ? 1 : 2)
		return d
	}
	if (u.type === "elephant") {
		// 战象：按防守方进攻骰（特例 3 / 指挥官 1）
		if (!def || def.leader) return 1
		const dt = UNIT_TYPES[def.type]
		if (!dt) return 3
		if (["elephant", "camel", "warrior", "heavy_chariot"].includes(def.type)) return 3
		return dt.melee === "mirror" ? 3 : (dt.melee || 0)
	}
	let d = t.melee || 0
	if (u.type === "warrior" && u.blocks === u.maxBlocks) d += 1
	if (u.type === "barbarian_light_chariot" && u.blocks <= 2) d = 2
	return d
}
function combatDice(att, def, ranged, isCounter, noCardBonus) {
	let d = unitDice(att, def, ranged)
	if (isCounter) {
		const t = UNIT_TYPES[att.type]
		if (t.counterMelee) d = Math.min(d, t.counterMelee)
		if (att.type === "barbarian_light_chariot" && att.blocks <= 2) d = 2
	}
	// 领袖加成骰（Alexander 等剧本设为 1）
	const ldr = attachedLeader(att)
	if (ldr && !ranged && !UNIT_TYPES[att.type].noLeaderBenefit) d += ldr.bonusDice || 0
	// 地形骰上限（目标格 / 攻击方格）——地形限制作用于基础骰，指挥卡加骰不受影响
	const dt = def.leader ? null : terrainInfo(def.hex), at = terrainInfo(att.hex)
	if (dt) {
		const cap = ranged ? dt.rangedTargetCap : dt.meleeTargetCap
		if (cap !== undefined) d = Math.min(d, cap)
	}
	if (at) {
		const cap = ranged ? at.rangedAttackerCap : at.meleeAttackerCap
		if (cap !== undefined) d = Math.min(d, cap)
	}
	if (!def.leader && onHill(def.hex)) {
		if (ranged) d = Math.min(d, 2)
		else if (!onHill(att.hex)) d = Math.min(d, 2)
	}
	if (onHill(att.hex)) {
		const mounted = UNIT_TYPES[att.type].mounted
		if (mounted) d = Math.min(d, 2)
		else if (UNIT_TYPES[att.type].foot) d = Math.min(d, 3)
	}
	// Cefn Carnedd 陡丘：上坡1骰 / 下坡2骰 / 丘对丘3骰
	if (game.scenario === "Cefn Carnedd - 51 AD" && !ranged && !def.leader) {
		const dh = onHill(def.hex), ah = onHill(att.hex)
		if (dh && !ah) d = Math.min(d, 1)
		else if (!dh && ah) d = Math.min(d, 2)
		else if (dh && ah) d = Math.min(d, 3)
	}
	// 卡牌加成：不受地形上限影响（规则书"命令卡所增加的掷骰数量不受影响"）
	if (game.cardFx && !isCounter && !noCardBonus) {
		if (ranged) d += game.cardFx.rangedBonus || 0
		else d += game.cardFx.meleeBonus || 0
	}
	return Math.max(0, d)
}
function ignoreFlagsFor(def, att) {
	let n = 0
	const t = UNIT_TYPES[def.type]
	if (t.ignoreFlags) n += t.ignoreFlags
	const ldr = attachedLeader(def)
	if (ldr && !t.noLeaderBenefit) n += 1
	// 两名相邻友军/单独指挥官（每格只算一次）；战象不能接收支援
	if (def.type !== "elephant") {
		const [r, c] = def.hex.split(",").map(Number)
		const sup = hexNeighbors(r, c).filter(([nr, nc]) => {
			const list = unitsAt(nr + "," + nc)
			return list.some(x => x.side === def.side && !x.leader)
		}).length
		if (sup >= 2) n += 1
	}
	// 地形
	const ti = terrainInfo(def.hex)
	if (ti && ti.ignoreFlag && !(t.mounted && ti.noMountedBenefit)) n += 1
	if (hasRampartProtection(def.hex, att.hex, def)) n += 1
	// 满编勇士可忽视 1 旗
	if (def.type === "warrior" && def.blocks === def.maxBlocks) n += 1
	// Heraclea：罗马步兵对大象不能忽视任何旗帜
	if (game.scenario === "Heraclea - 280 BC" && att.type === "elephant" && def.side === 2 && t.foot) n = 0
	return n
}
function ignoreSwordsFor(def, att) {
	const t = UNIT_TYPES[def.type]
	let n = 0
	if (t.ignoreAllSwords) return 99
	if (t.ignoreSword) n += t.ignoreSword
	const ti = terrainInfo(def.hex)
	if (ti && ti.ignoreSword && !(UNIT_TYPES[def.type].mounted && ti.noMountedBenefit)) n += 1
	if (hasRampartProtection(def.hex, att.hex, def)) n += 1
	return n
}

function resolveBattle(att, def, ranged, opts) {
	opts = opts || {}
	const defHex0 = def.hex
	const isCounter = !!opts.isCounter
	const tag = opts.tag || (isCounter ? "反击" : ranged ? "射击" : "近战")
	const diceN = opts.diceN !== undefined ? opts.diceN : combatDice(att, def, ranged, isCounter, !!opts.noCardBonus)
	const dice = rollDice(diceN)
	// 战象近战：每颗剑除命中外再掷 1 骰（可连锁），上限防死循环
	if (!ranged && att.type === "elephant") {
		let guard = 0
		for (let i = 0; i < dice.length && guard < 50; i++) {
			if (dice[i] === "sword") { dice.push(rollDice(1)[0]); guard++ }
		}
	}
	game.lastCombat = { tag, att: att.id, def: def.id, attName: unitName(att), defName: unitName(def), attSide: att.side, defSide: def.side, diceN, dice, isMelee: !ranged, hits: 0, flags: 0, killed: false, defHex0 }
	game.combatChain.push(game.lastCombat)
	const attT = UNIT_TYPES[att.type]
	const defT = UNIT_TYPES[def.type]
	const defColor = defT.color
	// 回避中的单位：只有其本色符号命中
	const onlyColor = !!opts.onlyColor
	let hits = 0, flags = 0, helmetTotal = 0, helmetHits = 0, swordHits = 0, blueHits = 0, heavyHits = 0
	const adjLeader = adjacentLeaderOf(att)
	const satrapAdj = adjLeader && game.scenario === "Granicus - 334 BC" &&
		["Mithridates", "Rhoesaces", "Spithridates"].includes(adjLeader.name)
	const leaderAura = !ranged && (!!attachedLeader(att) || (adjLeader && !satrapAdj)) && !attT.noLeaderBenefit
	for (const d of dice) {
		if (d === "flag") { if (!onlyColor) flags++; continue }
		if (d === "leader") {
			if (!onlyColor) {
				helmetTotal++
				// 附属/相邻指挥官的每个头盔符号 = 1 次命中（规则书）
				if (leaderAura || attT.helmetHits) { hits++; helmetHits++ }
			}
			continue
		}
		if (d === "sword") {
			if (onlyColor) continue
			if (!ranged && attT.sword) { hits++; swordHits++ }
			continue
		}
		if (d === defColor) { hits++; if (d === "medium") blueHits++; if (d === "heavy") heavyHits++ }
	}
	// 防守方忽略命中（只减免对应的剑/蓝命中，不能抵消本色命中）
	if (defT.ignoreAllSwords) { const n = Math.min(swordHits, hits); hits -= n }
	else {
		const ig = ignoreSwordsFor(def, att)
		if (ig > 0) hits -= Math.min(ig, swordHits)
	}
	const cavOrChariot = attT.mounted && att.type !== "elephant"
	if (defT.ignoreHitVsCav && cavOrChariot && !ranged) hits -= Math.min(1, hits)
	if (def.type === "elephant" && cavOrChariot && !ranged) {
		hits -= Math.min(1, hits)
		flags = Math.max(0, flags - 1)
	}
	// 领袖/单独指挥官
	if (def.leader) {
		if (helmetTotal > 0) {
			killLeader(def, att.side)
			game.lastCombat.hits = 0; game.lastCombat.flags = 0
			log("⚔ " + unitName(att) + " 攻击 " + def.name + "（" + diceN + "骰：" + diceCn(dice) + "）：指挥官阵亡！")
			return { killed: true, leaderKilled: true, defHex0 }
		}
		leaderEvade(def)
		log("⚔ " + unitName(att) + " 攻击 " + def.name + "（" + diceN + "骰：" + diceCn(dice) + "）：未命中，指挥官回避")
		return { survived: true, leaderEvaded: true, defHex0 }
	}
	game.lastCombat.hits = hits
	game.lastCombat.flags = flags
	game.lastCombat.leaderHits = helmetHits
	// 命中结算
	if (hits > 0) {
		def.blocks -= hits
		log("⚔ " + unitName(att) + " 对 " + unitName(def) + "（" + tag + " " + diceN + "骰：" + diceCn(dice) + "）" +
			"：" + hits + " 命中" + (flags ? "，" + flags + " 旗" : ""))
		const ldr = attachedLeader(def)
		if (def.blocks <= 0) {
			killUnit(def, att.side)   // 内部做 1 骰领袖负伤检定
			game.lastCombat.killed = true
			return { killed: true, defHex0 }
		}
		if (ldr) leaderCasualtyCheck(ldr, false)
	} else if (flags) {
		log("⚔ " + unitName(att) + " 对 " + unitName(def) + "（" + tag + " " + diceN + "骰：" + diceCn(dice) + "）" +
			(flags ? "：" + flags + " 旗" : ""))
	}
	// 旗帜 → 撤退（射击与近战都按旗撤退）
	let retreatSteps = 0
	if (flags > 0) {
		const ig = Math.min(flags, ignoreFlagsFor(def, att))
		const use = flags - ig
		if (use > 0) {
			const per = defT.retreat || 1
			retreatSteps = use * per
			if (defT.retreatBonusVsCE && (att.type === "elephant" || att.type === "camel")) retreatSteps += use
			retreatUnit(def, retreatSteps, att)
		}
	}
	return { hits, flags, killed: false, retreated: retreatSteps > 0, defHex0 }
}

function countSwords(dice) { return dice.filter(d => d === "sword").length }
function diceCn(dice) { return dice.map(d => DIE_CN[d]).join("") }
function adjacentLeaderOf(u) {
	const [r, c] = u.hex.split(",").map(Number)
	return hexNeighbors(r, c).some(([nr, nc]) => unitsAt(nr + "," + nc).some(x => x.leader && x.side === u.side))
}

function killUnit(u, creditSide) {
	if (!u || !u.hex) return
	u.hex = null
	u.attachedLeader = null
	if (creditSide) awardBanner(creditSide, 1, "消灭 " + unitName(u))
	const ldr = game.units.find(x => x.leader && x.attachedTo === u.id)
	if (ldr) {
		ldr.attachedTo = null
		leaderCasualtyCheck(ldr, true)
	}
}
function killLeader(ldr, creditSide) {
	if (!ldr || !ldr.hex) return
	ldr.hex = null
	if (ldr.attachedTo) {
		const u = findUnit(ldr.attachedTo)
		if (u) u.attachedLeader = null
		ldr.attachedTo = null
	}
	awardBanner(creditSide, 1, "消灭指挥官 " + ldr.name)
	// 领袖阵亡：该方手牌上限 -1，超限随机弃 1 张
	if (game.handLimit[ldr.side] > 1) game.handLimit[ldr.side]--
	while (game.hands[ldr.side].length > game.handLimit[ldr.side] && game.hands[ldr.side].length) {
		const idx = Math.floor(rng() * game.hands[ldr.side].length)
		const c = game.hands[ldr.side].splice(idx, 1)[0]
		game.discard.push(c)
		log("　" + sideArmy(ldr.side) + " 手牌上限降至 " + game.handLimit[ldr.side] + "，弃置一张指挥卡")
	}
	const H = SCENARIO_HOOKS[game.scenario] || {}
	if (H.onLeaderKilled) H.onLeaderKilled(game, ldr, creditSide)
}
function leaderCasualtyCheck(ldr, unitDestroyed) {
	if (!ldr || !ldr.hex) return
	const n = unitDestroyed ? 1 : 2
	const dice = rollDice(n)
	const hit = dice.every(d => d === "leader")
	log("　" + ldr.name + " 负伤检定（" + n + "骰：" + diceCn(dice) + "）" + (hit ? "：阵亡！" : "：存活"))
	if (hit) killLeader(ldr, ldr.side === 1 ? 2 : 1)
	else leaderEvade(ldr)
}
function leaderEvade(ldr) {
	if (!ldr || !ldr.hex) return
	// 离开原附属部队
	if (ldr.attachedTo) {
		const old = findUnit(ldr.attachedTo)
		if (old && old.attachedLeader === ldr.id) old.attachedLeader = null
		ldr.attachedTo = null
	}
	const dir = ldr.side === 1 ? 1 : -1   // Side1 底线 row8 → 撤退向 row+1？下方为敌方，实际向己方底线 row8：Side1 向 row 增大；Side2 向 row 减小
	const target = bestRetreatHex(ldr, 3, dir)
	if (target) {
		ldr.hex = target
		const [r, c] = target.split(",").map(Number)
		ldr.row = r; ldr.col = c
		log("　" + ldr.name + " 回避到 " + target)
		const u = unitAt(target)
		if (u) { u.attachedLeader = ldr.id; ldr.attachedTo = u.id }
	} else {
		killLeader(ldr, ldr.side === 1 ? 2 : 1)
	}
}
function bestRetreatHex(u, steps, dir) {
	let cur = u.hex
	for (let i = 0; i < steps; i++) {
		const [r, c] = cur.split(",").map(Number)
		let best = null, bestScore = -1e9
		for (const [nr, nc] of hexNeighbors(r, c)) {
			const h = nr + "," + nc
			if (isImpassable(h, u)) continue
			const list = unitsAt(h)
			if (list.some(x => x.side !== u.side)) continue
			if (u.leader) { if (list.some(x => x.leader)) continue }
			else if (list.some(x => !x.leader)) continue
			const score = (nr - r) * dir * 10 - Math.abs(nc - c)
			if (score > bestScore) { bestScore = score; best = h }
		}
		if (!best) break
		cur = best
	}
	return cur !== u.hex ? cur : null
}

function retreatUnit(u, steps, att) {
	if (!u || !u.hex) return
	// Silarus：奴隶部队在最后一排被逼撤退 → 直接消灭
	if (game.scenario === "Silarus - 71 BC" && u.side === 1 && u.row === 8) {
		log("　" + unitName(u) + " 在最后一排被迫撤退 → 整支部队被消灭")
		killUnit(u, att ? att.side : null)
		return
	}
	// 战象暴走：撤退移动前先对相邻所有棋子各掷 2 骰
	if (u.type === "elephant" && steps > 0) elephantRampage(u)
	const t = UNIT_TYPES[u.type]
	const dir = u.side === 1 ? 1 : -1   // Side1 向 row 增大（row8 底线），Side2 向 row 减小（row0）
	let moved = 0
	let cur = u.hex
	let elephantBlocked = false
	// 可停在"单独的己方指挥官"格
	for (let i = 0; i < steps; i++) {
		const [r, c] = cur.split(",").map(Number)
		const cands = hexNeighbors(r, c)
			.map(([nr, nc]) => nr + "," + nc)
			.filter(h => !isImpassable(h, u))
			.filter(h => (h.split(",")[0] - r) * dir > 0)
			.filter(h => {
				const list = unitsAt(h)
				// 战象：任何部队/单独指挥官占格都会阻挡撤退（规则特例）
				if (u.type === "elephant" && list.length) return false
				if (list.some(x => x.side !== u.side)) return false
				if (u.leader) return !list.some(x => x.leader)
				if (u.attachedLeader && list.some(x => x.leader)) return false
				return !list.some(x => !x.leader)
			})
		// 优先向底线
		cands.sort((a, b) => (b.split(",")[0] - a.split(",")[0]) * dir)
		if (!cands.length) {
			// 战象：撤退路径被部队/单独指挥官占据 → 不后退、不损失木块，阻挡者各损失 1
			if (u.type === "elephant") {
				const rear = hexNeighbors(r, c)
					.map(([nr, nc]) => nr + "," + nc)
					.filter(h => !isImpassable(h, u))
					.filter(h => (h.split(",")[0] - r) * dir > 0)
				const blocked = rear.filter(h => unitsAt(h).length)
				if (blocked.length) {
					log("　战象撤退路径被阻挡：不后退；阻挡者各损失 1 点兵力")
					for (const bh of blocked) for (const v of unitsAt(bh)) {
						if (v.leader) { log("　　" + v.name + " 被践踏，阵亡"); killLeader(v, att ? att.side : null) }
						else {
							v.blocks -= 1
							log("　　" + unitName(v) + " 损失 1 点兵力（剩 " + Math.max(0, v.blocks) + "）")
							if (v.blocks <= 0) killUnit(v, att ? att.side : null)
						}
					}
					elephantBlocked = true
				}
			}
			break
		}
		cur = cands[0]
		moved++
		if (!u.leader) {
			const loneLeader = unitsAt(cur).find(x => x.leader && x.side === u.side)
			if (!u.attachedLeader && loneLeader && unitsAt(cur).filter(x => !x.leader).length === 0) break
		}
	}
	u.hex = cur
	const [nr, nc] = cur.split(",").map(Number)
	u.row = nr; u.col = nc
	if (u.leader) {
		const unit = unitAt(cur)
		if (unit) { unit.attachedLeader = u.id; u.attachedTo = unit.id }
	}
	if (elephantBlocked) {
		// 战象不因阻挡损失兵力
	} else if (moved < steps) {
		const loss = steps - moved
		u.blocks -= loss
		log("　" + unitName(u) + " 撤退受阻（退 " + moved + "/" + steps + " 格），损失 " + loss + " 点兵力（剩 " + Math.max(0, u.blocks) + "）")
		if (u.blocks <= 0) {
			killUnit(u, att ? att.side : null)
			return
		}
		// 战象被阻挡：不后退但阻挡者各损失1
	} else if (moved > 0) {
		log("　" + unitName(u) + " 撤退 " + moved + " 格 → " + cur)
	}
	if (u.attachedLeader) {
		const ldr = findUnit(u.attachedLeader)
		if (ldr && ldr.hex !== u.hex) { ldr.hex = u.hex; ldr.row = u.row; ldr.col = u.col }
	} else if (!u.leader) {
		// 撤退进入单独指挥官格：立即合并
		const lone = unitsAt(u.hex).find(x => x.leader && x.side === u.side)
		if (lone) { u.attachedLeader = lone.id; lone.attachedTo = u.id }
	}
}
function elephantRampage(u) {
	const [r, c] = u.hex.split(",").map(Number)
	log("　" + unitName(u) + " 暴走检定：")
	for (const [nr, nc] of hexNeighbors(r, c)) {
		const h = nr + "," + nc
		const list = unitsAt(h)
		for (const v of list) {
			// 与部队同格的附属领袖不单独承受暴走攻击
			if (v.leader && list.some(x => !x.leader && x.side === v.side)) continue
			const dice = rollDice(2)
			const vt = v.leader ? null : UNIT_TYPES[v.type]
			const symbol = v.leader ? "leader" : vt.color
			const hit = dice.filter(d => d === symbol).length
			if (hit > 0) {
				const credit = v.side === u.side ? (u.side === 1 ? 2 : 1) : u.side
				if (v.leader) { log("　　" + v.name + " 被践踏，阵亡"); killLeader(v, credit) }
				else {
					v.blocks -= hit
					log("　　" + unitName(v) + " 被践踏，损失 " + hit + " 点兵力（剩 " + Math.max(0, v.blocks) + "）")
					if (v.blocks <= 0) killUnit(v, credit)
				}
			}
		}
	}
}

function awardBanner(side, n, why) {
	if (!side || !n) return
	game.banners[side] += n
	log("🏴 " + sideArmy(side) + " 获得 " + n + " 个胜利旗帜" + (why ? "（" + why + "）" : "") + "，共 " + game.banners[side] + "/" + game.bannerTarget[side])
	const H = SCENARIO_HOOKS[game.scenario] || {}
	if (H.onBanner) H.onBanner(game, side, n)
	checkVictory()
}
function checkVictory() {
	for (const s of SIDES) {
		if (game.banners[s] >= game.bannerTarget[s] && game.state !== "game_over") {
			game.state = "game_over"
			game.active = "None"
			game.undo = []
			game.result = "Side " + s
			game.victory = sideArmy(s) + " 获胜！（旗帜 " + game.banners[s] + "）"
			log("🏆 " + game.victory)
		}
	}
}

// ============================================================
// 卡牌
// ============================================================
function handOf(side) { return game.hands[side] }
function handSize(side) { return game.handLimit[side] - (game.cardFx && game.cardFx.handPenalty ? game.cardFx.handPenalty : 0) }
function piecesOf(side) { return game.units.filter(u => u.side === side && u.hex) }
function candidatePieces(side, filter) {
	return piecesOf(side).filter(filter)
}
function activatePiece(u) {
	if (!u || !u.hex) return
	if (!game.activated.some(x => x.id === u.id)) game.activated.push(u)
	u.activated = true
	if (!u.leader && u.attachedLeader) {
		const ldr = findUnit(u.attachedLeader)
		if (ldr && ldr.hex === u.hex && !game.activated.some(x => x.id === ldr.id)) { game.activated.push(ldr); ldr.activated = true }
	}
}
function deactivatePiece(u) {
	game.activated = game.activated.filter(x => x.id !== u.id)
	u.activated = false
	if (!u.leader && u.attachedLeader) {
		const ldr = findUnit(u.attachedLeader)
		if (ldr) { game.activated = game.activated.filter(x => x.id !== ldr.id); ldr.activated = false }
	}
}
function cardCandidates() {
	const side = activeSide()
	const ci = game.cardInfo
	const all = candidatePieces(side, u => true)
	if (ci.type === "order_section") {
		return all.filter(u => inPlayerZone(u.hex, side, ci.zone))
	}
	if (ci.type === "coordinated") {
		return all
	}
	if (ci.type === "out_flanked") {
		return all.filter(u => inPlayerZone(u.hex, side, "left") || inPlayerZone(u.hex, side, "right"))
	}
	if (ci.type === "order_type") {
		if (ci.zone === "light") return all.filter(u => !u.leader && UNIT_TYPES[u.type].cat === "light")
		if (ci.zone === "medium") return all.filter(u => !u.leader && UNIT_TYPES[u.type].cat === "medium")
		return all.filter(u => !u.leader && UNIT_TYPES[u.type].cat === "heavy")
	}
	if (ci.type === "order_mounted") return all.filter(u => u.leader || UNIT_TYPES[u.type].mounted)
	if (ci.type === "leadership") {
		return all.filter(u => u.leader && (ci.zone === null || inPlayerZone(u.hex, side, ci.zone)))
	}
	if (ci.type === "line_command") return all.filter(u => !u.leader && UNIT_TYPES[u.type].foot)
	if (ci.type === "double_time") return all.filter(u => !u.leader && UNIT_TYPES[u.type].foot)
	if (ci.type === "clash") {
		return all.filter(u => !u.leader && hasAdjacentEnemy(u))
	}
	if (ci.type === "darken") return all.filter(u => !u.leader && effectiveRange(u))
	if (ci.type === "move_fire_move") return all.filter(u => !u.leader && UNIT_TYPES[u.type].cat === "light")
	if (ci.type === "mounted_charge") return all.filter(u => !u.leader && UNIT_TYPES[u.type].mounted)
	if (ci.type === "spartacus") {
		return all.filter(u => game.cardFx.allowedCats && (u.leader || game.cardFx.allowedCats[UNIT_TYPES[u.type].cat] || game.cardFx.allowedCats.__any))
	}
	if (ci.type === "rally") {
		const ids = game.cardFx.rallyUnits || []
		return all.filter(u => ids.includes(u.id))
	}
	return all
}
function applyCard(card, isCounterCopy) {
	const ci = CARD_INFO[card.name] ? Object.assign({}, card, { cn: CARD_INFO[card.name].cn, text: CARD_INFO[card.name].text }) : card
	game.card = card
	game.cardInfo = ci
	game.cardUsed = true
	game.activated = []
	game.candidates = []
	game.ordersUsed = 0
	game.picenumArmy = null
	game.cardFx = { meleeBonus: 0, rangedBonus: 0, allowedTypes: null, handPenalty: 0 }
	game.pendingForced = null
	log(sideArmy(activeSide()) + " 打出「" + (ci.cn || ci.name) + "」")
	const Hcard = SCENARIO_HOOKS[game.scenario]
	if (Hcard && Hcard.onCardPlayed) Hcard.onCardPlayed(game, activeSide(), ci)
	// 伏击卡：部署完成后直接进入战斗，不再执行该卡的普通激活
	if (game.flags && game.flags.ambushJustDeployed) {
		game.flags.ambushJustDeployed = false
		game.state = "combat"
		return
	}
	// 卡牌即时效果
	if (ci.type === "darken") { game.cardFx.darken = true }
	if (ci.type === "clash") { game.cardFx.meleeBonus = 2 }
	if (ci.type === "mounted_charge") { game.cardFx.meleeBonus = 1 }
	if (ci.type === "double_time") { game.cardFx.noFire = true }
	if (ci.type === "mounted_charge") { game.cardFx.noFire = true }
	if (ci.type === "line_command") { game.cardFx.lineCommand = true }
	if (ci.type === "spartacus") {
		const dice = rollDice(handOf(activeSide()).length)
		const allowed = {}
		for (const d of dice) {
			if (d === "leader") { allowed.__any = true; continue }
			allowed[d] = true
		}
		game.cardFx.allowedCats = allowed
		game.cardFx.meleeBonus = 1
		game.cardFx.spartacusDice = dice
		log("　我是斯巴达克斯掷骰：" + diceCn(dice) + "（可激活对应兵种）")
		// 洗回弃牌堆
		game.deck = game.deck.concat(game.discard)
		game.discard = []
		for (let i = game.deck.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1));[game.deck[i], game.deck[j]] = [game.deck[j], game.deck[i]] }
		log("　弃牌堆洗回牌库")
	}
	if (ci.type === "rally") {
		const dice = rollDice(handOf(activeSide()).length)
		const allowed = {}
		for (const d of dice) {
			if (d === "leader") { allowed.__any = true; continue }
			allowed[d] = true
		}
		game.cardFx.allowedCats = allowed
		game.cardFx.rallyDice = dice
		log("　重整阵容掷骰：" + diceCn(dice))
		// 立即为符合条件的单位回血
		const nearLeader = piecesOf(activeSide()).filter(u => {
			if (u.leader || !(allowed[UNIT_TYPES[u.type].cat] || allowed.__any)) return false
			if (u.type === "elephant" || /chariot/.test(u.type)) return false
			if (u.blocks >= u.maxBlocks) return false
			return piecesOf(activeSide()).some(l => l.leader && (l.hex === u.hex || adjacent(l.hex, u.hex)))
		})
		game.cardFx.rallyUnits = []
		for (const u of nearLeader) {
			u.blocks = Math.min(u.maxBlocks, u.blocks + 1)
			activatePiece(u)
			game.cardFx.rallyUnits.push(u.id)
			log("　" + unitName(u) + " 回复 1 点兵力（" + u.blocks + "/" + u.maxBlocks + "）")
		}
	}
	// 领导力：先选指挥官
	if (ci.type === "leadership") {
		game.candidates = candidatePieces(activeSide(), u => u.leader && (ci.zone === null || inPlayerZone(u.hex, activeSide(), ci.zone)))
		if (!game.candidates.length) {
			// 无指挥官：任意 1 个部队
			game.candidates = piecesOf(activeSide()).filter(u => !u.leader)
			game.activationsLeft = 1
			game.state = "select_units"
			return
		}
		game.state = "choose_leader"
		return
	}
	game.candidates = cardCandidates()
	game.activationsLeft = cardActivationLimit(ci)
	game.zoneLimits = cardZoneLimits(ci)
	game.zoneUsed = { left: 0, center: 0, right: 0 }
	// 各卡"没有符合条件的部队则激活任意1个部队"
	let fallbackUsed = false
	if (!game.candidates.length && ["order_type", "order_mounted", "mounted_charge", "darken", "line_command", "double_time"].includes(ci.type)) {
		game.candidates = piecesOf(activeSide()).filter(u => !u.leader)
		game.activationsLeft = 1
		fallbackUsed = true
		game.cardFx.fallback = true
	}
	// 不能移动的卡（昏天暗地的“无远程部队”兜底单位不受限制）
	if (ci.type === "clash" || (ci.type === "darken" && !fallbackUsed)) game.cardFx.noMove = true
	game.state = "select_units"
}
function cardActivationLimit(ci) {
	if (ci.type === "order_section") return ci.n
	if (ci.type === "coordinated") return 3
	if (ci.type === "out_flanked") return 4
	if (ci.type === "order_type" || ci.type === "order_mounted" || ci.type === "move_fire_move" || ci.type === "mounted_charge") return handSize(activeSide())
	if (ci.type === "leadership") return 99
	if (ci.type === "line_command" || ci.type === "double_time") return ci.type === "double_time" ? 4 : 99
	if (ci.type === "clash") return 99
	if (ci.type === "darken") return 99
	if (ci.type === "spartacus" || ci.type === "rally") return 99
	return 4
}
function cardZoneLimits(ci) {
	if (ci.type === "coordinated") return { left: 1, center: 1, right: 1 }
	if (ci.type === "out_flanked") return { left: 2, center: 0, right: 2 }
	return null
}
function handLimitForSide(side) { return game.handLimit[side] }

// ============================================================
// 视图
// ============================================================
function playerView(player) {
	const observer = player !== "Side 1" && player !== "Side 2"
	const side = observer ? 1 : (player === "Side 1" ? 1 : 2)
	const flip = !observer && side === 2
	const fh = h => flip ? flipHex(h) : h
	const funit = u => {
		const o = Object.assign({}, u)
		o.hex = u.hex ? fh(u.hex) : null
		return o
	}
	const v = {
		log: game.log,
		prompt: null,
		active: game.active,
		playerSide: observer ? "Observer" : "Side " + side,
		turn: game.turn,
		phase: game.state,
		scenario: game.scenario,
		scenarioDir: game.dir,
		scenarioRules: (game.mapInfo && game.mapInfo.rules) || "",
		unitTypes: UNIT_TYPES,
		cardInfo: CARD_INFO,
		terrainTypes: TERRAIN,
		group: game.group,
		mode: game.state === "game_over" ? "game_over" : "play",
		armies: { 1: game.sides[1], 2: game.sides[2] },
		banners: game.banners,
		bannerTarget: game.bannerTarget,
		handLimit: game.handLimit,
		deckCount: game.deck.length,
		discardCount: game.discard.length,
		hand: observer ? { opponent: game.hands[1].length + game.hands[2].length } : {
			[player]: game.hands[side].map(c => c ? {
				name: c.name, cn: (CARD_INFO[c.name] || {}).cn || c.name,
				text: (CARD_INFO[c.name] || {}).text || "", type: c.type, zone: c.zone, n: c.n,
			} : null),
			"opponent": game.hands[side === 1 ? 2 : 1].length,
		},
		card: game.cardInfo ? { name: game.cardInfo.name, cn: game.cardInfo.cn, text: game.cardInfo.text, type: game.cardInfo.type, zone: game.cardInfo.zone, n: game.cardInfo.n } : null,
		lastCard: game.lastCardInfo,
		units: game.units.filter(u => u.hex).map(funit),
		tiles: Object.keys(game.tiles).map(h => ({ hex: fh(h), terrain: game.tiles[h] })),
		ramparts: (game.ramparts || []).map(rp => ({ wall: fh(rp.wall), protect: rp.protect.map(fh) })),
		actions: {},
		highlights: {},
		lastCombat: game.lastCombat,
		currentAttacker: game.currentAttacker ? game.currentAttacker.id : null,
		combatChain: game.combatChain,
		zones: null,
	}
	v.flip = flip
	// 行动方/响应方
	const actor = actorSide()
	if (!observer && actor === side) {
		const acts = {}
		const gen = (name, arg) => {
			if (arg === undefined) { acts[name] = 1; return }
			// Side 2 视图：动作参数里的坐标同步翻转到玩家视角
			if (flip) arg = flipArg(arg)
			if (!acts[name]) acts[name] = []
			acts[name].push(arg)
		}
		const S = STATES[game.state]
		if (S && S.prompt) S.prompt(v, side, gen)
		v.actions = acts
	} else if (observer) {
		v.prompt = "观战：等待 " + sideArmy(actor) + " 行动…"
	} else {
		v.prompt = "等待 " + sideArmy(actor) + " 行动…"
	}
	if (game.state === "game_over") { v.actions = {}; v.prompt = game.victory }
	// 高亮
	buildHighlights(v, side, flip)
	return v
}
function actorSide() {
	if (game.state === "game_over") return null
	if (["play_card", "choose_leader", "select_units", "move", "combat", "end_turn"].includes(game.state)) {
		if (game.pendingEvade) return game.pendingEvade.defSide
		if (game.pendingFirstStrike) return game.pendingFirstStrike.defSide
		if (game.pendingAdvance) return game.currentAttacker ? game.currentAttacker.side : activeSide()
		if (game.pendingBonus) return activeSide()
		return activeSide()
	}
	return activeSide()
}
function buildHighlights(v, side, flip) {
	const fh = h => flip ? flipHex(h) : h
	const h = { activated: [], candidates: [], moving: [], reach: [], attack: [], rangeMelee: [], rangeFire: [], advance: null, bonus: null, evade: null, firstStrike: false, recentTarget: [] }
	for (const u of game.activated) if (u.hex) h.activated.push(fh(u.hex))
	for (const u of game.candidates) if (u.hex) h.candidates.push(fh(u.hex))
	if (game.currentMoving) {
		h.moving.push(fh(game.currentMoving.hex))
		if (game.currentReach) for (const hex in game.currentReach) if (hex !== "exit") h.reach.push(fh(hex))
	}
	if (game.currentAttacker && game.currentTargets) {
		for (const t of game.currentTargets) {
			h.attack.push({ hex: fh(t.hex), melee: t.melee })
			if (t.melee) h.rangeMelee.push(fh(t.hex))
			else h.rangeFire.push(fh(t.hex))
		}
	}
	if (game.pendingAdvance) h.advance = fh(game.pendingAdvance)
	if (game.pendingBonus) h.bonus = game.pendingBonus.map(fh)
	if (game.pendingEvade) h.evade = fh(game.pendingEvade.defHex)
	if (game.lastCombat && game.lastCombat.defHex0) h.recentTarget = [fh(game.lastCombat.defHex0)]
	v.highlights = h
}

// ============================================================
// 状态机（在文件后半部分定义）
// ============================================================
const STATES = {}

// 导出前占位（后续部分补全）
// 状态来自 DB/JSON 序列化：数组里的单位是副本，必须重新绑定到 units 中的对象
function rehydrate() {
	if (!game || !game.units) return
	const byId = {}
	for (const u of game.units) byId[u.id] = u
	if (Array.isArray(game.activated)) game.activated = game.activated.map(x => byId[x.id] || x).filter(Boolean)
	if (Array.isArray(game.candidates)) game.candidates = game.candidates.map(x => byId[x.id] || x).filter(Boolean)
	if (game.currentMoving) game.currentMoving = byId[game.currentMoving.id] || null
	if (game.currentAttacker) game.currentAttacker = byId[game.currentAttacker.id] || null
	if (game.advanceAtt) game.advanceAtt = byId[game.advanceAtt.id] || null
	if (Array.isArray(game.currentTargets)) game.currentTargets = game.currentTargets.map(t => ({ ...t, unit: byId[t.unit && t.unit.id] || t.unit })).filter(t => t.unit && t.unit.hex)
	for (const u of game.units) {
		if (u.attachedLeader) { const l = byId[u.attachedLeader]; if (!l || !l.hex) u.attachedLeader = null }
		if (u.attachedTo) { const t = byId[u.attachedTo]; if (!t || !t.hex) u.attachedTo = null }
	}
}

exports.action = function (state, player, action, arg) {
	game = state
	rehydrate()
	if (game.state === "game_over") return game
	const side = player === "Side 1" ? 1 : player === "Side 2" ? 2 : 0
	if (!side) return game
	if (side === 2 && typeof arg === "string") arg = flipArg(arg)
	if (action === "undo") {
		if (popUndo()) { game.lastCombat = null; game.combatChain = [] }
		return game
	}
	pushUndo()
	const S = STATES[game.state]
	if (S && typeof S[action] === "function") S[action](arg, side)
	else { game.log.push("T" + game.turn + " [无效动作] " + action + " in " + game.state); }
	return game
}
exports.view = function (state, player) {
	game = state
	rehydrate()
	if (!game.tiles || !Object.keys(game.tiles).length) rebuildTiles()
	return playerView(player)
}
exports.query = function () { return null }

function rebuildTiles() {
	try {
		const map = JSON.parse(fs.readFileSync(path.join(EXTRACTED, game.dir, "map.json"), "utf8"))
		game.tiles = {}
		for (const t of map.tiles) game.tiles[t.hex] = t.terrain
		game.ramparts = map.edges || []
		game.mapInfo = map
	} catch (e) { }
}

// ============================================================
// 撤销
// ============================================================
function pushUndo() {
	if (!game.undo) game.undo = []
	game.rolledSinceSnapshot = false
	const snap = {}
	for (const k in game) {
		if (k === "undo") continue
		snap[k] = game[k]
	}
	game.undo.push(JSON.parse(JSON.stringify(snap)))
	if (game.undo.length > 40) game.undo.shift()
}
function popUndo() {
	const snap = game.undo.pop()
	if (!snap) return false
	for (const k in game) if (k !== "undo") delete game[k]
	Object.assign(game, snap)
	return true
}

// 剧本钩子表（rules-scenarios.js 填充）
const SCENARIO_HOOKS = {}
const HELPERS = {
	findUnit, unitsAt, unitAt, leaderAt, attachedLeader, unitName, sideArmy, adjacent, hexNeighbors, hexDistance, validHex,
	UNIT_TYPES, TERRAIN, terrainInfo, tileOf, isImpassable, isStopTerrain, blocksLos, onHill, zonesOf, zoneForSide, inPlayerZone,
	zoneLabel, zoneLabelForSide, reachableHexes, unitMaxMove, canBattleAfterMove, canAttack, attackTargets, hasLineOfSight,
	combatDice, resolveBattle, killUnit, killLeader, awardBanner, checkVictory, log, logTurn, rollDice, diceCn, rng, DIE, DIE_CN,
	handOf, handSize, handLimitForSide, piecesOf, candidatePieces, cardCandidates, activatePiece, deactivatePiece, applyCard,
	cardActivationLimit, cardZoneLimits, baseMove, hasAdjacentEnemy, ignoreFlagsFor, adjacentLeaderOf, countSwords,
	leaderEvade, retreatUnit, bestRetreatHex, awardBanner, rampartsProtecting, hasRampartProtection,
}
// 供后续片段使用
function pushUndoState() { pushUndo() }
function setState(s) { game.state = s }
function addAction(v, name, arg) { if (arg === undefined) v.actions[name] = 1; else (v.actions[name] = v.actions[name] || []).push(arg) }

// 挂载状态机与剧本钩子（拆分为两个文件，便于维护与热重载）
require("./rules-states")({ game: () => game, setGame: g => { game = g }, STATES, SCENARIO_HOOKS, helpers: HELPERS })
require("./rules-scenarios")({ game: () => game, SCENARIO_HOOKS, helpers: HELPERS })
