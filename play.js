// Command & Colors: Ancients — 客户端（程序化绘制）
"use strict"

const APP_BASE = (function () {
	const p = location.pathname
	const ci = p.indexOf("/create/")
	if (ci >= 0) return p.slice(0, ci + 1)
	const li = p.indexOf("/play.html")
	if (li >= 0) return p.slice(0, li + 1)
	return p.replace(/[^/]*$/, "")
})()
const IS_MOBILE = (function () {
	if (/force_mobile=1/.test(location.search)) return true
	const ua = navigator.userAgent || ""
	if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true
	if (navigator.maxTouchPoints > 1 && matchMedia && matchMedia("(pointer: coarse)").matches && innerWidth < 960) return true
	return false
})()

const SVG_NS = "http://www.w3.org/2000/svg"
const R = 54
const COL_DX = Math.sqrt(3) * R
const ROW_DY = 1.5 * R
const OFF = 72
let svg = null, mapW = 1400, mapH = 900, lastRampartsJson = ""
let showZones = localStorage.getItem("cca_show_zones") === "1"
let showUnits = localStorage.getItem("cca_show_units") !== "0"
let suppressTap = false

function hexCenter(r, c) {
	return { x: OFF + c * COL_DX + (r % 2) * (COL_DX / 2), y: OFF + r * ROW_DY }
}
function hexPoints(x, y) {
	const pts = []
	for (let i = 0; i < 6; i++) {
		const a = Math.PI / 180 * (60 * i - 30)
		pts.push((x + R * Math.cos(a)).toFixed(1) + "," + (y + R * Math.sin(a)).toFixed(1))
	}
	return pts.join(" ")
}
function clientNeighbors(r, c) {
	const d = r % 2 === 1
		? [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, 1], [1, 1]]
		: [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [1, -1]]
	const out = []
	for (const [dr, dc] of d) {
		const nr = r + dr, nc = c + dc
		if (nr < 0 || nr > 8 || nc < 0 || nc > 12) continue
		if (nr % 2 === 1 && nc === 12) continue
		out.push([nr, nc])
	}
	return out
}
const isRiverT = t => t === "river" || t === "fordable river" || t === "fordable river (no reductions)"
const isFordT = t => t === "fordable river" || t === "fordable river (no reductions)"
// 河流程序化绘制：按相邻河流格求连接方向，边中点→格心画水系，转折/汇流自动连成一体
function drawRivers(root) {
	if (!view || !view.tiles) return
	const tileAt = {}
	for (const t of view.tiles) tileAt[t.hex] = t.terrain
	const group = document.createElementNS(SVG_NS, "g")
	group.setAttribute("pointer-events", "none")
	const segs = []      // [cx,cy,px,py,ford]
	const nodes = []     // 汇流圆点
	for (const t of view.tiles) {
		const terr = t.terrain
		if (!isRiverT(terr)) continue
		const [r, c] = t.hex.split(",").map(Number)
		const ct = hexCenter(r, c)
		const conns = clientNeighbors(r, c).filter(([nr, nc]) => isRiverT(tileAt[nr + "," + nc]))
		if (!conns.length) {
			nodes.push({ x: ct.x, y: ct.y, ford: isFordT(terr) })
			continue
		}
		for (const [nr, nc] of conns) {
			const np = hexCenter(nr, nc)
			segs.push({ cx: ct.x, cy: ct.y, px: (ct.x + np.x) / 2, py: (ct.y + np.y) / 2, ford: isFordT(terr) })
		}
		if (conns.length >= 2) nodes.push({ x: ct.x, y: ct.y, ford: isFordT(terr) })
	}
	const draw = (list, color, width, opacity) => {
		for (const s of list) {
			const ln = document.createElementNS(SVG_NS, "line")
			ln.setAttribute("x1", s.cx.toFixed(1)); ln.setAttribute("y1", s.cy.toFixed(1))
			ln.setAttribute("x2", s.px.toFixed(1)); ln.setAttribute("y2", s.py.toFixed(1))
			ln.setAttribute("stroke", color); ln.setAttribute("stroke-width", String(width))
			ln.setAttribute("stroke-linecap", "round"); ln.setAttribute("opacity", String(opacity))
			group.appendChild(ln)
		}
	}
	// 河岸 → 水面 → 高光（浅滩水色更浅）
	const deep = segs.filter(x => !x.ford)
	const ford = segs.filter(x => x.ford)
	draw(segs, "#4c6b3c", 24, 0.9)
	draw(deep, "#6d9fc4", 16, 1)
	draw(ford, "#8fc0dd", 16, 1)
	draw(deep, "#a9d4ef", 4, 0.6)
	// 汇流/源头节点
	for (const n of nodes) {
		for (const [col, wid] of [["#4c6b3c", 22], ["#6d9fc4", 15]]) {
			const ci = document.createElementNS(SVG_NS, "circle")
			ci.setAttribute("cx", n.x.toFixed(1)); ci.setAttribute("cy", n.y.toFixed(1))
			ci.setAttribute("r", String(wid / 2)); ci.setAttribute("fill", col)
			group.appendChild(ci)
		}
	}
	// 浅滩：中心画踏石
	for (const n of nodes) {
		if (!n.ford) continue
		for (let i = 0; i < 3; i++) {
			const st = document.createElementNS(SVG_NS, "circle")
			st.setAttribute("cx", (n.x - 7 + i * 7).toFixed(1)); st.setAttribute("cy", (n.y + (i % 2 === 0 ? -2 : 3)).toFixed(1))
			st.setAttribute("r", "2.6"); st.setAttribute("fill", "#e8e0c8"); st.setAttribute("stroke", "#7a735e"); st.setAttribute("stroke-width", "0.8"); st.setAttribute("opacity", "0.9")
			group.appendChild(st)
		}
	}
	root.appendChild(group)
}
const SIDE_COLOR = { 1: "#3f5f9a", 2: "#9a4a3f" }
const SIDE_LIGHT = { 1: "#7f9bd0", 2: "#d09a7f" }
const SYMBOL_COLOR = { light: "#3f9a4f", medium: "#3f5fc4", heavy: "#b03a30" }
const TYPE_AB = {
	light_infantry: "L", light_bow: "LB", light_slinger: "LS", auxilia: "A", warrior: "W",
	medium_infantry: "M", heavy_infantry: "H", sacred_band: "SB", silver_shields: "SS",
	tenth_legion: "X", persian_immortals: "I", light_cavalry: "LC", light_bow_cavalry: "LBC",
	medium_cavalry: "MC", heavy_cavalry: "HC", camel: "C", light_chariot: "LCH",
	barbarian_light_chariot: "BLC", heavy_chariot: "HCH", elephant: "E",
	light_war_machine: "LWM", heavy_war_machine: "HWM", companion_cavalry: "CC", leader: "Ld",
}
const TYPE_CN = {
	light_infantry: "轻装步兵", light_bow: "轻装弓兵", light_slinger: "轻装投石兵", auxilia: "辅助步兵",
	warrior: "勇士", medium_infantry: "中装步兵", heavy_infantry: "重装步兵", sacred_band: "圣团",
	silver_shields: "银盾兵", tenth_legion: "第十军团", persian_immortals: "波斯不朽者",
	light_cavalry: "轻装骑兵", light_bow_cavalry: "轻装弓骑兵", medium_cavalry: "中装骑兵",
	heavy_cavalry: "重装骑兵", camel: "骆驼骑兵", light_chariot: "轻装战车",
	barbarian_light_chariot: "蛮族轻战车", heavy_chariot: "重装战车", elephant: "战象",
	light_war_machine: "轻装战争机械", heavy_war_machine: "重装战争机械", companion_cavalry: "伙伴骑兵", leader: "指挥官",
}
const TYPE_COLOR = {
	light_infantry: "light", light_bow: "light", light_slinger: "light", auxilia: "light",
	warrior: "medium", medium_infantry: "medium", sacred_band: "heavy", silver_shields: "heavy",
	tenth_legion: "heavy", persian_immortals: "heavy", light_cavalry: "light", light_bow_cavalry: "light",
	medium_cavalry: "medium", heavy_cavalry: "heavy", camel: "medium", light_chariot: "light",
	barbarian_light_chariot: "light", heavy_chariot: "heavy", elephant: "heavy",
	light_war_machine: "light", heavy_war_machine: "heavy", companion_cavalry: "medium",
}
const TERRAIN_IMG = {
	"open terrain": "平地.png",
	"forest": "Tile_Forest.png",
	"hill": "Tile_Hill.png",
	"steep hill": "Tile_HillRugged.png",
	"impassable hill": "Tile_HillRugged.png",
	"marsh": "湿地.png",
	"lake": "湖.png",
	"seacoast": "湖.png",
	"river": "直河.png",
	"fordable river": "渡口.png",
	"fordable river (no reductions)": "渡口.png",
	"fortified camp": "Tile_WalledFarm.png",
	"broken ground": "Tile_SandQuarry.png",
	"ditch": "平地.png",
}
const TERRAIN_URL = f => APP_BASE + "images_organized/地形/" + encodeURIComponent(f)
const SIDE_STYLE = {
	1: { light: "#c08a4a", main: "#8a5a2b", dark: "#4d3014", grad: "gradS1", text: "#fff4dd" },
	2: { light: "#8ea6bd", main: "#4e6f92", dark: "#24384d", grad: "gradS2", text: "#f0f6ff" },
}
const SYMBOL_FILL = { light: "#4f9a4f", medium: "#3f5fc4", heavy: "#b03a30" }
const TERRAIN_BASE = {
	"open terrain": "#a9c46e", "forest": "#6f8f3f", "hill": "#c8b080",
	"steep hill": "#8a6f4a", "impassable hill": "#7a6244", "marsh": "#6fa7a0",
	"lake": "#6f9fc7", "seacoast": "#6f9fc7", "river": "#a9c46e",
	"fordable river": "#a9c46e", "fordable river (no reductions)": "#a9c46e",
	"fortified camp": "#c8a06a", "broken ground": "#b9ac8d", "ditch": "#a9c46e",
}

