// CCA 状态机（由 rules.js 调用）
"use strict"

module.exports = function (ctx) {
	const G = ctx.game
	const H = ctx.helpers
	const STATES = ctx.STATES
	const HOOKS = ctx.SCENARIO_HOOKS
	const {
		findUnit, unitsAt, unitAt, attachedLeader, unitName, sideArmy, adjacent, hexNeighbors, hexDistance,
		UNIT_TYPES, terrainInfo, isImpassable, isStopTerrain, onHill, zonesOf, zoneForSide, inPlayerZone,
		zoneLabelForSide, reachableHexes, unitMaxMove, canBattleAfterMove, canAttack, attackTargets, hasLineOfSight,
		combatDice, resolveBattle, killUnit, killLeader, awardBanner, checkVictory, log, logTurn, rollDice, diceCn,
		handOf, handSize, piecesOf, candidatePieces, cardCandidates, activatePiece, deactivatePiece, applyCard,
		cardActivationLimit, cardZoneLimits, hasAdjacentEnemy, countSwords, rng,
	} = H

	function g() { return G() }
	function setCardFx(fx) { g().cardFx = Object.assign(g().cardFx || {}, fx) }
	function allPieces(side) { return piecesOf(side) }
	function sideOf(player) { return player === "Side 1" ? 1 : 2 }

	// ============================================================
	// 回合开始：出牌
	// ============================================================
	STATES.play_card = {
		prompt(v, side, gen) {
			const me = "Side " + side
			if (g().active !== "Side " + side) { v.prompt = "等待 " + sideArmy(g().active === "Side 2" ? 2 : 1) + " 行动…"; return }
			v.prompt = sideArmy(side) + " 回合（第 " + g().turn + " 回合）：打出一张指挥卡"
			const hand = handOf(side)
			for (let i = 0; i < hand.length; i++) {
				const c = hand[i]
				// First Strike 不能在自方回合主动打出（反应卡）
				if (c.type === "first_strike") continue
				if (c.type === "counter" && !g().lastCardInfo) continue
				gen("play_card", i)
			}
			gen("undo")
		},
		play_card(idx, side) {
			if (g().active !== "Side " + side) return
			const hand = handOf(side)
			const i = Number(idx)
			if (!(i >= 0 && i < hand.length)) return
			const card = hand[i]
			if (card.type === "first_strike") return
			hand.splice(i, 1)
			g().discard.push(card)
			g().prevCardInfo = g().lastCardInfo
			g().lastCardInfo = card
			if (card.type === "counter") {
				const prev = g().prevCardInfo
				if (!prev) { applyCard({ type: "order_section", name: "Counter Attack", n: 1, zone: null, cn: "反攻" }); return }
				const clone = Object.assign({}, prev, {
					name: prev.name, cn: "反攻（" + (prev.cn || prev.name) + "）",
					zone: prev.zone === "left" ? "right" : prev.zone === "right" ? "left" : prev.zone,
				})
				clone.type = prev.type
				clone.n = prev.n
				applyCard(clone)
				log("　反攻：复制对手上一张「" + (prev.cn || prev.name) + "」" + (prev.zone === "left" || prev.zone === "right" ? "（左右翼互换）" : ""))
				return
			}
			applyCard(card)
			if (g().state === "select_units" && !g().candidates.length) {
				log("　没有可激活的部队")
				finishTurn()
			}
		},
	}

	// ============================================================
	// 统御力：选择指挥官
	// ============================================================
	STATES.choose_leader = {
		prompt(v, side, gen) {
			v.prompt = "选择一名指挥官（其指挥范围内的部队将全部被激活）"
			for (const u of g().candidates) gen("choose_leader", u.id)
			gen("undo")
		},
		choose_leader(id, side) {
			const ldr = findUnit(id)
			if (!ldr || !ldr.leader || ldr.side !== side) return
			const links = g().cardInfo.n || 3
			const out = new Set([ldr.id])
			// Granicus：三位波斯总督的「统御力」只能命令其附属部队
			const satrap = g().scenario === "Granicus - 334 BC" &&
				["Mithridates", "Rhoesaces", "Spithridates"].includes(ldr.name) &&
				g().cardInfo && g().cardInfo.name === "Leadership"
			if (satrap) {
				const u = g().units.find(x => !x.leader && x.hex === ldr.hex && x.attachedLeader === ldr.id)
				if (u) out.add(u.id)
			} else {
				const visited = new Set([ldr.hex])
				let frontier = [ldr.hex]
				for (let d = 0; d < links; d++) {
					const next = []
					for (const h of frontier) {
						const [r, c] = h.split(",").map(Number)
						for (const [nr, nc] of hexNeighbors(r, c)) {
							const nh = nr + "," + nc
							if (visited.has(nh)) continue
							visited.add(nh)
							const list = unitsAt(nh)
							if (list.some(x => x.side === side)) {
								for (const x of list) if (!x.leader) out.add(x.id)
								next.push(nh)
							}
						}
					}
					frontier = next
				}
			}
			if (g().scenario === "Picenum - 72 BC" && side === 2 && ldr.army) {
				g().picenumArmy = ldr.army
				for (const id2 of Array.from(out)) {
					const x = findUnit(id2)
					if (x && x.army && x.army !== ldr.army) out.delete(id2)
				}
			}
			g().activated = []
			for (const id2 of out) activatePiece(findUnit(id2))
			g().candidates = g().activated.slice()
			g().activationsLeft = 99
			g().state = "select_units"
		},
	}

	// ============================================================
	// 选择激活单位
	// ============================================================
	STATES.select_units = {
		prompt(v, side, gen) {
			const left = (g().activationsLeft || 0) - (g().ordersUsed || 0)
			v.prompt = (g().cardInfo ? (g().cardInfo.cn || g().cardInfo.name) : "") + " — 选择要激活的部队/指挥官" +
				(left < 90 ? "（还可选 " + left + " 个）" : "")
			const activatedIds = new Set(g().activated.map(x => x.id))
			for (const u of g().candidates) {
				if (!u.hex) continue
				if (activatedIds.has(u.id)) continue
				// Picenum：已选军后不再显示另一军的候选
				if (g().scenario === "Picenum - 72 BC" && side === 2 && g().picenumArmy && u.army && u.army !== g().picenumArmy) continue
				gen("activate", u.id)
			}
			for (const u of g().activated) gen("deactivate", u.id)
			gen("done_selecting")
			gen("undo")
		},
		activate(id, side) {
			const u = findUnit(id)
			if (!u || !u.hex || u.side !== side) return
			if (!g().candidates.some(x => x.id === id)) return
			if (g().activated.some(x => x.id === id)) return
			const ci = g().cardInfo
			if ((g().ordersUsed || 0) >= g().activationsLeft) return
			// 分区限制
			if (g().zoneLimits) {
				const zs = zoneForSide(u.hex, side)
				let ok = false
				for (const z of zs) if ((g().zoneLimits[z] || 0) - (g().zoneUsed[z] || 0) > 0) ok = true
				if (!ok) return
				// 记录到第一个有余额的分区
				const z = zs.find(z => (g().zoneLimits[z] || 0) - (g().zoneUsed[z] || 0) > 0)
				g().zoneUsed[z] = (g().zoneUsed[z] || 0) + 1
			}
			// 链式限制（Line Command / Double Time）
			if (ci && (ci.type === "line_command" || ci.type === "double_time") && g().activated.length > 0) {
				const near = g().activated.some(a => a.hex && adjacent(a.hex, u.hex))
				if (!near) return
			}
			// Picenum：同一张卡只能激活一个罗马军
			if (g().scenario === "Picenum - 72 BC" && side === 2 && u.army) {
				if (!g().picenumArmy) g().picenumArmy = u.army
				else if (g().picenumArmy !== u.army) return
			}
			activatePiece(u)
			g().ordersUsed = (g().ordersUsed || 0) + 1
			// 领袖随附属部队一起激活，不额外占激活数
		},
		deactivate(id, side) {
			const u = findUnit(id)
			if (!u) return
			if (g().activated.some(x => x.id === id)) g().ordersUsed = Math.max(0, (g().ordersUsed || 0) - 1)
			deactivatePiece(u)
			if (!g().activated.length) g().picenumArmy = null
		},
		done_selecting(arg, side) {
			g().candidates = []
			if (!g().activated.length) { log("　未激活任何部队，回合结束"); finishTurn(); return }
			// 无移动的卡直接进入战斗
			if (g().cardFx && g().cardFx.noMove) {
				g().currentMoving = null
				g().state = "combat"
				return
			}
			g().state = "move"
		},
	}

	// ============================================================
	// 移动
	// ============================================================
	STATES.move = {
		prompt(v, side, gen) {
			if (g().currentMoving && g().currentMoving.hex) {
				const u = g().currentMoving
				v.prompt = "移动 " + unitName(u) + "（可移动 " + g().currentMaxMove + " 格）"
				for (const hex in g().currentReach) gen("move_unit", u.id + "_" + hex)
				gen("skip_move")
				gen("undo")
				return
			}
			v.prompt = "点击算子选择要移动的部队（移动后自动回到选择）"
			let any = false
			for (const u of g().activated) {
				if (!u || !u.hex || u.moved || u.leader) continue
				gen("select_unit", u.id)
				any = true
			}
			for (const u of g().activated) {
				if (!u || !u.hex || u.moved || !u.leader) continue
				gen("select_unit", u.id)
				any = true
			}
			gen("skip_move")
			gen("undo")
			if (!any) v.prompt = "没有可移动的部队，点击「跳过移动」进入战斗"
		},
		select_unit(id, side) {
			const u = findUnit(id)
			if (!u || !u.hex || u.moved) return
			if (!g().activated.some(x => x.id === id)) return
			g().currentMoving = u
			const max = unitMaxMove(u)
			g().currentMaxMove = max
			g().currentReach = reachableHexes(u, max)
		},
		move_unit(arg, side) {
			const parts = String(arg).split("_")
			const u = findUnit(parts[0])
			const hex = parts[1]
			if (!u || !g().currentMoving || u.id !== g().currentMoving.id) return
			if (!g().currentReach || !(hex in g().currentReach)) return
			// 离场
			if (hex === "exit") {
				const H2 = HOOKS[g().scenario] || {}
				u.hex = null
				log(unitName(u) + " 从敌方底线离场")
				if (H2.onExit) H2.onExit(g(), u, side)
				g().currentMoving = null; g().currentReach = null; g().currentMaxMove = null
				g().state = "combat"
				return
			}
			const dist = g().currentReach[hex]
			const from = u.hex
			// 留下驻军（CCA 无）
			u.hex = hex
			const [r, c] = hex.split(",").map(Number)
			u.row = r; u.col = c
			u.moved = true
			u.reallyMoved = true
			u.movedDist = Math.max(u.movedDist || 0, dist)
			// 进入单独指挥官格：自动附属
			if (!u.leader) {
				const lone = unitsAt(hex).find(x => x.leader && x.side === u.side)
				if (lone && !u.attachedLeader) { u.attachedLeader = lone.id; lone.attachedTo = u.id }
			}
			// 附属指挥官随行
			if (!u.leader && u.attachedLeader) {
				const ldr = findUnit(u.attachedLeader)
				if (ldr && ldr.hex) { ldr.hex = hex; ldr.row = r; ldr.col = c }
			}
			// 指挥官移动：脱离原部队并附属到目标格部队
			if (u.leader) {
				if (u.attachedTo) {
					const old = findUnit(u.attachedTo)
					if (old && old.hex !== hex) { old.attachedLeader = null; u.attachedTo = null }
				}
				const nu = unitAt(hex)
				if (nu) { nu.attachedLeader = u.id; u.attachedTo = nu.id }
			}
			log(unitName(u) + " 移动到 " + hex)
			const H2 = HOOKS[g().scenario] || {}
			if (H2.onUnitEnter) H2.onUnitEnter(g(), u, from)
			g().currentMoving = null; g().currentReach = null; g().currentMaxMove = null
			// 突袭/强制攻击：勇士移动 2 格后必须接敌
			if (u.type === "warrior" && dist >= 2) {
				const t = attackTargets(u, "melee")
				if (!t.length) log("　勇士移动 2 格但无相邻敌人（无法突袭）")
			}
		},
		skip_move(arg, side) {
			for (const u of g().activated) if (u && u.hex && !u.moved) u.moved = true
			g().currentMoving = null; g().currentReach = null; g().currentMaxMove = null
			g().state = "combat"
		},
	}

	// 战斗后的再次移动（Move-Fire-Move）
	STATES.move_again = {
		prompt(v, side, gen) {
			v.prompt = "移动-射击-移动：刚射击的部队可以再移动一次（或跳过）"
			const u = g().moveAgainUnit ? findUnit(g().moveAgainUnit) : null
			if (u && u.hex) gen("select_unit", u.id)
			gen("skip_move")
		},
		select_unit(id, side) {
			const u = findUnit(id)
			if (!u || !u.hex || u.leader) return
			if (g().moveAgainUnit && u.id !== g().moveAgainUnit) return
			g().currentMoving = u
			g().currentMaxMove = unitMaxMove(u)
			g().currentReach = reachableHexes(u, g().currentMaxMove)
		},
		move_unit(arg, side) {
			const parts = String(arg).split("_")
			const u = findUnit(parts[0])
			const hex = parts[1]
			if (!u || !g().currentMoving || u.id !== g().currentMoving.id) return
			if (!(hex in g().currentReach)) return
			u.hex = hex
			const [r, c] = hex.split(",").map(Number)
			u.row = r; u.col = c
			if (!u.leader) {
				const lone = unitsAt(hex).find(x => x.leader && x.side === u.side)
				if (lone && !u.attachedLeader) { u.attachedLeader = lone.id; lone.attachedTo = u.id }
			}
			u.movedAgain = true
			u.attacked = true   // 第二次移动后不能战斗
			log(unitName(u) + " 再次移动到 " + hex)
			g().currentMoving = null; g().currentReach = null
			g().currentMaxMove = null
			g().moveAgainUnit = null
			g().state = "combat"
		},
		skip_move(arg, side) {
			g().currentMoving = null; g().currentReach = null
			g().moveAgainUnit = null
			g().state = "combat"
		},
	}

	// ============================================================
	// 战斗
	// ============================================================
	STATES.combat = {
		prompt(v, side, gen) {
			const g0 = g()
			if (g0.pendingEvade) {
				const d = findUnit(g0.pendingEvade.defId)
				v.prompt = (d ? unitName(d) : "防御部队") + " 是否回避？（对方将只按你的兵种符号命中）"
				gen("evade")
				gen("stand")
				return
			}
			if (g0.pendingFirstStrike) {
				v.prompt = sideArmy(g0.pendingFirstStrike.defSide) + "：是否打出「先发制人」抢先攻击？"
				gen("first_strike")
				gen("stand_first_strike")
				return
			}
			if (g0.pendingAdvance) {
				v.prompt = "是否推进到被消灭/逼退单位所在格？"
				gen("advance", g0.pendingAdvance)
				gen("skip_advance")
				return
			}
			if (g0.pendingBonus) {
				v.prompt = "额外近战：选择相邻目标（或跳过）"
				for (const h of g0.pendingBonus) gen("bonus_battle", h)
				gen("skip_bonus")
				return
			}
			if (g0.pendingCavMove) {
				v.prompt = "骑兵追击：可再移动 1 格（或跳过）"
				for (const h of g0.pendingCavMove) gen("cav_move", h)
				gen("skip_cav_move")
				return
			}
			const attackers = []
			const mustBattle = g0.activated.some(u => u && u.hex && u.type === "warrior" && (u.movedDist || 0) >= 3 && !u.attacked && attackTargets(u).length > 0)
			for (const u of g0.activated) {
				if (!u || !u.hex || u.leader) continue
				const targets = attackTargets(u)
				if (targets.length) attackers.push({ u, targets })
			}
			if (!attackers.length) {
				v.prompt = "没有可攻击的目标。点击「结束回合」"
				gen("end_turn")
				return
			}
			const sel = g0.currentAttacker
			if (sel && sel.hex && g0.currentTargets && g0.currentTargets.length) {
				v.prompt = "选择 " + unitName(sel) + " 的攻击目标"
				for (const t of g0.currentTargets) {
					if (t.unit.hex !== t.hex) continue
					gen("attack", sel.id + "_" + t.hex + "_" + (t.melee ? "1" : "0"))
				}
				gen("cancel_attack")
				return
			}
			v.prompt = "战斗阶段：点击要攻击的算子" + (mustBattle ? "（移动3格的勇士必须近战）" : "（或点击结束回合）")
			for (const a of attackers) gen("select_attacker", a.u.id)
			if (!mustBattle) gen("end_turn")
		},
		select_attacker(id, side) {
			const u = findUnit(id)
			if (!u || !canAttack(u)) return
			const targets = attackTargets(u)
			if (!targets.length) return
			g().currentAttacker = u
			g().currentTargets = targets
		},
		cancel_attack() {
			g().currentAttacker = null
			g().currentTargets = null
		},
		attack(arg, side) {
			const p = String(arg).split("_")
			const att = findUnit(p[0])
			const defHex = p[1]
			const melee = p[2] === "1"
			if (!att || !g().currentAttacker || att.id !== g().currentAttacker.id) return
			if (!att.hex) return
			const target = (g().currentTargets || []).find(t => t.hex === defHex && t.melee === melee)
			if (!target) return
			const def = target.unit
			if (!def || !def.hex || def.hex !== defHex) return
			g().currentAttacker = null
			g().currentTargets = null
			g().combatChain = []
			declareAttack(att, def, melee)
		},
		evade() {
			const pe = g().pendingEvade
			g().pendingEvade = null
			g().active = "Side " + (g().turnSide || (pe.defSide === 1 ? 2 : 1))
			g().undo = []
			const def = findUnit(pe.defId)
			const att = findUnit(pe.attId)
			if (!def || !att || !def.hex) { g().state = "combat"; return }
			const evaded = doEvade(def)
			if (!evaded) { log("　" + unitName(def) + " 无法回避，正常结算"); finishMelee(att, def); return }
			log("　" + unitName(def) + " 回避")
			// 攻击方只按回避部队符号命中
			const res = resolveBattle(att, def, false, { onlyColor: true, tag: "近战（对回避）", noCardBonus: !!g().bonusNoCardBonus })
			afterMelee(att, def, res, true)
		},
		stand() {
			const pe = g().pendingEvade
			g().pendingEvade = null
			g().active = "Side " + (g().turnSide || (pe.defSide === 1 ? 2 : 1))
			g().undo = []
			const def = findUnit(pe.defId)
			const att = findUnit(pe.attId)
			if (!att || !def) { g().state = "combat"; return }
			finishMelee(att, def)
		},
		first_strike() {
			const pf = g().pendingFirstStrike
			g().pendingFirstStrike = null
			g().active = "Side " + (g().turnSide || (pf.defSide === 1 ? 2 : 1))
			g().undo = []
			const att = findUnit(pf.attId)
			const def = findUnit(pf.defId)
			const defSide = pf.defSide
			const hand = handOf(defSide)
			const idx = hand.findIndex(c => c.type === "first_strike")
			if (idx < 0) { finishMelee(att, def); return }
			const card = hand.splice(idx, 1)[0]
			g().discard.push(card)
			g().cardFx = Object.assign({}, g().cardFx, { firstStrikeUsed: true })
			g().firstStrikeSide = defSide
			log(sideArmy(defSide) + " 打出「先发制人」，防御部队抢先攻击！")
			const res1 = resolveBattle(def, att, false, { tag: "先发制人", isCounter: true })
			if (res1.killed || res1.retreated || !att.hex) {
				att.attacked = true   // 被先发制人逼退/消灭：本次攻击结束
				g().bonusAttack = null
				g().bonusNoCardBonus = false
				g().state = "combat"
				return
			}
			// 对手未被消灭/逼退：正常攻击；本战斗无普通反击
			const res2 = resolveBattle(att, def, false, { tag: "近战（对手已先攻）", noCardBonus: !!g().bonusNoCardBonus })
			afterMelee(att, def, res2, false, true)
		},
		stand_first_strike() {
			const pf = g().pendingFirstStrike
			g().pendingFirstStrike = null
			const att = findUnit(pf.attId)
			const def = findUnit(pf.defId)
			if (!att || !def) { g().active = "Side " + (g().turnSide || (pf.defSide === 1 ? 2 : 1)); return }
			// 放弃先发制人后仍可选择回避
			if (canEvade(def, att)) {
				g().pendingEvade = { attId: att.id, defId: def.id, defHex: def.hex, defSide: def.side }
				g().undo = []
				g().state = "combat"
				return
			}
			g().active = "Side " + (g().turnSide || (pf.defSide === 1 ? 2 : 1))
			g().undo = []
			finishMelee(att, def)
		},
		advance(arg) {
			const p = String(arg).split("_")
			const att = findUnit(p[0])
			const hex = p[1]
			g().pendingAdvance = null
			if (!att || !att.hex || !hex || hex === "null") { g().state = "combat"; return }
			const from = att.hex
			const fromHill = onHill(from)
			const toSteep = !!(terrainInfo(hex) && terrainInfo(hex).steep)
			g().steepNoBonus = g().scenario === "Cefn Carnedd - 51 AD" && !fromHill && toSteep
			att.hex = hex
			const [r, c] = hex.split(",").map(Number)
			att.row = r; att.col = c
			if (att.attachedLeader) { const l = findUnit(att.attachedLeader); if (l && l.hex) { l.hex = hex; l.row = r; l.col = c } }
			log(unitName(att) + " 推进到 " + hex)
			const t = UNIT_TYPES[att.type]
			// 骑兵追击：推进后可再移动1格
			if (t.bonusMove && !att.bonusDone) {
				const moves = []
				for (const [nr, nc] of hexNeighbors(r, c)) {
					const h = nr + "," + nc
					if (isImpassable(h, att)) continue
					const list = unitsAt(h)
					if (list.length) continue
					moves.push(h)
				}
				if (moves.length) { g().pendingCavMove = moves; g().state = "combat"; return }
			}
			// 额外近战（Cefn 陡丘：从低地推进上陡丘则不能额外近战）
			const targets = g().steepNoBonus ? [] : bonusTargets(att)
			if (targets.length) { g().pendingBonus = targets; g().state = "combat"; return }
			g().state = "combat"
		},
		skip_advance() {
			g().pendingAdvance = null
			g().advanceAtt = null   // 不推进则不能额外近战（规则：额外近战发生在趁势推进后）
			g().state = "combat"
		},
		cav_move(arg) {
			const att = g().advanceAtt
			g().pendingCavMove = null
			if (!att || !arg) { g().state = "combat"; return }
			att.hex = arg
			const [r, c] = arg.split(",").map(Number)
			att.row = r; att.col = c
			log(unitName(att) + " 骑兵追击到 " + arg)
			const targets = g().steepNoBonus ? [] : bonusTargets(att)
			if (targets.length) { g().pendingBonus = targets; g().state = "combat"; return }
			g().state = "combat"
		},
		skip_cav_move() {
			g().pendingCavMove = null
			g().state = "combat"
		},
		bonus_battle(arg) {
			const att = g().advanceAtt
			const def = unitsAt(arg).find(x => x.side !== att.side)
			g().pendingBonus = null
			if (!att || !def) { g().state = "combat"; return }
			log("　" + unitName(att) + " 发动额外近战！")
			att.bonusDone = true
			g().bonusAttack = true
			// 盾之冲突的额外近战使用正常骰数；骑兵突袭 +1 仍生效
			g().bonusNoCardBonus = !!(g().cardInfo && g().cardInfo.type === "clash")
			declareAttack(att, def, true)
		},
		skip_bonus() {
			g().pendingBonus = null
			g().steepNoBonus = false
			g().state = "combat"
		},
		end_turn(arg, side) {
			finishTurn()
		},
	}

	function announce(att, def, melee) {
		const n = melee ? "近战" : "射击"
		log(sideArmy(att.side) + " " + unitName(att) + " 对 " + unitName(def) + " 发起" + n)
	}
	function declareAttack(att, def, melee) {
		announce(att, def, melee)
		if (melee) {
			// 先发制人：防御方有该卡时可打出
			const hand = handOf(def.side)
			if (!def.leader && hand.some(c => c.type === "first_strike") && !(g().cardFx && g().cardFx.firstStrikeUsed)) {
				g().pendingFirstStrike = { attId: att.id, defId: def.id, defSide: def.side }
				// 进入响应阶段即视为战斗已发起，清空撤回栈（避免跨行动方撤回）
				g().undo = []
				g().active = "Side " + def.side
				g().state = "combat"
				return
			}
			if (canEvade(def, att)) {
				g().pendingEvade = { attId: att.id, defId: def.id, defHex: def.hex, defSide: def.side }
				g().undo = []
				g().active = "Side " + def.side
				g().state = "combat"
				return
			}
			finishMelee(att, def)
		} else {
			const res = resolveBattle(att, def, true, { tag: "射击" })
			att.fired = (att.fired || 0) + 1
			afterRanged(att, res)
		}
	}
	function finishMelee(att, def) {
		const res = resolveBattle(att, def, false, { tag: "近战", noCardBonus: !!g().bonusNoCardBonus })
		afterMelee(att, def, res, false)
	}
	function afterRanged(att, res) {
		checkVictory()
		const H2 = HOOKS[g().scenario] || {}
		if (H2.onBattle) H2.onBattle(g(), att, res)
		// 昏天暗地：可射击两次
		if (g().cardInfo && g().cardInfo.type === "darken") {
			att.attacked = (att.fired || 0) >= 2
		} else {
			att.attacked = true
		}
		// 移动-射击-移动：射击后可再移动（只限刚射击的单位）
		if (g().cardInfo && g().cardInfo.type === "move_fire_move") {
			g().moveAgainUnit = att.id
			g().state = "move_again"
			return
		}
		g().state = "combat"
	}
	function afterMelee(att, def, res, wasEvade, noBattleBack) {
		checkVictory()
		att.attacked = true
		const defHex0 = res && res.defHex0
		const H2 = HOOKS[g().scenario] || {}
		if (H2.onBattle) H2.onBattle(g(), att, res)
		// 推进资格：目标被消灭或离开原格；回避/单独指挥官回避则不推进
		const vacated = !g().bonusAttack && !wasEvade && !res.leaderEvaded && !(def && def.leader) && (res.killed || (def && def.hex !== defHex0))
		if (vacated && !att.leader) {
			const t = UNIT_TYPES[att.type]
			if (!t.noBonusCC && att.hex) {
				g().pendingAdvance = att.id + "_" + res.defHex0
				g().advanceAtt = att
				g().state = "combat"
				return
			}
		}
		// 反击：防御方存活且未离开原格
		if (!noBattleBack && !wasEvade && !res.killed && def && def.hex && def.hex === res.defHex0 && att.hex && !att.leader) {
			log(unitName(def) + " 反击！")
			const counter = resolveBattle(def, att, false, { tag: "反击", isCounter: true })
			checkVictory()
			if (H2.onBattle) H2.onBattle(g(), def, counter)
		}
		g().bonusAttack = null
		g().bonusNoCardBonus = false
		g().state = "combat"
	}
	function bonusTargets(att) {
		const t = UNIT_TYPES[att.type]
		if (t.noBonusCC) return []
		const ci = g().cardInfo
		const eligible = att.type === "warrior" || t.mounted || (t.foot && att.attachedLeader) || (t.foot && ci && (ci.type === "line_command" || ci.type === "clash"))
		if (!eligible) return []
		const out = []
		const [r, c] = att.hex.split(",").map(Number)
		for (const [nr, nc] of hexNeighbors(r, c)) {
			const h = nr + "," + nc
			if (unitsAt(h).some(x => x.side !== att.side)) out.push(h)
		}
		return out
	}

	// 回避判定
	function canEvade(def, att) {
		if (!def || !def.hex) return false
		if (def.leader) return true
		const t = UNIT_TYPES[def.type]
		const at = UNIT_TYPES[att.type]
		if (t.evadeRemove) return true
		if (t.evade === true) return true
		if (t.evade === "footHeavy") return (at.foot || att.type === "heavy_cavalry" || att.type === "heavy_chariot")
		if (t.evade === "footElephant") return (at.foot || att.type === "elephant")
		return false
	}
	function doEvade(def) {
		if (def.leader) {
			const dir = def.side === 1 ? 1 : -1
			const target = bestRetreat(def, 3, dir)
			if (!target) return false
			def.hex = target
			const [r, c] = target.split(",").map(Number); def.row = r; def.col = c
			const u = unitAt(target)
			if (u) { u.attachedLeader = def.id; def.attachedTo = u.id }
			return true
		}
		const t = UNIT_TYPES[def.type]
		if (t.evadeRemove) {
			// 战争机械回避：直接移出战场，不计旗帜
			def.hex = null
			log("　" + unitName(def) + " 回避并撤出战场（不产生旗帜）")
			return true
		}
		const dir = def.side === 1 ? 1 : -1
		const target = bestRetreat(def, 2, dir)
		if (!target) return false
		def.hex = target
		const [r, c] = target.split(",").map(Number); def.row = r; def.col = c
		if (def.attachedLeader) { const l = findUnit(def.attachedLeader); if (l && l.hex) { l.hex = target; l.row = r; l.col = c } }
		else {
			const lone = unitsAt(target).find(x => x.leader && x.side === def.side)
			if (lone) { def.attachedLeader = lone.id; lone.attachedTo = def.id }
		}
		return true
	}
	function bestRetreat(u, steps, dir) {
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
				const score = (nr - r) * dir * 10
				if (score > bestScore) { bestScore = score; best = h }
			}
			if (!best) break
			cur = best
		}
		return cur !== u.hex ? cur : null
	}

	// ============================================================
	// 回合结束
	// ============================================================
	function finishTurn() {
		const side = g().turnSide || (g().active === "Side 2" ? 2 : 1)
		const H2 = HOOKS[g().scenario] || {}
		if (H2.onTurnEnd) H2.onTurnEnd(g(), side)
		checkVictory()
		if (g().state === "game_over") return
		// 抽牌到上限；First Strike 的使用者在回合结束额外补 1 张
		const ensureDeck = () => {
			if (g().deck.length === 0 && g().discard.length) {
				g().deck = g().discard
				g().discard = []
				for (let i = g().deck.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1));[g().deck[i], g().deck[j]] = [g().deck[j], g().deck[i]] }
				log("牌堆已空：弃牌堆重新洗牌")
			}
		}
		const limit = handSize(side)
		ensureDeck()
		while (handOf(side).length < limit && g().deck.length) handOf(side).push(g().deck.pop())
		if (g().cardFx && g().cardFx.firstStrikeUsed) {
			const fsSide = g().firstStrikeSide || side
			const flimit = handSize(fsSide) + 1
			ensureDeck()
			while (handOf(fsSide).length < flimit && g().deck.length) handOf(fsSide).push(g().deck.pop())
			log("　" + sideArmy(fsSide) + " 因先发制人补 1 张手牌")
		}
		// 重置单位状态
		for (const u of g().units) {
			u.activated = false; u.moved = false; u.reallyMoved = false; u.movedDist = 0
			u.attacked = false; u.fired = 0; u.evaded = false; u.bonusDone = false; u.movedAgain = false
		}
		g().activated = []
		g().candidates = []
		g().currentMoving = null; g().currentReach = null; g().currentMaxMove = null
		g().currentAttacker = null; g().currentTargets = null
		g().pendingEvade = null; g().pendingFirstStrike = null; g().pendingAdvance = null
		g().pendingBonus = null; g().pendingCavMove = null; g().advanceAtt = null
		g().combatChain = []
		const nextSide = side === 1 ? 2 : 1
		g().turnSide = nextSide
		g().active = "Side " + nextSide
		if (nextSide === g().first) g().turn++
		g().card = null; g().cardInfo = null; g().cardFx = {}
		g().firstStrikeSide = null
		g().picenumArmy = null
		g().state = "play_card"
		g().undo = []
		const H3 = HOOKS[g().scenario] || {}
		if (H3.onTurnStart) H3.onTurnStart(g(), nextSide)
		checkVictory()
		if (g().state === "game_over") return
		logTurn()
	}

	// 暴露给规则钩子
	ctx.functions = { finishTurn, canEvade, doEvade, bestRetreat, bonusTargets, finishMelee, afterMelee }
}
