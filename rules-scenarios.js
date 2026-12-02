// CCA 剧本特殊规则（41 条）——由 rules.js 挂载
"use strict"

module.exports = function (ctx) {
	const G = ctx.game
	const H = ctx.helpers
	const HOOKS = ctx.SCENARIO_HOOKS
	const {
		log, unitName, sideArmy, findUnit, unitsAt, unitAt, adjacent, hexNeighbors, terrainInfo,
		awardBanner, killLeader, killUnit, checkVictory, rollDice, diceCn, UNIT_TYPES,
	} = H
	function g() { return G() }

	// ---------- 通用工具 ----------
	function camps() {
		return Object.keys(g().tiles).filter(h => g().tiles[h] === "fortified camp").map(h => {
			const [r] = h.split(",").map(Number)
			return { hex: h, owner: r <= 4 ? 2 : 1 }
		})
	}
	function campsOf(side) { return camps().filter(c => c.owner === side) }
	function unitsOnHexes(hexes, side) {
		// 只有部队能控制营地/丘陵，单独指挥官不算
		return g().units.filter(u => u.hex && !u.leader && hexes.includes(u.hex) && (!side || u.side === side))
	}
	function sideOfArmy(name) {
		for (const s of [1, 2]) if (g().sides[s].army === name) return s
		return 0
	}
	function removeCampTerrain(hex) {
		delete g().tiles[hex]
		const t = (g().mapInfo.tiles || []).find(x => x.hex === hex)
		if (t) t.terrain = "open terrain"
	}
	function leaderByName(name) {
		return g().units.find(u => u.leader && u.name === name)
	}
	function setObjective(text, side) {
		g().objectives[side || "neutral"] = text
	}
	function zoneOfHex(hex) {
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
	function zoneLabelOf(z) { return z === "left" ? "左翼" : z === "right" ? "右翼" : "中央" }

	// ============================================================
	// 通用：领袖阵亡的手牌惩罚（Hellespont 之外也生效，规则书未写则按 Java）
	// ============================================================
	// 已在 rules.js killLeader 内处理手牌上限；这里处理剧本即时胜负

	// ============================================================
	// 剧本钩子
	// ============================================================
	const R = {}

	// 1. Castulo - 211 BC
	R["Castulo - 211 BC"] = {
		onLeaderKilled(game, ldr) {
			if (ldr.name === "Publius Scipio") {
				log("　Publius Scipio 阵亡：迦太基立即获胜！")
				game.state = "game_over"; game.active = "None"; game.undo = []; game.result = "Side 1"
				game.victory = sideArmy(1) + " 获胜！（Publius Scipio 阵亡）"
			}
		},
		exitAllowed(game, u) { return u.side === 2 },
		onExit(game, u) {
			awardBanner(u.side, 1, "从迦太基底线离场")
			u.hex = null
		},
	}

	// 2. Baecula - 208 BC
	R["Baecula - 208 BC"] = {
		onUnitEnter(game, u) {
			if (!u || u.side !== 2) return
			const c = campsOf(1).find(c => c.hex === u.hex)
			if (c && !game.flags.baeculaCamp) {
				game.flags.baeculaCamp = true
				awardBanner(2, 1, "占领迦太基营地")
			}
		},
	}

	// 3. Utica: Rebel Camp - 241 BC（营地占领/失去：双方按控制数量得/失旗帜）
	R["Utica: Rebel Camp - 241 BC"] = {
		setup(game) {
			game.flags.uticaCamp = { 1: 0, 2: 2 }
			awardBanner(2, 2, "初始控制 3 个营地")
		},
		onTurnEnd(game, side) {
			const allCamps = camps().map(c => c.hex)
			for (const s of [1, 2]) {
				const held = unitsOnHexes(allCamps, s).length
				const should = held >= 3 ? 2 : held >= 1 ? 1 : 0
				const cur = game.flags.uticaCamp[s] || 0
				if (should !== cur) {
					game.flags.uticaCamp[s] = should
					if (should > cur) awardBanner(s, should - cur, "营地控制 +" + (should - cur))
					else {
						game.banners[s] = Math.max(0, game.banners[s] - (cur - should))
						log("　" + sideArmy(s) + " 失去 " + (cur - should) + " 个营地旗帜")
					}
				}
			}
		},
	}

	// 4. Hannibal's Camp - 238 BC
	R["Hannibal's Camp - 238 BC"] = {
		onLeaderKilled(game, ldr) {
			if (ldr.name === "Hannibal") {
				log("　Hannibal 阵亡：叛军立即获胜！")
				game.state = "game_over"; game.active = "None"; game.undo = []; game.result = "Side 2"
				game.victory = sideArmy(2) + " 获胜！（Hannibal 阵亡）"
			}
		},
	}

	// 5. Crimissos River / 15. Leuctra：圣团（单位表已含能力）
	R["Crimissos River - 341 BC"] = {}
	R["Leuctra - 371 BC"] = {}

	// 6. Asculum - 279 BC：开局双方各放置 2 名指挥官
	R["Asculum - 279 BC"] = {
		setup(game) {
			for (const d of (game.mapInfo.dynamic || [])) {
				if (!d.leader) continue
				const own = game.units.filter(u => u.side === d.side && u.hex && !u.leader)
				if (!own.length) continue
				const base = own[Math.floor(own.length / 2)]
				const [r, c] = base.hex.split(",").map(Number)
				let spot = null
				for (const [nr, nc] of hexNeighbors(r, c)) {
					const h = nr + "," + nc
					if (game.units.some(u => u.hex === h && u.leader)) continue
					if (game.units.some(u => u.hex === h && !u.leader)) continue
					spot = h; break
				}
				if (!spot) continue
				const ldr = { id: "led" + game.units.length, side: d.side, type: "leader", leader: true, name: d.leader, hex: spot, row: +spot.split(",")[0], col: +spot.split(",")[1], blocks: 1, maxBlocks: 1, attachedTo: null, moved: false, activated: false }
				game.units.push(ldr)
				const u2 = unitAt(spot)
				if (u2) { u2.attachedLeader = ldr.id; ldr.attachedTo = u2.id }
				log("　" + ldr.name + " 进入战场（" + spot + "）")
			}
		},
	}

	// 7. Gabiene - 316 BC：银盾兵 + 安提柯占领欧迈尼斯营地 +1
	R["Gabiene - 316 BC"] = {
		onUnitEnter(game, u) {
			if (u.side !== 1 || game.flags.gabieneCamp) return
			const c = campsOf(2).find(c => c.hex === u.hex)
			if (c) { game.flags.gabieneCamp = true; awardBanner(1, 1, "占领欧迈尼斯营地") }
		},
	}

	// 8/9/12/13/14. Alexander 剧本：亚历山大 +1 近战骰（setup 统一处理）
	const ALEX = ["Granicus - 334 BC", "Gaugamela - 333 BC", "Hydaspes - 326 BC", "Issus - 333 BC", "Jaxartes - 328 BC"]
	for (const scn of ALEX) R[scn] = R[scn] || {}
	for (const scn of ALEX) {
		const prev = R[scn]
		R[scn] = Object.assign({}, prev, {
			setup(game) {
				if (prev.setup) prev.setup(game)
				const a = leaderByName("Alexander")
				if (a) a.bonusDice = 1
			},
		})
	}
	// Granicus：波斯总督领袖只对附属部队生效（简化：Leadership 卡只能激活附属部队）
	R["Granicus - 334 BC"].satraps = true
	// Issus：不朽者可远程（单位表已含 range3）

	// 10. Hellespont - 323 BC：领袖全灭即胜；领袖阵亡手牌惩罚
	R["Hellespont - 323 BC"] = {
		onLeaderKilled(game, ldr, killerSide) {
			const mine = game.units.filter(u => u.side === ldr.side && u.leader && u.hex)
			if (!mine.length) {
				const winner = ldr.side === 1 ? 2 : 1
				log("　" + sideArmy(ldr.side) + " 两名指挥官全部阵亡：" + sideArmy(winner) + " 获胜！")
				game.state = "game_over"; game.active = "None"; game.undo = []; game.result = "Side " + winner
				game.victory = sideArmy(winner) + " 获胜！（敌方指挥官全灭）"
			}
		},
	}

	// 11. Heraclea：罗马步兵对大象不能忽视旗帜（rules.js 已实现）

	// 17. Clusium：罗马占据高卢营地 → 罗马回合开始时移除；3 个全移除 → +1
	R["Clusium - 225 BC"] = {
		onTurnStart(game, side) {
			if (side !== 2) return
			const cs = camps()
			for (const c of cs) {
				if (unitsOnHexes([c.hex], 2).length) {
					removeCampTerrain(c.hex)
					game.flags.clusiumRemoved = (game.flags.clusiumRemoved || 0) + 1
					log("　罗马部队占据高卢营地：营地被移除（" + game.flags.clusiumRemoved + "/3）")
				}
			}
			if (game.flags.clusiumRemoved >= 3 && !game.flags.clusiumBanner) {
				game.flags.clusiumBanner = true
				awardBanner(2, 1, "移除全部高卢营地")
			}
		},
	}

	// 18. Telamon：回合结束丘陵控制 → 2 旗（可转移）
	R["Telamon - 225 BC"] = {
		onTurnEnd(game) {
			const hill = Object.keys(game.tiles).filter(h => terrainInfo(h) && terrainInfo(h).hill)
			const c1 = unitsOnHexes(hill, 1).length
			const c2 = unitsOnHexes(hill, 2).length
			const holder = game.flags.telamonHolder || 0
			if (c1 > c2) {
				if (holder !== 1) {
					if (holder) game.banners[holder] = Math.max(0, game.banners[holder] - 2)
					game.flags.telamonHolder = 1; awardBanner(1, 2, "丘陵控制")
				}
			} else if (c2 > c1) {
				if (holder !== 2) {
					if (holder) game.banners[holder] = Math.max(0, game.banners[holder] - 2)
					game.flags.telamonHolder = 2; awardBanner(2, 2, "丘陵控制")
				}
			} else if (holder) {
				game.banners[holder] = Math.max(0, game.banners[holder] - 2)
				game.flags.telamonHolder = 0
				log("　丘陵控制持平：" + sideArmy(holder) + " 失去 2 个丘陵旗帜")
			}
		},
	}

	// 19/20. Arausia / Scirthaea：日耳曼部队占据任一营地 → +1（离开/被消灭则失去；两营地也只算1）
	for (const scn of ["Arausia - 105 BC", "Scirthaea - 103 BC"]) {
		R[scn] = {
			onTurnEnd(game) {
				const held = unitsOnHexes(camps().map(c => c.hex), 1).length > 0
				if (held && !game.flags.germanCamp) { game.flags.germanCamp = true; awardBanner(1, 1, "占据罗马营地") }
				else if (!held && game.flags.germanCamp) {
					game.flags.germanCamp = false
					game.banners[1] = Math.max(0, game.banners[1] - 1)
					log("　日耳曼部队失去罗马营地：失去 1 个旗帜")
				}
			},
		}
	}

	// 23. Mount Vesuvius：奴隶回合开始时占据罗马营地 → +1 永久，移除营地
	R["Mount Vesuvius - 73 BC"] = {
		onTurnStart(game, side) {
			if (side !== 1) return
			for (const c of campsOf(2)) {
				if (unitsOnHexes([c.hex], 1).length) {
					removeCampTerrain(c.hex)
					awardBanner(1, 1, "占据罗马营地")
				}
			}
		},
	}

	// 27. Mummius' Defeat：罗马回合开始时占据 2+ 奴隶营地 → +1 永久，移除营地
	R["Mummius' Defeat - 72 BC"] = {
		onTurnStart(game, side) {
			if (side !== 2) return
			const held = campsOf(1).filter(c => unitsOnHexes([c.hex], 2).length)
			if (held.length >= 2) {
				for (const c of held) removeCampTerrain(c.hex)
				awardBanner(2, 1, "占据 2 个奴隶营地")
			}
		},
	}

	// 28. Bruttium：奴隶步兵从罗马底线离场 → +1；沟渠
	R["Bruttium - 71 BC"] = {
		exitAllowed(game, u) { return u.side === 1 && UNIT_TYPES[u.type].foot },
		onExit(game, u) {
			awardBanner(1, 1, "奴隶步兵离场")
			u.hex = null
		},
	}

	// 29. Camalatrum：罗马占据营地 → +1（保持）
	R["Camalatrum - 71 BC"] = {
		onTurnEnd(game) {
			const held = unitsOnHexes(camps().map(c => c.hex), 2).length > 0
			if (held && !game.flags.romanCamp) { game.flags.romanCamp = true; awardBanner(2, 1, "占据营地") }
			else if (!held && game.flags.romanCamp) {
				game.flags.romanCamp = false
				game.banners[2] = Math.max(0, game.banners[2] - 1)
				log("　罗马部队失去营地：失去 1 个旗帜")
			}
		},
	}

	// 30. Silarus：奴隶占据营地 → +1（保持）；最后一排撤退直接消灭
	R["Silarus - 71 BC"] = {
		onTurnEnd(game) {
			const held = unitsOnHexes(camps().map(c => c.hex), 1).length > 0
			if (held && !game.flags.slaveCamp) { game.flags.slaveCamp = true; awardBanner(1, 1, "占据营地") }
			else if (!held && game.flags.slaveCamp) {
				game.flags.slaveCamp = false
				game.banners[1] = Math.max(0, game.banners[1] - 1)
				log("　奴隶部队失去营地：失去 1 个旗帜")
			}
		},
		lastRowRetreat: 1,
	}

	// 32. Picenum：罗马两军（Lentulus / Gellius）——一张卡只能激活一军；奴隶从罗马底线离场得旗
	R["Picenum - 72 BC"] = {
		setup(game) {
			let l = 0, g = 0
			for (const u of game.units) {
				if (u.side !== 2) continue
				u.army = (u.col > 6 ? "L" : "G")
				if (u.army === "L") l++; else g++
			}
			log("　罗马两军：Lentulus " + l + " / Gellius " + g)
		},
		exitAllowed(game, u) { return u.side === 1 },
		onExit(game, u) { awardBanner(1, 1, "奴隶从罗马底线离场"); u.hex = null },
	}

	// 31. River Sabis：占据敌方营地/壁垒 → +1 永久，移除
	R["River Sabis - 57 BC"] = {
		onUnitEnter(game, u) {
			const enemyCamp = camps().find(c => c.owner !== u.side && c.hex === u.hex)
			if (enemyCamp && !game.flags.sabisCamp) {
				game.flags.sabisCamp = true
				removeCampTerrain(enemyCamp.hex)
				awardBanner(u.side, 1, "占领敌方营地")
			}
		},
	}

	// 35. Lake Trasimenus：罗马手牌成长 2→3→4
	R["Lake Trasimenus - 217 BC"] = {
		setup(game) {
			game.handLimit[2] = 2
			game.hands[2] = game.hands[2].slice(0, 2)
			game.flags.trasimenusStep = 0
		},
		onTurnEnd(game, side) {
			if (side !== 2) return
			const step = game.flags.trasimenusStep || 0
			if (step < 2) {
				game.flags.trasimenusStep = step + 1
				game.handLimit[2] = Math.min(4, game.handLimit[2] + 1)
				log("　罗马手牌上限提升到 " + game.handLimit[2])
			}
		},
	}

	// 36. Foraging Party：罗马回合结束，某区域无不列颠部队 → +1（可失去）
	R["Foraging Party - 54 BC"] = {
		setup(game) { game.flags.forage = { left: 0, center: 0, right: 0 } },
		onTurnEnd(game, side) {
			if (side !== 2) return
			for (const z of ["left", "center", "right"]) {
				const briton = game.units.some(u => u.hex && u.side === 1 && !u.leader && zoneOfHex(u.hex).includes(z))
				const cur = game.flags.forage[z] || 0
				if (!briton && !cur) { game.flags.forage[z] = 1; awardBanner(2, 1, zoneLabelOf(z) + "无英军") }
				else if (briton && cur) {
					game.flags.forage[z] = 0
					game.banners[2] = Math.max(0, game.banners[2] - 1)
					log("　英军返回" + zoneLabelOf(z) + "：罗马失去 1 个旗帜")
				}
			}
		},
	}

	// 38. Teutoburger Wald Part 2：日耳曼占领罗马营地 → +2，移除；罗马从日耳曼底线离场 → +1
	R["Teutoburger Wald Part 2, Fortified Camp - 9 AD"] = {
		onUnitEnter(game, u) {
			if (u.side !== 1) return
			const c = campsOf(2).find(c => c.hex === u.hex)
			if (c && !game.flags.teutoCamp) {
				game.flags.teutoCamp = true
				removeCampTerrain(c.hex)
				awardBanner(1, 2, "占领罗马营地")
			}
		},
		exitAllowed(game, u) { return u.side === 2 },
		onExit(game, u) { awardBanner(2, 1, "从日耳曼底线离场"); u.hex = null },
	}

	// 39. Angrivarii Rampart：罗马占据壁垒格 → 最多 2 旗（保持）
	R["Angrivarii Rampart - 16 AD"] = {
		onTurnEnd(game) {
			const rpH = (game.ramparts || []).flatMap(rp => [rp.wall, ...rp.protect])
			const held = new Set(game.units.filter(u => u.hex && u.side === 2 && !u.leader && rpH.includes(u.hex)).map(u => u.hex)).size
			const want = Math.min(2, held)
			const cur = game.flags.angriBanners || 0
			if (want > cur) { game.flags.angriBanners = want; awardBanner(2, want - cur, "占据壁垒") }
			else if (want < cur) {
				game.flags.angriBanners = want
				game.banners[2] = Math.max(0, game.banners[2] - (cur - want))
				log("　罗马失去壁垒：失去 " + (cur - want) + " 个旗帜")
			}
		},
	}

	// 40. Cefn Carnedd：陡丘规则 + 罗马占据/穿过壁垒时移除
	R["Cefn Carnedd - 51 AD"] = {
		onUnitEnter(game, u) {
			if (u.side !== 2) return
			const rp = (game.ramparts || []).find(rp => rp.wall === u.hex || rp.protect.includes(u.hex))
			if (rp) {
				game.ramparts = game.ramparts.filter(x => x !== rp)
				log("　罗马部队占据壁垒：壁垒被移除")
			}
		},
		steepHill: true,
	}

	// 41. 2nd Battle of Beneventum：罗马第 3 旗 → 手牌 +2（6）
	R["2nd Battle of Beneventum - 214 BC"] = {
		onBanner(game, side) {
			if (side === 2 && !game.flags.beneventumHand && game.banners[2] >= 3) {
				game.flags.beneventumHand = true
				game.handLimit[2] = 6
				while (game.hands[2].length < 6 && game.deck.length) game.hands[2].push(game.deck.pop())
				log("　罗马获得第 3 个旗帜：手牌上限提升到 6")
			}
		},
	}

	// 其余规则：Marius Legions（罗马中装步兵射程2）由通用标记处理
	const MARIUS = ["Aquae Sextiae - 102 BC", "Vercellae - 101 BC", "Mount Vesuvius - 73 BC", "Mount Garganus - 72 BC",
		"Picenum - 72 BC", "Mummius' Defeat - 72 BC", "Bruttium - 71 BC", "Camalatrum - 71 BC", "Silarus - 71 BC",
		"River Sabis - 57 BC", "Sotium - 56 BC", "Invasion Britain - 55 BC", "River Stour - 54 BC",
		"Foraging Party - 54 BC", "Teutoburger Wald Part 1, Ambush - 9 AD", "Teutoburger Wald Part 2, Fortified Camp - 9 AD",
		"Angrivarii Rampart - 16 AD", "Cefn Carnedd - 51 AD"]
	for (const scn of MARIUS) {
		R[scn] = R[scn] || {}
		const prev = R[scn]
		R[scn] = Object.assign({}, prev, {
			setup(game) { if (prev.setup) prev.setup(game); game.marius = true; log("　Marius Legions：罗马中装步兵可射击（射程2）") },
		})
	}

	// 伏击：Trebbia / Aquae Sextiae（打出 Leadership / 任意卡后进入）
	// 简化实现：相应剧本第 2 回合起，打出 Leadership 类卡时自动部署伏击部队并激活
	R["Trebbia - 218 BC"] = R["Trebbia - 218 BC"] || {}
	const trebbiaPrev = R["Trebbia - 218 BC"]
	R["Trebbia - 218 BC"] = Object.assign({}, trebbiaPrev, {
		setup(game, map) { if (trebbiaPrev.setup) trebbiaPrev.setup(game, map); game.flags.ambushPool = { side: 1, units: map.dynamic || [], used: false } },
		onCardPlayed(game, side, card) {
			if (side !== 1 || !card || !/Leadership/.test(card.name) || game.turn < 2) return
			deployAmbush(game, 1)
		},
	})
	R["Aquae Sextiae - 102 BC"] = R["Aquae Sextiae - 102 BC"] || {}
	const aquaePrev = R["Aquae Sextiae - 102 BC"]
	R["Aquae Sextiae - 102 BC"] = Object.assign({}, aquaePrev, {
		setup(game, map) { if (aquaePrev.setup) aquaePrev.setup(game, map); game.marius = true; game.flags.ambushPool = { side: 2, units: map.dynamic || [], used: false } },
		onCardPlayed(game, side, card) {
			if (side !== 2 || !card || !/Leadership|Order Light/.test(card.name)) return
			deployAmbush(game, 2)
		},
	})

	function deployAmbush(game, side) {
		const pool = game.flags.ambushPool
		if (!pool || pool.used || pool.side !== side) return
		pool.used = true
		const targetRow = side === 1 ? 0 : 8
		const dyn = pool.units || []
		const unitDefs = dyn.filter(d => !d.leader)
		const leaderDefs = dyn.filter(d => d.leader)
		let col = 4
		const nextSpot = () => {
			for (let i = 0; i < 13; i++) {
				const cc = (col + i) % 13
				const h = targetRow + "," + cc
				if (!game.units.some(u => u.hex === h)) { col = (cc + 1) % 13; return h }
			}
			return null
		}
		const deployed = []
		for (const d of unitDefs) {
			const ut = UNIT_TYPES[d.type]
			if (!ut) continue
			const spot = nextSpot()
			if (!spot) continue
			const u = { id: "amb" + game.units.length, side, type: d.type, name: ut.cn, hex: spot, row: targetRow, col: +spot.split(",")[1], blocks: ut.blocks, maxBlocks: ut.blocks, attachedLeader: null, moved: true, reallyMoved: true, movedDist: 1, activated: true, attacked: false, fired: 0 }
			game.units.push(u); deployed.push(u); game.activated.push(u)
			game.flags.ambushJustDeployed = true
			log("　伏击：" + ut.cn + " 进入战场（" + spot + "）")
		}
		for (const d of leaderDefs) {
			const host = deployed[0] || null
			const spot = host ? host.hex : nextSpot()
			if (!spot) continue
			const ldr = { id: "amb" + game.units.length, side, type: "leader", leader: true, name: d.leader, hex: spot, row: +spot.split(",")[0], col: +spot.split(",")[1], blocks: 1, maxBlocks: 1, attachedTo: host ? host.id : null, moved: false, activated: true }
			game.units.push(ldr)
			if (host) host.attachedLeader = ldr.id
			game.flags.ambushJustDeployed = true
			log("　伏击：" + ldr.name + " 进入战场（" + spot + (host ? "，附属 " + unitName(host) : "") + "）")
		}
	}

	// 注册
	for (const k in R) HOOKS[k] = R[k]

	// 通用钩子：onTurnStart / onCardPlayed / 最后一行撤退
	const baseOnTurnEnd = {}
	for (const k in HOOKS) baseOnTurnEnd[k] = HOOKS[k].onTurnEnd
	for (const k in HOOKS) {
		const h = HOOKS[k]
		const prevEnd = h.onTurnEnd
		h.onTurnEnd = function (game, side) {
			if (h.onTurnStart) { /* not used */ }
			if (prevEnd) prevEnd(game, side)
		}
	}
	// 在 rules-states 的 finishTurn 里调用 onTurnEnd；onTurnStart 在回合开始调用需另行接入
}