function hexOf(el) { return el && el.getAttribute ? el.getAttribute("data-hex") : null }
function sendAction(name, arg) {
	if (arg === undefined) send_action(name)
	else send_action(name, arg)
}
function hideTip() {
	const t = document.getElementById("cca_cardtip")
	if (t) t.style.display = "none"
}
function tipOpen() {
	const t = document.getElementById("cca_cardtip")
	return !!(t && t.style.display === "block")
}
function showTip(card) {
	if (!card) return
	const t = document.getElementById("cca_cardtip")
	if (!t) return
	const z = card.zone || ""
	const zl = z === "left" ? "左翼" : z === "right" ? "右翼" : z === "center" ? "中央" : ""
	t.innerHTML = '<div class="tip-card' + (z ? " zone-" + z : "") + '"><div class="cname">' + esc(card.cn || card.name) + '</div><div class="ctext">' + esc(card.text || "") + "</div>" + (zl ? '<div class="czone">' + zl + "</div>" : "") + "</div>"
	t.style.display = "block"
}
function esc(s) { return String(s === undefined || s === null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])) }

// ============================================================
// 地图
// ============================================================
function svgEl(name) { return document.createElementNS(SVG_NS, name) }
function addUnitDefs(root) {
	const defs = svgEl("defs")
	const mk = (id, stops) => {
		const g = svgEl("linearGradient"); g.setAttribute("id", id)
		g.setAttribute("x1", "0"); g.setAttribute("y1", "0"); g.setAttribute("x2", "0"); g.setAttribute("y2", "1")
		for (const [off, col] of stops) {
			const st = svgEl("stop"); st.setAttribute("offset", off); st.setAttribute("stop-color", col); g.appendChild(st)
		}
		defs.appendChild(g)
	}
	mk("gradS1", [["0", "#c08a4a"], ["0.55", "#8a5a2b"], ["1", "#4d3014"]])
	mk("gradS2", [["0", "#8ea6bd"], ["0.55", "#4e6f92"], ["1", "#24384d"]])
	mk("gradLd", [["0", "#f3e4b5"], ["0.55", "#d9bd7a"], ["1", "#a9832f"]])
	const f = svgEl("filter"); f.setAttribute("id", "ccaShadow")
	f.setAttribute("x", "-30%"); f.setAttribute("y", "-30%"); f.setAttribute("width", "160%"); f.setAttribute("height", "160%")
	const ds = svgEl("feDropShadow")
	ds.setAttribute("dx", "1"); ds.setAttribute("dy", "2"); ds.setAttribute("stdDeviation", "1.4")
	ds.setAttribute("flood-color", "#000"); ds.setAttribute("flood-opacity", "0.5")
	f.appendChild(ds); defs.appendChild(f)
	root.appendChild(defs)
}

// CCN 河流旋转算法（移植）：根据相邻河格与“对侧开口是否朝向我”迭代求解旋转，
// 直河/弯河/源头/渡口按开口最大化匹配；平局优先直河邻居、其次让多余开口朝向地图外。
const RIVER_OPEN = {
	straight: [0, 180],
	bend: [0, 240],
	source: [0],
	branch: [0, 120, 240],
}
function riverShapeFor(deg, opposite) {
	if (deg <= 0) return null
	if (deg === 1) return "source"
	if (deg === 2) return opposite ? "straight" : "bend"
	return "branch"
}
function riverEdgeAngles(r, c, isRiverAt) {
	const ct = hexCenter(r, c)
	const angs = []
	for (const [nr, nc] of clientNeighbors(r, c)) {
		if (!isRiverAt(nr + "," + nc)) continue
		const np = hexCenter(nr, nc)
		let a = Math.atan2(np.y - ct.y, np.x - ct.x) * 180 / Math.PI
		a = ((Math.round(a / 60) * 60) % 360 + 360) % 360
		if (!angs.includes(a)) angs.push(a)
	}
	return angs.sort((x, y) => x - y)
}
function directionIsOuter(r, c, dir) {
	const ct = hexCenter(r, c)
	for (const [nr, nc] of clientNeighbors(r, c)) {
		const np = hexCenter(nr, nc)
		let a = Math.atan2(np.y - ct.y, np.x - ct.x) * 180 / Math.PI
		a = ((Math.round(a / 60) * 60) % 360 + 360) % 360
		if (a === dir) return false
	}
	return true
}
function rotateForRiver(opens, angs, angType, r, c, useStraight) {
	if (!opens.length) return 0
	let bestScore = -1, best = []
	for (let rot = 0; rot < 360; rot += 60) {
		const score = opens.filter(a => angs.includes((a + rot) % 360)).length
		if (score > bestScore) { bestScore = score; best = [rot] }
		else if (score === bestScore) best.push(rot)
	}
	if (best.length === 1) return best[0]
	if (!useStraight) return best[0]
	let bestRot = best[0], bestScore2 = -1
	for (const rot of best) {
		const rotated = opens.map(a => (a + rot) % 360)
		const straight = rotated.filter(a => angs.includes(a) && angType[a]).length
		const outer = rotated.filter(a => !angs.includes(a) && directionIsOuter(r, c, a)).length
		const score2 = straight * 100 + outer
		if (score2 > bestScore2) { bestScore2 = score2; bestRot = rot }
	}
	return bestRot
}
function drawRiverTiles(root) {
	if (!view || !view.tiles) return
	const tileAt = {}
	for (const t of view.tiles) tileAt[t.hex] = t.terrain
	const isRiverAt = h => isRiverT(tileAt[h])
	const group = document.createElementNS(SVG_NS, "g")
	group.setAttribute("pointer-events", "none")
	const fallback = []

	// 1) 每个河格先按连接数确定形状
	const infos = {}
	for (const t of view.tiles) {
		if (!isRiverT(t.terrain)) continue
		const [r, c] = t.hex.split(",").map(Number)
		const angs = riverEdgeAngles(r, c, isRiverAt)
		const opposite = angs.length === 2 && (angs[1] - angs[0] + 360) % 360 === 180
		const shape = riverShapeFor(angs.length, opposite)
		if (!shape) continue
		infos[t.hex] = { r, c, angs, shape, ford: isFordT(t.terrain), rot: 0 }
	}

	// 2) 迭代求解旋转：第 1 轮宽松（相邻河格），之后只认“邻格开口朝向我”的邻居
	for (let iter = 0; iter < 8; iter++) {
		for (const hex in infos) {
			const info = infos[hex]
			const angs = []
			const angType = {}
			for (const [nr, nc] of clientNeighbors(info.r, info.c)) {
				const nhex = nr + "," + nc
				const n = infos[nhex]
				if (!n) continue
				const ct = hexCenter(info.r, info.c), np = hexCenter(nr, nc)
				let d = Math.atan2(np.y - ct.y, np.x - ct.x) * 180 / Math.PI
				d = ((Math.round(d / 60) * 60) % 360 + 360) % 360
				if (iter === 0) {
					angs.push(d); angType[d] = n.shape === "straight"; continue
				}
				const back = (d + 180) % 360
				const nOpens = RIVER_OPEN[n.shape].map(a => (a + (n.rot || 0)) % 360)
				if (nOpens.includes(back)) { angs.push(d); angType[d] = n.shape === "straight" }
			}
			angs.sort((a, b) => a - b)
			info.rot = rotateForRiver(RIVER_OPEN[info.shape], angs, angType, info.r, info.c, iter > 0)
		}
	}

	// 3) 绘制；双向匹配不完整或三叉以上对不齐的格子退回程序化线段
	for (const hex in infos) {
		const info = infos[hex]
		const ct = hexCenter(info.r, info.c)
		const opens = RIVER_OPEN[info.shape].map(a => (a + info.rot) % 360)
		const matched = opens.filter(a => info.angs.includes(a)).length
		const branchOK = info.shape !== "branch" || matched >= 3
		const twoOK = info.shape !== "straight" && info.shape !== "bend" ? true : matched >= 2
		if (!branchOK || !twoOK) { fallback.push({ hex, info }); continue }
		let file
		if (info.shape === "source") file = "河流源头.png"
		else if (info.shape === "branch") file = "河叉.png"
		else if (info.shape === "straight") file = info.ford ? "渡口.png" : "直河.png"
		else file = info.ford ? "弯道渡口.png" : "弯河.png"
		const img = document.createElementNS(SVG_NS, "image")
		img.setAttribute("href", TERRAIN_URL(file))
		img.setAttribute("x", (ct.x - COL_DX / 2).toFixed(1)); img.setAttribute("y", (ct.y - R).toFixed(1))
		img.setAttribute("width", COL_DX.toFixed(1)); img.setAttribute("height", (2 * R).toFixed(1))
		img.setAttribute("preserveAspectRatio", "none")
		if (info.rot) img.setAttribute("transform", "rotate(" + info.rot + " " + ct.x.toFixed(1) + " " + ct.y.toFixed(1) + ")")
		group.appendChild(img)
	}

	// 4) 兜底：对无法用素材表达的格子画程序化水系
	for (const fb of fallback) {
		const ct = hexCenter(fb.info.r, fb.info.c)
		for (const a of fb.info.angs) {
			const rad = a * Math.PI / 180
			const px = ct.x + COL_DX / 2 * Math.cos(rad), py = ct.y + ROW_DY / 2 * Math.sin(rad)
			const draw = (color, w) => {
				const ln = document.createElementNS(SVG_NS, "line")
				ln.setAttribute("x1", ct.x.toFixed(1)); ln.setAttribute("y1", ct.y.toFixed(1))
				ln.setAttribute("x2", px.toFixed(1)); ln.setAttribute("y2", py.toFixed(1))
				ln.setAttribute("stroke", color); ln.setAttribute("stroke-width", String(w)); ln.setAttribute("stroke-linecap", "round")
				group.appendChild(ln)
			}
			draw("#4c6b3c", 24); draw("#6d9fc4", 16); draw("#a9d4ef", 4)
		}
	}
	root.appendChild(group)
}

// ---------- 分区 / 说明 / 悬停信息（与 CCN 交互同步） ----------
function zonesOfClient(hex) {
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
function renderZones() {
	const g = document.getElementById("cca_zones")
	if (!g || !view) return
	g.innerHTML = ""
	g.style.display = showZones ? "" : "none"
	if (!showZones) return
	const fills = { left: "rgba(74,124,196,.26)", center: "rgba(216,164,0,.26)", right: "rgba(192,90,74,.26)" }
	for (const t of view.tiles) {
		const [r, c] = t.hex.split(",").map(Number)
		const { x, y } = hexCenter(r, c)
		const zs = zonesOfClient(t.hex)
		let fill = fills[zs[0]] || "rgba(0,0,0,0)"
		if (zs.length > 1) fill = zs.includes("center") && zs.includes("left") ? "rgba(64,160,150,.28)" : "rgba(220,130,40,.28)"
		const poly = document.createElementNS(SVG_NS, "polygon")
		poly.setAttribute("points", hexPoints(x, y))
		poly.setAttribute("fill", fill)
		g.appendChild(poly)
	}
}
function unitFeatureText(t) {
	const f = []
	if (!t.sword) f.push("剑不算命中")
	if (t.evade === true) f.push("可回避")
	else if (t.evade === "footHeavy") f.push("可回避步兵/重骑")
	else if (t.evade === "footElephant") f.push("可回避步兵/战象")
	else if (t.evadeRemove) f.push("回避即退场")
	if (t.moveNoBattle) f.push("移动后不可战")
	if (t.ignoreAllSwords) f.push("忽视全部剑")
	if (t.ignoreSword) f.push("忽视1剑")
	if (t.ignoreFlags) f.push("忽视" + t.ignoreFlags + "旗")
	if (t.bonusCC) f.push("可额外近战")
	if (t.helmetHits) f.push("头盔算命中")
	if (t.noLeaderBenefit) f.push("不受指挥官加成")
	if (t.rampage) f.push("撤退暴走")
	if (t.mounted) f.push("坐骑")
	return f.join("；")
}
function renderHelp() {
	const box = document.getElementById("cca_help_content")
	if (!box || !view) return
	let html = '<h2>单位说明</h2><table class="cca-help-table"><tr><th>兵种</th><th>移</th><th>射</th><th>近战</th><th>撤退/旗</th><th>特性</th></tr>'
	for (const k in (view.unitTypes || {})) {
		const t = view.unitTypes[k]
		if (t.leader) continue
		html += "<tr><td>" + esc(t.cn || k) + "</td><td>" + t.move + "</td><td>" + (t.range || "—") + "</td><td>" +
			(t.melee === "mirror" ? "同对手" : t.melee) + "</td><td>" + (t.retreat || 1) + "</td><td>" + esc(unitFeatureText(t)) + "</td></tr>"
	}
	html += "</table><h2>地形说明</h2><table class=\"cca-help-table\"><tr><th>地形</th><th>效果</th></tr>"
	for (const k in (view.terrainTypes || {})) {
		const t = view.terrainTypes[k]
		html += "<tr><td>" + esc(t.cn || k) + "</td><td>" + esc(t.desc || "") + "</td></tr>"
	}
	html += "</table>"
	box.innerHTML = html
}
function statusUnit(u) {
	const st = document.getElementById("status")
	if (!st || !view) return
	if (u.leader) {
		st.textContent = "指挥官 " + (u.name || "") + "　移动 3　｜　附属：忽视1旗；近战头盔算命中；可单独移动/回避"
		return
	}
	const t = (view.unitTypes || {})[u.type] || {}
	st.textContent = (t.cn || u.type) + "　兵力 " + u.blocks + "/" + u.maxBlocks + "　｜　移动 " + t.move +
		"　射程 " + (t.range || "—") + "　近战 " + (t.melee === "mirror" ? "同对手" : t.melee) +
		"　撤退 " + (t.retreat || 1) + "/旗" + (unitFeatureText(t) ? "　｜　" + unitFeatureText(t) : "")
}
function statusHex(hex) {
	const st = document.getElementById("status")
	if (!st || !view) return
	const t = (view.tiles || []).find(x => x.hex === hex)
	const info = t && (view.terrainTypes || {})[t.terrain]
	const zones = zonesOfClient(hex).map(z => z === "left" ? "左翼" : z === "right" ? "右翼" : "中央").join("/")
	if (info) st.textContent = info.cn + "（" + zones + "）　" + (info.desc || "")
	else st.textContent = "开阔地（" + zones + "）"
}
function setupToolbar() {
	const zb = document.getElementById("cca_zone_btn")
	if (zb) zb.onclick = () => {
		showZones = !showZones
		localStorage.setItem("cca_show_zones", showZones ? "1" : "0")
		renderZones()
		zb.classList.toggle("active", showZones)
	}
	const ub = document.getElementById("cca_unit_btn")
	if (ub) ub.onclick = () => {
		showUnits = !showUnits
		localStorage.setItem("cca_show_units", showUnits ? "1" : "0")
		const g = document.getElementById("cca_units")
		if (g) g.style.display = showUnits ? "" : "none"
		ub.classList.toggle("active", showUnits)
	}
	if (zb) zb.classList.toggle("active", showZones)
	if (ub) ub.classList.toggle("active", showUnits)
	const pb = document.getElementById("cca_panel_btn")
	if (pb) pb.onclick = () => { renderHelp(); const o = document.getElementById("cca_help_overlay"); if (o) o.style.display = "flex" }
	const hc = document.getElementById("cca_help_close")
	if (hc) hc.onclick = () => { const o = document.getElementById("cca_help_overlay"); if (o) o.style.display = "none" }
	const ov = document.getElementById("cca_help_overlay")
	if (ov) ov.onclick = ev => { if (ev.target === ov) ov.style.display = "none" }
}
function setupHoverStatus() {
	document.addEventListener("mousemove", ev => {
		const t = ev.target
		if (!t || !t.closest) return
		const uEl = t.closest("[data-unit]")
		if (uEl) {
			const u = (view.units || []).find(x => x.id === uEl.getAttribute("data-unit"))
			if (u) statusUnit(u)
			return
		}
		const hEl = t.closest("[data-hex]")
		if (hEl) { statusHex(hEl.getAttribute("data-hex")); return }
		const st = document.getElementById("status")
		if (st) st.textContent = ""
	})
}

function renderMap() {
	const map = document.getElementById("map")
	if (!view || !view.tiles) return
	map.innerHTML = ""
	svg = svgEl("svg")
	let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9
	for (const t of view.tiles) {
		const [r, c] = t.hex.split(",").map(Number)
		const { x, y } = hexCenter(r, c)
		minX = Math.min(minX, x - COL_DX / 2); maxX = Math.max(maxX, x + COL_DX / 2)
		minY = Math.min(minY, y - R); maxY = Math.max(maxY, y + R)
	}
	const w = maxX - minX + 60, h = maxY - minY + 60
	svg.setAttribute("viewBox", (minX - 30) + " " + (minY - 30) + " " + w + " " + h)
	svg.setAttribute("width", w); svg.setAttribute("height", h)
	mapW = w; mapH = h
	addUnitDefs(svg)

	// 地形图片层（CCN 同款素材）
	const baseG = svgEl("g"); baseG.setAttribute("pointer-events", "none")
	for (const t of view.tiles) {
		const [r, c] = t.hex.split(",").map(Number)
		const { x, y } = hexCenter(r, c)
		const drawImg = file => {
			const img = svgEl("image")
			img.setAttribute("href", TERRAIN_URL(file))
			img.setAttribute("x", (x - COL_DX / 2).toFixed(1)); img.setAttribute("y", (y - R).toFixed(1))
			img.setAttribute("width", COL_DX.toFixed(1)); img.setAttribute("height", (2 * R).toFixed(1))
			img.setAttribute("preserveAspectRatio", "none")
			baseG.appendChild(img)
		}
		const terr = t.terrain || "open terrain"
		const base = svgEl("polygon")
		base.setAttribute("points", hexPoints(x, y))
		base.setAttribute("fill", TERRAIN_BASE[terr] || "#a9c46e")
		baseG.appendChild(base)
		if (terr === "river" || terr === "fordable river" || terr === "fordable river (no reductions)") {
			drawImg("平地.png")   // 河道由 drawRivers 按相邻格程序化绘制
		} else if (terr === "marsh") {
			// 沼泽：纯色底 + 程序化水纹（不用素材里的白色圆斑）
		} else {
			drawImg(TERRAIN_IMG[terr] || "平地.png")
		}
		if (terr === "steep hill" || terr === "impassable hill") {
			const ov = svgEl("polygon"); ov.setAttribute("points", hexPoints(x, y))
			ov.setAttribute("fill", "rgba(20,16,8,.22)"); baseG.appendChild(ov)
		}
	}
	svg.appendChild(baseG)
	drawRiverTiles(svg)

	// 标记层
	const marks = svgEl("g"); marks.setAttribute("pointer-events", "none")
	for (const t of view.tiles) {
		const [r, c] = t.hex.split(",").map(Number)
		const { x, y } = hexCenter(r, c)
		if (t.terrain === "fortified camp") {
			const el = svgEl("text")
			el.setAttribute("x", x); el.setAttribute("y", y + 6); el.setAttribute("text-anchor", "middle")
			el.setAttribute("font-size", "22"); el.setAttribute("fill", "#4a2c08"); el.textContent = "⛺"
			marks.appendChild(el)
		} else if (t.terrain === "marsh") {
			for (let i = 0; i < 3; i++) {
				const wy = y - 14 + i * 12
				const pth = svgEl("path")
				pth.setAttribute("d", "M " + (x - 24) + " " + wy + " q 6 -6 12 0 t 12 0 t 12 0")
				pth.setAttribute("fill", "none"); pth.setAttribute("stroke", "#3f6f68"); pth.setAttribute("stroke-width", "2.2"); pth.setAttribute("opacity", "0.75")
				marks.appendChild(pth)
			}
		} else if (t.terrain === "ditch") {
			const ln = svgEl("line")
			ln.setAttribute("x1", x - 27); ln.setAttribute("y1", y + 13); ln.setAttribute("x2", x + 27); ln.setAttribute("y2", y + 13)
			ln.setAttribute("stroke", "#6d6250"); ln.setAttribute("stroke-width", "7"); ln.setAttribute("stroke-dasharray", "10 5")
			marks.appendChild(ln)
		}
	}
	// 壁垒：木墙线
	for (const rp of (view.ramparts || [])) {
		const [wr, wc] = rp.wall.split(",").map(Number)
		const wp = hexCenter(wr, wc)
		for (const p of rp.protect) {
			const [pr, pc] = p.split(",").map(Number)
			const pp = hexCenter(pr, pc)
			const cx = wp.x + (pp.x - wp.x) * 0.45, cy = wp.y + (pp.y - wp.y) * 0.45
			const dx = pp.x - wp.x, dy = pp.y - wp.y
			const len = Math.hypot(dx, dy) || 1
			const ux = dx / len, uy = dy / len
			const px = -uy * 17, py = ux * 17
			for (const [col, wid] of [["#3a2a12", 11], ["#d9b85a", 7]]) {
				const ln = svgEl("line")
				ln.setAttribute("x1", (cx - px).toFixed(1)); ln.setAttribute("y1", (cy - py).toFixed(1))
				ln.setAttribute("x2", (cx + px).toFixed(1)); ln.setAttribute("y2", (cy + py).toFixed(1))
				ln.setAttribute("stroke", col); ln.setAttribute("stroke-width", String(wid)); ln.setAttribute("stroke-linecap", "round")
				marks.appendChild(ln)
			}
		}
	}
	svg.appendChild(marks)

	// 分区层
	const zoneG = svgEl("g"); zoneG.setAttribute("id", "cca_zones"); zoneG.setAttribute("pointer-events", "none"); svg.appendChild(zoneG)
	renderZones()

	// 点击/高亮层
	for (const t of view.tiles) {
		const [r, c] = t.hex.split(",").map(Number)
		const { x, y } = hexCenter(r, c)
		const poly = svgEl("polygon")
		poly.setAttribute("points", hexPoints(x, y))
		poly.setAttribute("class", "cca-hex")
		poly.setAttribute("data-hex", t.hex)
		svg.appendChild(poly)
	}
	const hl = svgEl("g"); hl.setAttribute("id", "cca_hl"); svg.appendChild(hl)
	const unitsG = svgEl("g"); unitsG.setAttribute("id", "cca_units"); svg.appendChild(unitsG)
	map.appendChild(svg)
	renderUnits()
	applyHighlights()
	if (typeof update_map_size === "function") update_map_size(w, h)
}

const TYPE_SHORT = {
	light_infantry: "轻步", light_bow: "弓兵", light_slinger: "投石", auxilia: "辅助",
	warrior: "勇士", medium_infantry: "中步", heavy_infantry: "重步", sacred_band: "圣团",
	silver_shields: "银盾", tenth_legion: "十团", persian_immortals: "不朽",
	light_cavalry: "轻骑", light_bow_cavalry: "弓骑", medium_cavalry: "中骑",
	heavy_cavalry: "重骑", camel: "骆驼", light_chariot: "轻车",
	barbarian_light_chariot: "蛮车", heavy_chariot: "重车", elephant: "战象",
	light_war_machine: "轻械", heavy_war_machine: "重械", companion_cavalry: "伙伴",
}
function renderUnits() {
	const g = document.getElementById("cca_units")
	if (!g) return
	g.innerHTML = ""
	g.style.display = showUnits ? "" : "none"
	for (const u of (view.units || [])) {
		if (!u.hex) continue
		const [r, c] = u.hex.split(",").map(Number)
		const { x, y } = hexCenter(r, c)
		const el = svgEl("g")
		el.setAttribute("data-unit", u.id)
		el.setAttribute("class", "cca-unit" + (u.attacked ? " attacked" : "") + (u.activated ? " activated" : "") + (u.leader ? " leader" : ""))
		el.setAttribute("filter", "url(#ccaShadow)")
		if (u.leader) {
			if (u.attachedTo) {
				// 附属领袖：画在部队上方的金色铭牌，避免整块盖住部队
				const bw = 48, bh = 16
				const plate = svgEl("rect")
				plate.setAttribute("x", x - bw / 2); plate.setAttribute("y", y - 43)
				plate.setAttribute("width", bw); plate.setAttribute("height", bh); plate.setAttribute("rx", 4)
				plate.setAttribute("fill", "url(#gradLd)"); plate.setAttribute("stroke", "#6b4f14"); plate.setAttribute("stroke-width", "1.6")
				el.appendChild(plate)
				const crest = svgEl("path")
				crest.setAttribute("d", "M " + (x - 20) + " " + (y - 31) + " l 4 -6 l 4 6 z")
				crest.setAttribute("fill", "#a3231b"); el.appendChild(crest)
				const nm = svgEl("text")
				nm.setAttribute("x", x + 3); nm.setAttribute("y", y - 31); nm.setAttribute("text-anchor", "middle")
				nm.setAttribute("font-size", "9"); nm.setAttribute("font-weight", "bold"); nm.setAttribute("fill", "#3a2a08")
				nm.textContent = (u.name || "").slice(0, 8)
				el.appendChild(nm)
			} else {
			const bw = 52, bh = 40
			const body = svgEl("rect")
			body.setAttribute("x", x - bw / 2); body.setAttribute("y", y - bh / 2)
			body.setAttribute("width", bw); body.setAttribute("height", bh); body.setAttribute("rx", 9)
			body.setAttribute("fill", "url(#gradLd)"); body.setAttribute("stroke", "#6b4f14"); body.setAttribute("stroke-width", "2.6")
			body.setAttribute("class", "body"); el.appendChild(body)
			const helm = svgEl("path")
			helm.setAttribute("d", "M " + (x - 9) + " " + (y + 4) + " Q " + x + " " + (y - 13) + " " + (x + 9) + " " + (y + 4) + " L " + (x + 9) + " " + (y + 8) + " L " + (x - 9) + " " + (y + 8) + " Z")
			helm.setAttribute("fill", "#6b4f14")
			el.appendChild(helm)
			const crest = svgEl("path")
			crest.setAttribute("d", "M " + x + " " + (y - 11) + " q 11 -6 15 4 q -9 -2 -15 3")
			crest.setAttribute("fill", "#a3231b")
			el.appendChild(crest)
			const nm = svgEl("text")
			nm.setAttribute("x", x); nm.setAttribute("y", y - 13); nm.setAttribute("text-anchor", "middle")
			nm.setAttribute("font-size", "9"); nm.setAttribute("font-weight", "bold"); nm.setAttribute("fill", "#3a2a08")
			nm.textContent = (u.name || "").slice(0, 9)
			el.appendChild(nm)
			}
		} else {
			const st = SIDE_STYLE[u.side] || SIDE_STYLE[1]
			const bw = 64, bh = 50
			const body = svgEl("rect")
			body.setAttribute("x", x - bw / 2); body.setAttribute("y", y - bh / 2)
			body.setAttribute("width", bw); body.setAttribute("height", bh); body.setAttribute("rx", 8)
			body.setAttribute("fill", "url(#" + st.grad + ")"); body.setAttribute("stroke", st.dark); body.setAttribute("stroke-width", "2.2")
			body.setAttribute("class", "body"); el.appendChild(body)
			const hi = svgEl("rect")
			hi.setAttribute("x", x - bw / 2 + 3); hi.setAttribute("y", y - bh / 2 + 2)
			hi.setAttribute("width", bw - 6); hi.setAttribute("height", 7); hi.setAttribute("rx", 4)
			hi.setAttribute("fill", "rgba(255,255,255,.20)"); el.appendChild(hi)
			// 兵种符号（大）
			const kind = TYPE_COLOR[u.type] || "medium"
			const col = SYMBOL_FILL[kind]
			const sx = x - 19, sy = y - 2
			let sym
			if (kind === "light") {
				sym = svgEl("circle"); sym.setAttribute("cx", sx); sym.setAttribute("cy", sy); sym.setAttribute("r", 12)
			} else if (kind === "heavy") {
				sym = svgEl("rect"); sym.setAttribute("x", sx - 11); sym.setAttribute("y", sy - 11)
				sym.setAttribute("width", 22); sym.setAttribute("height", 22); sym.setAttribute("rx", 2)
			} else {
				sym = svgEl("polygon")
				sym.setAttribute("points", sx + "," + (sy - 13) + " " + (sx + 12) + "," + (sy + 10) + " " + (sx - 12) + "," + (sy + 10))
			}
			sym.setAttribute("fill", col); sym.setAttribute("stroke", "#ffffff"); sym.setAttribute("stroke-width", "3")
			el.appendChild(sym)
			// 兵种中文简称
			const lab = svgEl("text")
			lab.setAttribute("x", x + 10); lab.setAttribute("y", y + 4); lab.setAttribute("text-anchor", "middle")
			lab.setAttribute("font-size", "14"); lab.setAttribute("font-weight", "bold"); lab.setAttribute("fill", st.text)
			lab.setAttribute("stroke", "rgba(0,0,0,.6)"); lab.setAttribute("stroke-width", "3"); lab.setAttribute("paint-order", "stroke")
			lab.setAttribute("class", "ab")
			lab.textContent = TYPE_SHORT[u.type] || TYPE_AB[u.type] || ""
			el.appendChild(lab)
			// 兵力数字（右上角徽章）
			const badge = svgEl("circle")
			badge.setAttribute("cx", x + 23); badge.setAttribute("cy", y - 17); badge.setAttribute("r", 10.8)
			badge.setAttribute("fill", "#f3e2a0"); badge.setAttribute("stroke", "#4a3208"); badge.setAttribute("stroke-width", "1.6")
			el.appendChild(badge)
			const num = svgEl("text")
			num.setAttribute("x", x + 23); num.setAttribute("y", y - 13); num.setAttribute("text-anchor", "middle")
			num.setAttribute("font-size", "13"); num.setAttribute("font-weight", "bold"); num.setAttribute("fill", "#2a1e08")
			num.textContent = String(u.blocks || 0)
			el.appendChild(num)
		}
		g.appendChild(el)
	}
}

function findHexEl(hex) {
	if (!svg) return null
	return svg.querySelector('polygon[data-hex="' + hex + '"]')
}
function applyHighlights() {
	if (!svg) return
	svg.querySelectorAll(".hl-candidate,.hl-activated,.hl-reach,.hl-attack,.hl-moving,.hl-target").forEach(el => {
		el.classList.remove("hl-candidate", "hl-activated", "hl-reach", "hl-attack", "hl-moving", "hl-target")
	})
	const h = (view && view.highlights) || {}
	const add = (hex, cls) => { const el = findHexEl(hex); if (el) el.classList.add(cls) }
	for (const hex of (h.candidates || [])) add(hex, "hl-candidate")
	for (const hex of (h.activated || [])) add(hex, "hl-activated")
	for (const hex of (h.reach || [])) add(hex, "hl-reach")
	for (const hex of (h.recentTarget || [])) add(hex, "hl-target")
	for (const a of (h.attack || [])) add(a.hex, "hl-attack")
	if (h.advance) add(h.advance, "hl-target")
	if (h.evade) add(h.evade, "hl-target")
	if (h.moving) add(h.moving, "hl-moving")
	// 攻击方
	if (view.currentAttacker) {
		const el = svg.querySelector('[data-unit="' + view.currentAttacker + '"] rect')
		if (el) el.setAttribute("stroke", "#ffd34d")
	}
}

// ============================================================
// UI
// ============================================================
function renderRoles() {
	if (!view || !view.armies) return
	for (const s of [1, 2]) {
		const el = document.getElementById("role_Side_" + s)
		const nm = el && el.querySelector(".role_name")
		if (nm) { nm.textContent = view.armies[s].army || ("Side " + s); nm.title = "Side " + s }
	}
}

function renderUI() {
	if (!view) return
	const acts = view.actions || {}
	const me = view.playerSide
	hideTip()
	const st = document.getElementById("cca_status")
	if (st) {
		const b = view.banners || {}
		const tgt = view.bannerTarget || {}
		st.innerHTML = "第 " + view.turn + " 回合 · " + esc(view.armies[view.active === "Side 2" ? 2 : 1]?.army || "") +
			"　🏴 " + (b[1] || 0) + "/" + (tgt[1] || 5) + " vs " + (b[2] || 0) + "/" + (tgt[2] || 5) +
			"　牌堆 " + view.deckCount + "　◆ " + esc(view.prompt || "")
	}
	// 手牌
	const handEl = document.getElementById("cca_hand")
	if (handEl) {
		const keepScroll = handEl.scrollLeft
		handEl.innerHTML = ""
		const hand = (view.hand && view.hand[me]) || []
		const playable = acts.play_card || []
		for (let i = 0; i < hand.length; i++) {
			const card = hand[i]
			if (!card) continue
			const d = document.createElement("div")
			const z = card.zone
			d.className = "cca-card" + (z ? " zone-" + z : "") + (playable.includes(i) ? "" : " dim")
			d.innerHTML = '<div class="cname">' + esc(card.cn || card.name) + '</div><div class="ctext">' + esc(card.text || "") + "</div>"
			d.onmouseenter = () => showTip(card)
			d.onmouseleave = hideTip
			d.onclick = () => { if (IS_MOBILE && tipOpen()) { hideTip(); return } if (playable.includes(i)) sendAction("play_card", i) }
			handEl.appendChild(d)
		}
		handEl.scrollLeft = keepScroll
	}
	// 动作按钮
	const actsDiv = document.getElementById("actions")
	if (actsDiv) {
		actsDiv.replaceChildren()
		const defs = [
			["done_selecting", "完成选择"], ["skip_move", "跳过移动"], ["skip_attack", "跳过攻击"],
			["end_turn", "结束回合"], ["end_combat", "结束战斗"], ["evade", "回避"], ["stand", "不回避"],
			["first_strike", "打出先发制人"], ["stand_first_strike", "不打"], ["skip_advance", "不推进"],
			["skip_bonus", "不额外近战"], ["skip_cav_move", "不追击"], ["cancel_attack", "取消选择"], ["undo", "撤销"],
		]
		for (const [a, label] of defs) if (a in acts) action_button(a, label)
		for (const a of ["choose_zone", "choose_officer", "advance", "breakthrough", "bonus_battle", "cav_move", "attack", "move_unit", "activate", "select_unit", "select_attacker", "deactivate", "choose_leader", "play_card"]) {
			if (!(a in acts)) continue
			if (["play_card", "activate", "select_unit", "select_attacker", "deactivate", "choose_leader"].includes(a)) continue
			// 带参按钮：格子/目标类由地图点击处理，这里只为 advance/breakthrough/bonus/cav/attack 提供文字按钮
			if (["advance", "breakthrough", "bonus_battle", "cav_move", "attack"].includes(a)) {
				const arr = Array.isArray(acts[a]) ? acts[a] : [acts[a]]
				for (const arg of arr.slice(0, 8)) {
					const label = a === "advance" ? "推进 " + arg : a === "bonus_battle" ? "额外近战 " + arg : a === "cav_move" ? "追击 " + arg : a === "breakthrough" ? "突破 " + arg : "攻击 " + arg
					action_button_with_argument(a, arg, label)
				}
			}
		}
	}
	renderRoles()
	renderTurnInfo()
	renderBanners()
	renderObjectives()
	renderCombatLog()
}

function renderTurnInfo() {
	const el = document.getElementById("cca_turninfo")
	if (!el || !view) return
	const hl = view.handLimit || {}
	const mine = view.playerSide === "Side 1" ? 1 : 2
	el.innerHTML = "剧本：<b>" + esc(view.scenario || "") + "</b>　手牌 " +
		((view.hand && view.hand[view.playerSide]) ? view.hand[view.playerSide].length : 0) + "/" + (hl[mine] || "?") +
		"　牌堆 " + (view.deckCount || 0)
}
function renderBanners() {
	const el = document.getElementById("cca_banners")
	if (!el || !view) return
	const b = view.banners || {}, t = view.bannerTarget || {}
	const row = (s, cls) => '<div class="row ' + cls + '"><span class="flag">🏴</span><span class="army">' + esc(view.armies[s].army) + "</span>" +
		'<span class="track"><span class="fill" style="width:' + Math.min(100, Math.round((b[s] || 0) / (t[s] || 1) * 100)) + '%"></span></span>' +
		'<span class="num">' + (b[s] || 0) + "/" + (t[s] || 5) + "</span></div>"
	el.innerHTML = '<div class="cca-panel-title">胜利旗帜</div>' + row(1, "s1") + row(2, "s2")
}
function renderObjectives() {
	const el = document.getElementById("cca_objectives")
	if (!el || !view) return
	const rules = (view.scenarioRules || "").replace(/^Special Rules:\s*/, "")
	let html = '<div class="cca-panel-title">剧本特殊规则</div>'
	html += '<div class="ruletext">' + (rules ? esc(rules) : "（无特殊规则）") + "</div>"
	el.innerHTML = html
}
function diceChips(dice) {
	return (dice || []).map(d => '<span class="die die-' + d + '">' + dieGlyph(d) + "</span>").join("")
}
function renderCombatLog() {
	const el = document.getElementById("cca_combatlog")
	if (!el || !view) return
	const chain = view.combatChain || []
	let html = '<div class="cca-panel-title">战斗记录</div>'
	if (!chain.length) html += '<div class="cl-line" style="color:#999;font-style:italic">（暂无战斗）</div>'
	for (const c of chain) {
		const att = (view.units || []).find(u => u.id === c.att) || {}
		const def = (view.units || []).find(u => u.id === c.def) || {}
		const attSide = (c.attSide || att.side) === 1 ? "s1" : "s2"
		const attName = c.attName || TYPE_CN[att.type] || att.name || "?"
		const defName = c.defName || TYPE_CN[def.type] || def.name || "?"
		html += '<div class="cl-line"><span class="' + attSide + '">' + esc(attName) + "</span>" +
			" <span style='color:#8a8274'>→</span> " + esc(defName) +
			' <span style="color:#8a8274">【' + esc(c.tag || "") + "】</span></div>"
		html += '<div class="dice">' + diceChips(c.dice) + "</div>"
		html += '<div class="cl-line">命中 ' + (c.hits || 0) + "，旗帜 " + (c.flags || 0) + (c.killed ? "，<b>消灭</b>" : "") + "</div>"
	}
	el.innerHTML = html
}
function dieGlyph(d) {
	return { light: "●", medium: "▲", heavy: "■", leader: "♛", flag: "⚑", sword: "⚔" }[d] || "?"
}

// ============================================================
// 日志
// ============================================================
function logSideClass(text) {
	if (!view || !view.armies) return ""
	const a1 = view.armies[1].army || "", a2 = view.armies[2].army || ""
	const in1 = a1 && text.includes(a1), in2 = a2 && text.includes(a2)
	if (in1 && !in2) return "cca-log-s1"
	if (in2 && !in1) return "cca-log-s2"
	return ""
}
function formatLogText(text) {
	let s = esc(text)
	s = s.replace(/(绿圆|蓝三角|红方|头盔|旗帜|剑)/g, m => {
		const key = { "绿圆": "light", "蓝三角": "medium", "红方": "heavy", "头盔": "leader", "旗帜": "flag", "剑": "sword" }[m]
		return '<span class="cca-log-dice"><span class="die die-' + key + '">' + dieGlyph(key) + "</span></span>"
	})
	s = s.replace(/「([^」]+)」/g, '<span class="cca-log-card">「$1」</span>')
	return s
}
function on_log(text, index) {
	const logEl = document.getElementById("log")
	if (!logEl) return
	const div = document.createElement("div")
	if (/^T\d+\s*━/.test(text)) {
		const cls = logSideClass(text)
		div.className = "cca-log-turn" + (cls === "cca-log-s1" ? " s1" : cls === "cca-log-s2" ? " s2" : "")
		div.textContent = text.replace(/^T\d+\s*/, "")
	} else {
		div.className = logSideClass(text)
		div.innerHTML = formatLogText(text)
	}
	logEl.appendChild(div)
}

// 手牌栏拖动（桌面/移动端均可，从状态条拖动；双击复位）
function setupBarDrag() {
	const bar = document.getElementById("cca_bar")
	const handle = document.getElementById("cca_status")
	if (!bar || !handle) return
	if (IS_MOBILE) { bar.style.left = ""; bar.style.top = ""; bar.style.bottom = ""; bar.style.transform = ""; return }
	handle.title = "拖动此处移动手牌栏（双击复位）"
	let drag = null
	const clampPos = (l, t, w, h) => {
		l = Math.max(0, Math.min(window.innerWidth - w, l))
		t = Math.max(0, Math.min(window.innerHeight - h, t))
		return { l, t }
	}
	const start = (x, y) => {
		const r = bar.getBoundingClientRect()
		bar.style.width = r.width + "px"
		bar.style.right = "auto"
		bar.style.bottom = "auto"
		bar.style.left = r.left + "px"
		bar.style.top = r.top + "px"
		bar.style.transform = "none"
		drag = { sx: x, sy: y, left: r.left, top: r.top, w: r.width, h: r.height, l: r.left, t: r.top }
		bar.classList.add("dragging")
	}
	const move = (x, y) => {
		if (!drag) return
		const p = clampPos(drag.left + x - drag.sx, drag.top + y - drag.sy, drag.w, drag.h)
		drag.l = p.l; drag.t = p.t
		bar.style.left = p.l + "px"
		bar.style.top = p.t + "px"
	}
	const end = () => {
		if (!drag) return
		if (!IS_MOBILE) {
			try { localStorage.setItem("cca_bar_pos", JSON.stringify({ left: drag.l, top: drag.t })) } catch (e) { }
		}
		drag = null
		bar.classList.remove("dragging")
	}
	bar.addEventListener("mousedown", ev => {
		if (ev.target && ev.target.closest && ev.target.closest(".cca-card")) return
		ev.preventDefault(); start(ev.clientX, ev.clientY)
	})
	document.addEventListener("mousemove", ev => { if (drag) move(ev.clientX, ev.clientY) })
	document.addEventListener("mouseup", end)
	handle.addEventListener("touchstart", ev => {
		const t = ev.touches[0]; if (!t) return
		ev.preventDefault(); start(t.clientX, t.clientY)
	}, { passive: false })
	handle.addEventListener("touchmove", ev => {
		const t = ev.touches[0]; if (!t) return
		ev.preventDefault(); move(t.clientX, t.clientY)
	}, { passive: false })
	handle.addEventListener("touchend", end)
	handle.addEventListener("touchcancel", end)
	handle.addEventListener("dblclick", () => {
		bar.style.left = ""; bar.style.top = ""; bar.style.right = ""; bar.style.bottom = ""
		bar.style.width = ""; bar.style.transform = ""
		try { localStorage.removeItem("cca_bar_pos") } catch (e) { }
	})
	// 恢复桌面端上次位置（窗口尺寸变化时夹回可见区域）
	if (!IS_MOBILE) {
		try {
			const p = JSON.parse(localStorage.getItem("cca_bar_pos"))
			if (p && isFinite(p.left) && isFinite(p.top)) {
				const c = clampPos(p.left, p.top, Math.min(700, window.innerWidth), 180)
				bar.style.right = "auto"; bar.style.bottom = "auto"
				bar.style.left = c.l + "px"; bar.style.top = c.t + "px"
				bar.style.transform = "none"
			}
		} catch (e) { }
	}
}

function on_prompt(text) { return esc(text || "") }

function on_init() {
	document.body.classList.add(IS_MOBILE ? "cca-mobile" : "cca-desktop")
	let bar = document.getElementById("cca_bar")
	if (!bar) {
		bar = document.createElement("div")
		bar.id = "cca_bar"
		bar.innerHTML = '<div id="cca_status"></div><div id="cca_hand"></div>'
		document.body.appendChild(bar)
	}
	if (!document.getElementById("cca_cardtip")) {
		const tip = document.createElement("div")
		tip.id = "cca_cardtip"
		document.body.appendChild(tip)
	}
	document.addEventListener("click", ev => {
		if (suppressTap) { suppressTap = false; return }
		// 移动端长按预览打开时，第一次点击只关闭预览
		if (IS_MOBILE && tipOpen()) { hideTip(); return }
		const t = ev.target
		if (!t || !t.closest) return
		hideTip()
		const unitEl = t.closest("[data-unit]")
		if (unitEl) { unitClicked(unitEl.getAttribute("data-unit")); return }
		const hexEl = t.closest("[data-hex]")
		if (hexEl) { hexClicked(hexEl.getAttribute("data-hex")); return }
	})
	const tr = document.getElementById("cca_toggle_rules")
	if (tr) tr.onclick = () => {
		const o = document.getElementById("cca_objectives")
		if (o) o.style.display = o.style.display === "block" ? "none" : "block"
	}
	const th = document.getElementById("cca_toggle_help")
	if (th) th.onclick = () => {
		alert("卡牌效果：把鼠标停在手牌上可查看完整说明。\n\n流程：出牌 → 选择激活部队 → 移动 → 战斗 → 结束回合。")
	}
	setupToolbar()
	setupHoverStatus()
	setupBarDrag()
	document.addEventListener("mouseover", ev => {
		const el = ev.target && ev.target.closest ? ev.target.closest(".cca-log-card") : null
		if (!el || !view || !view.cardInfo) return
		const name = el.textContent.replace(/[「」]/g, "")
		const info = view.cardInfo[name]
		if (info) showTip({ cn: info.cn, text: info.text })
	}, { passive: true })
	document.addEventListener("mouseout", ev => {
		if (IS_MOBILE) return
		if (ev.target && ev.target.closest && ev.target.closest(".cca-log-card")) hideTip()
	}, { passive: true })
	if (IS_MOBILE) setupMobile()
}

function unitClicked(id) {
	if (!view) return
	const acts = view.actions || {}
	// 点击敌方算子 = 直接攻击（与点击目标格等价）
	const uu = (view.units || []).find(x => x.id === id)
	if (uu && Array.isArray(acts.attack)) {
		const arg = acts.attack.find(a => String(a).split("_")[1] === uu.hex)
		if (arg) { sendAction("attack", arg); return }
	}
	for (const verb of ["select_attacker", "select_unit", "activate", "choose_leader", "deactivate", "desquare"]) {
		const arr = acts[verb]
		if (Array.isArray(arr) && arr.includes(id)) { sendAction(verb, id); return }
	}
	// 点击当前攻击者 = 取消
	if (acts.cancel_attack) { sendAction("cancel_attack"); return }
}
function hexClicked(hex) {
	if (!view) return
	const acts = view.actions || {}
	const tryList = (verb, match) => {
		const arr = acts[verb]
		if (!Array.isArray(arr)) return false
		for (const arg of arr) if (match(String(arg))) { sendAction(verb, arg); return true }
		return false
	}
	if (tryList("move_unit", a => a.split("_")[1] === hex)) return
	if (tryList("attack", a => a.split("_")[1] === hex)) return
	if (tryList("bonus_battle", a => a === hex)) return
	if (tryList("breakthrough", a => a === hex)) return
	if (tryList("cav_move", a => a === hex)) return
	if (tryList("advance", a => a.endsWith("_" + hex))) return
}

function on_update() {
	if (!view) return
	document.body.classList.toggle("cca-s1-turn", view.active === "Side 1")
	document.body.classList.toggle("cca-s2-turn", view.active === "Side 2")
	const rpJson = JSON.stringify(view.ramparts || [])
	if (!svg || !view.tiles || view.tiles.length !== (svg.querySelectorAll("polygon.cca-hex").length) || rpJson !== lastRampartsJson) {
		lastRampartsJson = rpJson
		renderMap()
	} else { renderUnits(); applyHighlights() }
	renderUI()
}

// 移动端：长按放大卡牌、双击空白缩放、轻点空白收起侧栏
function setupMobile() {
	document.body.classList.add("cca-mobile")
	const aside = document.querySelector("aside")
	if (aside) aside.hidden = true
	setupMobileSidebar()
	setupMobileTouch()
}
function setupMobileSidebar() {
	const aside = document.querySelector("aside")
	const main = document.querySelector("main")
	if (!aside || !main) return
	let tapT0 = 0
	main.addEventListener("touchstart", () => { tapT0 = Date.now() }, { passive: true })
	main.addEventListener("touchend", ev => {
		if (aside.hidden || Date.now() - tapT0 >= 200) return
		const t = ev.target
		if (t && t.closest && t.closest("svg polygon,svg g[data-unit]")) return
		aside.hidden = true
	}, { passive: true })
}
function setupMobileTouch() {
	let timer = null, pressX = 0, pressY = 0
	const cancel = () => { if (timer) { clearTimeout(timer); timer = null } }
	const infoByName = name => {
		if (!view || !view.cardInfo) return null
		return view.cardInfo[name] || Object.values(view.cardInfo).find(x => x.cn === name) || null
	}
	document.addEventListener("touchstart", ev => {
		suppressTap = false
		cancel()
		const t = ev.target
		if (!t || !t.closest) return
		let tipCard = null
		const handCard = t.closest(".cca-card")
		const logCard = handCard ? null : t.closest(".cca-log-card")
		if (handCard) {
			const idx = Array.prototype.indexOf.call(handCard.parentNode.children, handCard)
			const hand = (view.hand && view.hand[view.playerSide]) || []
			tipCard = hand[idx] || null
		} else if (logCard) {
			const name = logCard.textContent.replace(/[「」]/g, "")
			tipCard = infoByName(name)
		}
		if (!tipCard) return
		const pt = ev.touches && ev.touches[0]
		if (!pt) return
		pressX = pt.clientX; pressY = pt.clientY
		timer = setTimeout(() => {
			timer = null
			showTip(tipCard)
			suppressTap = true
		}, 450)
	}, { passive: true })
	document.addEventListener("touchmove", ev => {
		if (!timer) return
		const pt = ev.touches && ev.touches[0]
		if (!pt) return
		if (Math.hypot(pt.clientX - pressX, pt.clientY - pressY) > 12) cancel()
	}, { passive: true })
	document.addEventListener("touchend", () => cancel(), { passive: true })
	document.addEventListener("touchcancel", () => { cancel(); hideTip() }, { passive: true })
	document.addEventListener("contextmenu", ev => {
		const t = ev.target
		if (t && t.closest && t.closest("#cca_bar, .cca-log-card, #cca_cardtip")) ev.preventDefault()
	}, { passive: false })
	// 双击地图空白：切换缩放
	let lastTap = 0
	document.addEventListener("touchend", ev => {
		const t = ev.target
		if (t && t.closest && (t.closest(".cca-card") || t.closest(".cca-log-card") || t.closest("[data-hex]") || t.closest("[data-unit]") || t.closest("#toolbar") || t.closest("#actions") || t.closest("#cca_bar") || t.closest("aside") || t.closest("header"))) { lastTap = 0; return }
		const now = Date.now()
		if (now - lastTap < 300) {
			lastTap = 0
			if (typeof toggle_zoom === "function") { toggle_zoom(); suppressTap = true }
		} else lastTap = now
	}, { passive: true })
}
