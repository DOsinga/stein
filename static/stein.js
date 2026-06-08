import * as THREE from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'

const BLOCK_SIZE = 1
const BLOCK_HEIGHT = .65
const ROOF_HEIGHT = 0.5

const WALL_COLORS = [
    0xf5e6d3,  // cream
    0xfff8dc,  // cornsilk
    0xffe4b5,  // moccasin
    0xffdab9,  // peach
    0xf0d4c4,  // blush pink
    0xd4e6f1,  // light blue
    0xd5f5e3,  // mint
    0xfdebd0,  // pale orange
    0xe8daef,  // lavender
    0xfdf2e9,  // antique white
    0xf9e79f,  // pale yellow
    0xd7bde2,  // light purple
    0xa9dfbf,  // soft green
    0xf5b7b1,  // salmon pink
    0xaed6f1,  // sky blue
]

const ROOF_COLORS = [
    0xb35c1e,  // terracotta
    0xa85420,  // rust
    0xc46a2a,  // burnt orange
    0x9e4a1c,  // dark terracotta
    0xb86832,  // copper
]

const GRASS_COLOR = 0x4a7c23

class Town {
    constructor(width, height) {
        this.width = width
        this.height = height

        this.params = {
            density: 0.5,
            centralDensity: 0.5,
            greenspace: 0.15,
            orderliness: 1.0
        }

        this.baseRandom = {
            cells: {},
            grid: {},
            buildings: [],
            warp: {
                magnifiers: [],
                faults: [],
                jitter: {}
            },
            streets: [],
            shape: []
        }

        const centerX = width / 2 + (Math.random() - 0.5) * width * 0.2
        const centerZ = height / 2 + (Math.random() - 0.5) * height * 0.2
        const maxDist = Math.sqrt((width/2) ** 2 + (height/2) ** 2)

        for (let z = 0; z < height; z++) {
            for (let x = 0; x < width; x++) {
                const key = `${x},${z}`
                const dist = Math.sqrt((x - centerX) ** 2 + (z - centerZ) ** 2)
                const distFactor = 1 - (dist / maxDist)  // 1 at center, 0 at edges
                // Combine distance with randomness for height (0-1 range)
                const heightValue = distFactor // distFactor * 0.7 + Math.random() * 0.3

                this.baseRandom.cells[key] = {
                    existence: Math.random(),
                    height: Math.max(0, Math.min(1, heightValue)),  // clamp to 0-1
                    shapeRemoval: Math.random()
                }
            }
        }

        for (let z = 0; z <= height; z++) {
            for (let x = 0; x <= width; x++) {
                const key = `${x},${z}`
                this.baseRandom.grid[key] = {
                    jitterX: Math.random() - 0.5,
                    jitterZ: Math.random() - 0.5
                }
            }
        }

        // Pre-generate warp magnifiers (generate more than we might need)
        for (let i = 0; i < 10; i++) {
            this.baseRandom.warp.magnifiers.push({
                x: Math.random() * width,
                z: Math.random() * height,
                strength: (Math.random() - 0.5) * 0.9,
                radius: 5 + Math.random() * 10
            })
        }

        // Pre-generate fault lines
        for (let i = 0; i < 5; i++) {
            const horizontal = Math.random() < 0.5
            this.baseRandom.warp.faults.push({
                horizontal,
                pos: horizontal ? Math.random() * height : Math.random() * width,
                shift: (Math.random() - 0.5) * 0.6
            })
        }

        // Pre-generate street split decisions (plenty for recursion)
        for (let i = 0; i < 500; i++) {
            this.baseRandom.streets.push({
                direction: Math.random(),
                splitPos: Math.random()
            })
        }

        // Pre-generate shape removal order
        for (let i = 0; i < 1000; i++) {
            this.baseRandom.shape.push({
                index: Math.random(),
                continueChance: Math.random()
            })
        }

        // Pre-generate building transform values (we'll assign these during collectBuildings)
        for (let i = 0; i < 200; i++) {
            this.baseRandom.buildings.push({
                rotation: Math.random() - 0.5,
                scale: Math.random(),
                wallColorIdx: Math.floor(Math.random() * WALL_COLORS.length),
                roofColorIdx: Math.floor(Math.random() * ROOF_COLORS.length),
                greenspace: Math.random()
            })
        }

        this.streetSplitIdx = 0
        this.shapeIdx = 0
    }

    initializeGrid() {
        // Initialize heights from pre-stored random values (0-1 range)
        this.heights = Array.from({length: this.height}, (_, z) =>
            Array.from({length: this.width}, (_, x) => {
                const key = `${x},${z}`
                return this.baseRandom.cells[key].height
            })
        )

        this.grid = Array.from({length: this.height + 1}, (_, z) =>
            Array.from({length: this.width + 1}, (_, x) => ({
                x: x * BLOCK_SIZE,
                z: z * BLOCK_SIZE
            }))
        )

        this.streetSplitIdx = 0
        this.shapeIdx = 0
    }

    getHeight(x, z) {
        if (x < 0 || x >= this.width || z < 0 || z >= this.height) return 0
        return this.heights[z][x]
    }

    getCellAt(building, x, z) {
        return building.cells.find(c => c.x === x && c.z === z)
    }

    buildNeighborCounts() {
        const neighbors = Array.from({length: this.height}, () => Array(this.width).fill(0))
        for (let z = 0; z < this.height; z++) {
            for (let x = 0; x < this.width; x++) {
                for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
                    if (this.getHeight(x + dx, z + dz) > 0) {
                        neighbors[z][x]++
                    }
                }
            }
        }
        return neighbors
    }

    warpGrid() {
        // Scale all warping by chaos amount (inverse of orderliness)
        const chaosAmount = 1 - this.params.orderliness
        const jitter = 0.08 * chaosAmount

        // Use pre-generated magnifiers and faults
        const magnifiers = this.baseRandom.warp.magnifiers.slice(0, 4)
        const faults = this.baseRandom.warp.faults.slice(0, 2)

        for (let z = 0; z <= this.height; z++) {
            for (let x = 0; x <= this.width; x++) {
                const key = `${x},${z}`
                const gridRandom = this.baseRandom.grid[key]

                this.grid[z][x].x += gridRandom.jitterX * jitter
                this.grid[z][x].z += gridRandom.jitterZ * jitter

                for (const mag of magnifiers) {
                    const dx = x - mag.x
                    const dz = z - mag.z
                    const dist = Math.sqrt(dx * dx + dz * dz)
                    if (dist > 0 && dist < mag.radius) {
                        const factor = mag.strength * Math.min(0.75, (1 - dist / mag.radius)) * chaosAmount
                        this.grid[z][x].x += (dx / dist) * factor
                        this.grid[z][x].z += (dz / dist) * factor
                    }
                }

                for (const fault of faults) {
                    if (fault.horizontal) {
                        this.grid[z][x].x += fault.shift * Math.abs(z - fault.pos) * chaosAmount
                    } else {
                        this.grid[z][x].z += fault.shift * Math.abs(x - fault.pos) * chaosAmount
                    }
                }
            }
        }
    }

    generateShape() {
        // Fixed erosion to create organic coastline shape
        // Not tied to density slider - just creates interesting outline
        const neighbors = this.buildNeighborCounts()

        const edge = []
        for (let z = 0; z < this.height; z++) {
            for (let x = 0; x < this.width; x++) {
                if (this.heights[z][x] && neighbors[z][x] < 4) {
                    const key = `${x},${z}`
                    edge.push({x, z, sortKey: this.baseRandom.cells[key].shapeRemoval})
                }
            }
        }

        edge.sort((a, b) => a.sortKey - b.sortKey)

        // Fixed number of iterations for consistent organic shape
        const iterations = 150
        for (let i = 0; i < iterations && edge.length > 0; i++) {
            const shapeRandom = this.baseRandom.shape[this.shapeIdx++ % this.baseRandom.shape.length]
            const idx = Math.floor(shapeRandom.index * edge.length)
            const {x, z} = edge.splice(idx, 1)[0]

            if (!this.heights[z][x]) continue

            const empty = 4 - neighbors[z][x]
            if (empty === 0) continue
            if (empty === 1 && shapeRandom.continueChance > 0.15) continue

            this.heights[z][x] = 0

            for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
                const nx = x + dx, nz = z + dz
                if (nx >= 0 && nx < this.width && nz >= 0 && nz < this.height) {
                    neighbors[nz][nx]--
                    if (this.heights[nz][nx]) {
                        const nKey = `${nx},${nz}`
                        edge.push({x: nx, z: nz, sortKey: this.baseRandom.cells[nKey].shapeRemoval})
                    }
                }
            }
        }
    }

    splitStreets() {
        this.split(0, 0, this.width, this.height)
    }

    split(x0, z0, x1, z1) {
        const MARGIN = 1 / 3
        const w = x1 - x0
        const h = z1 - z0
        const MIN_BLOCK = (w === 1 || h === 1) ? 5 : 11

        if (w * h < MIN_BLOCK) return

        const streetRandom = this.baseRandom.streets[this.streetSplitIdx++ % this.baseRandom.streets.length]
        const vertical = streetRandom.direction * (w + h) > h
        const size = vertical ? w : h
        const splitAt = Math.floor(size * MARGIN) + Math.floor(streetRandom.splitPos * size * MARGIN)
        if (splitAt === 0 || splitAt === size) return
        const pos = (vertical ? x0 : z0) + splitAt

        if (vertical) {
            for (let z = z0; z < z1; z++) this.heights[z][pos] = 0
            this.split(x0, z0, pos, z1)
            this.split(pos + 1, z0, x1, z1)
        } else {
            for (let x = x0; x < x1; x++) this.heights[pos][x] = 0
            this.split(x0, z0, x1, pos)
            this.split(x0, pos + 1, x1, z1)
        }
    }

    thinBuildings() {
        for (const building of this.buildings) {
            if (building.isGreenspace) continue
            this.thinBuilding(building)
        }
        // Remove any buildings that became empty
        this.buildings = this.buildings.filter(b => b.cells.length > 0)
    }

    thinBuilding(building) {
        const cellMap = new Map()
        for (const cell of building.cells) {
            cellMap.set(`${cell.x},${cell.z}`, cell)
        }

        // Count neighbors within this building
        const neighborCounts = new Map()
        for (const cell of building.cells) {
            const key = `${cell.x},${cell.z}`
            let count = 0
            for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
                if (cellMap.has(`${cell.x + dx},${cell.z + dz}`)) {
                    count++
                }
            }
            neighborCounts.set(key, count)
        }

        // Find thick cells (3+ neighbors)
        const thick = new Set()
        for (const cell of building.cells) {
            const key = `${cell.x},${cell.z}`
            if (neighborCounts.get(key) >= 3) {
                thick.add(key)
            }
        }

        // Randomly remove thick cells if safe
        while (thick.size > 0) {
            const key = [...thick][Math.floor(Math.random() * thick.size)]
            thick.delete(key)

            const cell = cellMap.get(key)
            if (!cell) continue

            // Check if removal would orphan any neighbor
            let safe = true
            for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
                const nkey = `${cell.x + dx},${cell.z + dz}`
                if (cellMap.has(nkey) && neighborCounts.get(nkey) < 2) {
                    safe = false
                    break
                }
            }
            if (!safe) continue

            // Remove cell
            cellMap.delete(key)
            neighborCounts.delete(key)

            // Update neighbor counts
            for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
                const nkey = `${cell.x + dx},${cell.z + dz}`
                if (neighborCounts.has(nkey)) {
                    const newCount = neighborCounts.get(nkey) - 1
                    neighborCounts.set(nkey, newCount)
                    if (newCount < 3) {
                        thick.delete(nkey)
                    }
                }
            }
        }

        // Update building's cells array
        building.cells = [...cellMap.values()]

        // Recalculate centroid
        if (building.cells.length > 0) {
            let sumX = 0, sumZ = 0
            for (const cell of building.cells) {
                const c = cell.corners
                sumX += (c.nw.x + c.ne.x + c.sw.x + c.se.x) / 4
                sumZ += (c.nw.z + c.ne.z + c.sw.z + c.se.z) / 4
            }
            building.centroid = {x: sumX / building.cells.length, z: sumZ / building.cells.length}
        }
    }

    calculateHeights() {
        // Collect all cells from buildings with their weights (from baseRandom)
        const cells = []
        for (const building of this.buildings) {
            if (building.isGreenspace) continue
            for (const cell of building.cells) {
                const w = this.baseRandom.cells[`${cell.x},${cell.z}`].height
                cells.push({cell, w})
            }
        }

        if (cells.length === 0) return

        // Target mass: density controls average height (1 to 3)
        const targetMass = cells.length * (this.params.density * 2 + 1)

        // Centrality controls distribution shape: (w * 2 + 1) ^ (centrality^2 * 4)
        // Squaring centrality makes low values flatter, range 1-3 base gives more extreme peaks
        const centrality = this.params.centralDensity
        const power = Math.max(0.01, centrality * 10 )
        const extras = cells.map(c => Math.pow(c.w * 2 + 1, power) - 1)

        // Scale extras to hit target mass
        const extraMass = targetMass - cells.length
        const extraSum = extras.reduce((a, b) => a + b, 0)
        const scale = extraSum > 0 ? extraMass / extraSum : 0

        // Apply heights directly to building cells
        for (let i = 0; i < cells.length; i++) {
            cells[i].cell.h = Math.max(1, Math.round(1 + extras[i] * scale))
        }
    }

    collectBuildings() {
        this.buildings = []
        const visited = Array.from({length: this.height}, () => Array(this.width).fill(false))

        for (let z = 0; z < this.height; z++) {
            for (let x = 0; x < this.width; x++) {
                if (this.heights[z][x] > 0 && !visited[z][x]) {
                    const cells = []
                    const stack = [[x, z]]

                    while (stack.length > 0) {
                        const [cx, cz] = stack.pop()
                        if (cx < 0 || cx >= this.width || cz < 0 || cz >= this.height) continue
                        if (visited[cz][cx] || this.heights[cz][cx] === 0) continue

                        visited[cz][cx] = true
                        cells.push({
                            x: cx,
                            z: cz,
                            h: this.heights[cz][cx],
                            corners: {
                                nw: {...this.grid[cz][cx]},
                                ne: {...this.grid[cz][cx + 1]},
                                sw: {...this.grid[cz + 1][cx]},
                                se: {...this.grid[cz + 1][cx + 1]}
                            }
                        })

                        stack.push([cx - 1, cz], [cx + 1, cz], [cx, cz - 1], [cx, cz + 1])
                    }

                    let sumX = 0, sumZ = 0
                    for (const cell of cells) {
                        const c = cell.corners
                        sumX += (c.nw.x + c.ne.x + c.sw.x + c.se.x) / 4
                        sumZ += (c.nw.z + c.ne.z + c.sw.z + c.se.z) / 4
                    }

                    this.buildings.push({
                        cells,
                        centroid: {x: sumX / cells.length, z: sumZ / cells.length}
                    })
                }
            }
        }
    }

    transformBuildings() {
        for (let i = 0; i < this.buildings.length; i++) {
            const building = this.buildings[i]
            const buildingRandom = this.baseRandom.buildings[i % this.baseRandom.buildings.length]

            // Orderliness controls how much rotation/scale variation
            // High orderliness = less variation (more grid-like)
            const chaosAmount = 1 - this.params.orderliness
            // Rotation up to ±25 degrees at full chaos
            const rotation = buildingRandom.rotation * 0.9 * chaosAmount
            // Scale from 1.0 to 1.5 at full chaos
            const scale = 1.0 + buildingRandom.scale * 0.5 * chaosAmount

            const cos = Math.cos(rotation)
            const sin = Math.sin(rotation)
            const cx = building.centroid.x
            const cz = building.centroid.z

            for (const cell of building.cells) {
                for (const corner of [cell.corners.nw, cell.corners.ne, cell.corners.sw, cell.corners.se]) {
                    const rx = corner.x - cx
                    const rz = corner.z - cz
                    corner.x = cx + (rx * cos - rz * sin) * scale
                    corner.z = cz + (rx * sin + rz * cos) * scale
                }
            }

            building.wallColor = WALL_COLORS[buildingRandom.wallColorIdx]
            building.roofColor = ROOF_COLORS[buildingRandom.roofColorIdx]

            this.updateBounds(building)
        }

        this.resolveCollisions()
    }

    updateBounds(building) {
        let minX = Infinity, maxX = -Infinity
        let minZ = Infinity, maxZ = -Infinity

        for (const cell of building.cells) {
            for (const corner of [cell.corners.nw, cell.corners.ne, cell.corners.sw, cell.corners.se]) {
                minX = Math.min(minX, corner.x)
                maxX = Math.max(maxX, corner.x)
                minZ = Math.min(minZ, corner.z)
                maxZ = Math.max(maxZ, corner.z)
            }
        }

        building.bounds = {minX, maxX, minZ, maxZ}
    }

    resolveCollisions() {
        for (let iter = 0; iter < 20; iter++) {
            let moved = false

            for (let i = 0; i < this.buildings.length; i++) {
                for (let j = i + 1; j < this.buildings.length; j++) {
                    const a = this.buildings[i]
                    const b = this.buildings[j]

                    const overlap = this.getOverlap(a, b)
                    if (overlap) {
                        const dx = b.centroid.x - a.centroid.x
                        const dz = b.centroid.z - a.centroid.z
                        const dist = Math.sqrt(dx * dx + dz * dz) || 1

                        const pushX = (dx / dist) * overlap * 0.5
                        const pushZ = (dz / dist) * overlap * 0.5

                        this.moveBuilding(a, -pushX, -pushZ)
                        this.moveBuilding(b, pushX, pushZ)
                        moved = true
                    }
                }
            }

            if (!moved) break
        }
    }

    getOverlap(a, b) {
        const overlapX = Math.min(a.bounds.maxX, b.bounds.maxX) - Math.max(a.bounds.minX, b.bounds.minX)
        const overlapZ = Math.min(a.bounds.maxZ, b.bounds.maxZ) - Math.max(a.bounds.minZ, b.bounds.minZ)
        if (overlapX <= 0 || overlapZ <= 0) return 0

        for (const cellA of a.cells) {
            const edgesA = this.getEdges(cellA.corners)
            for (const cellB of b.cells) {
                const edgesB = this.getEdges(cellB.corners)
                for (const edgeA of edgesA) {
                    for (const edgeB of edgesB) {
                        if (this.edgesIntersect(edgeA, edgeB)) {
                            return Math.min(overlapX, overlapZ)
                        }
                    }
                }
            }
        }

        return 0
    }

    getEdges(corners) {
        return [
            [corners.nw, corners.ne],
            [corners.ne, corners.se],
            [corners.se, corners.sw],
            [corners.sw, corners.nw]
        ]
    }

    edgesIntersect(e1, e2) {
        const [a, b] = e1
        const [c, d] = e2

        const d1 = this.cross(c, d, a)
        const d2 = this.cross(c, d, b)
        const d3 = this.cross(a, b, c)
        const d4 = this.cross(a, b, d)

        if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
            ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
            return true
        }

        return false
    }

    cross(a, b, p) {
        return (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x)
    }

    moveBuilding(building, dx, dz) {
        for (const cell of building.cells) {
            for (const corner of [cell.corners.nw, cell.corners.ne, cell.corners.sw, cell.corners.se]) {
                corner.x += dx
                corner.z += dz
            }
        }
        building.centroid.x += dx
        building.centroid.z += dz
        building.bounds.minX += dx
        building.bounds.maxX += dx
        building.bounds.minZ += dz
        building.bounds.maxZ += dz
    }

    markGreenspace() {
        if (this.params.greenspace <= 0) return
        for (let i = 0; i < this.buildings.length; i++) {
            const buildingRandom = this.baseRandom.buildings[i % this.baseRandom.buildings.length]
            this.buildings[i].isGreenspace = buildingRandom.greenspace < this.params.greenspace
        }
    }

    mergeParks() {
        const parks = this.buildings.filter(b => b.isGreenspace)
        if (parks.length < 2) return

        const makeCell = (x, z) => {
            if (x < 0 || x >= this.width || z < 0 || z >= this.height) return null
            return {
                x, z, h: 1,
                corners: {
                    nw: {...this.grid[z][x]}, ne: {...this.grid[z][x + 1]},
                    sw: {...this.grid[z + 1][x]}, se: {...this.grid[z + 1][x + 1]}
                }
            }
        }

        const dirs8 = [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]

        const getNeighbors = (park) => {
            const cellSet = new Set(park.cells.map(c => `${c.x},${c.z}`))
            const neighbors = new Map()
            for (const cell of park.cells) {
                for (const [dx, dz] of dirs8) {
                    const key = `${cell.x + dx},${cell.z + dz}`
                    if (!cellSet.has(key)) {
                        neighbors.set(key, (neighbors.get(key) || 0) + 1)
                    }
                }
            }
            return neighbors
        }

        // Calculate neighbors for all parks upfront
        const neighbors = parks.map(getNeighbors)

        let i = 0
        while (i < parks.length) {
            let merged = false

            for (let j = i + 1; j < parks.length; j++) {
                // Find ALL cells that touch BOTH parks with combined count >= 3
                const overlap = []
                for (const [key, countA] of neighbors[i]) {
                    const countB = neighbors[j].get(key) || 0
                    if (countA >= 1 && countB >= 1 && countA + countB >= 3) {
                        overlap.push(key)
                    }
                }

                if (overlap.length > 0) {
                    // Add all overlap cells
                    for (const key of overlap) {
                        const [x, z] = key.split(',').map(Number)
                        const cell = makeCell(x, z)
                        if (cell) parks[i].cells.push(cell)
                    }
                    // Merge park j into park i
                    parks[i].cells.push(...parks[j].cells)
                    parks.splice(j, 1)
                    neighbors.splice(j, 1)
                    // Recalculate neighbors for merged park
                    neighbors[i] = getNeighbors(parks[i])
                    merged = true
                    break
                }
            }

            if (!merged) i++
        }

        // Update buildings list
        this.buildings = this.buildings.filter(b => !b.isGreenspace)
        this.buildings.push(...parks)
    }

    build(debug) {
        this.initializeGrid()

        if (debug) {
            for (let z = 0; z < this.height; z++) {
                for (let x = 0; x < this.width; x++) {
                    this.heights[z][x] = 0;
                }
            }
            const cx = Math.ceil(this.width / 2);
            const cz = Math.ceil(this.height / 2);
            this.heights[cz][cx] = 1;
            this.heights[cz][cx + 1] = 1;
            this.heights[cz][cx + 2] = 1;
        } else {
            this.warpGrid()
            this.generateShape()
            this.splitStreets()
            this.collectBuildings()
            this.markGreenspace()
            this.thinBuildings()
            this.mergeParks()
            this.calculateHeights()
        }

        this.transformBuildings()
    }

    buildRoofs(scene, roofTexture) {
      for (const building of this.buildings) {
        if (building.isGreenspace) continue

        const roofMat = new THREE.MeshStandardMaterial({
          color: building.roofColor,
          map: roofTexture,
          side: THREE.DoubleSide
        })

        for (const cell of building.cells) {
          const corners = cell.corners
          const h = cell.h
          const y = h * BLOCK_HEIGHT

          const nCell = this.getCellAt(building, cell.x, cell.z - 1)
          const sCell = this.getCellAt(building, cell.x, cell.z + 1)
          const eCell = this.getCellAt(building, cell.x + 1, cell.z)
          const wCell = this.getCellAt(building, cell.x - 1, cell.z)

          const n = nCell ? nCell.h : 0
          const s = sCell ? sCell.h : 0
          const e = eCell ? eCell.h : 0
          const w = wCell ? wCell.h : 0

          const nm = (n >= h) ? y + ROOF_HEIGHT : y
          const sm = (s >= h) ? y + ROOF_HEIGHT : y
          const em = (e >= h) ? y + ROOF_HEIGHT : y
          const wm = (w >= h) ? y + ROOF_HEIGHT : y

          const cx = (corners.nw.x + corners.se.x) / 2
          const cz = (corners.nw.z + corners.se.z) / 2

          const midN = { x: (corners.nw.x + corners.ne.x) / 2, z: (corners.nw.z + corners.ne.z) / 2 }
          const midS = { x: (corners.sw.x + corners.se.x) / 2, z: (corners.sw.z + corners.se.z) / 2 }
          const midE = { x: (corners.ne.x + corners.se.x) / 2, z: (corners.ne.z + corners.se.z) / 2 }
          const midW = { x: (corners.nw.x + corners.sw.x) / 2, z: (corners.nw.z + corners.sw.z) / 2 }

          const vertices = new Float32Array([
            cx,           y + ROOF_HEIGHT, cz,
            midN.x,       nm,              midN.z,
            midE.x,       em,              midE.z,
            midS.x,       sm,              midS.z,
            midW.x,       wm,              midW.z,
            corners.nw.x, y,               corners.nw.z,
            corners.ne.x, y,               corners.ne.z,
            corners.se.x, y,               corners.se.z,
            corners.sw.x, y,               corners.sw.z,
          ])

          const uvs = new Float32Array([
            0.5, 0.5,  // center
            0.5, 0,    // N mid
            1, 0.5,    // E mid
            0.5, 1,    // S mid
            0, 0.5,    // W mid
            0, 0,      // NW
            1, 0,      // NE
            1, 1,      // SE
            0, 1,      // SW
          ])

          const indices = [
            0, 6, 1,  0, 1, 5,
            0, 7, 2,  0, 2, 6,
            0, 8, 3,  0, 3, 7,
            0, 5, 4,  0, 4, 8,
          ]

          const geo = new THREE.BufferGeometry()
          geo.setAttribute('position', new THREE.BufferAttribute(vertices, 3))
          geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
          geo.setIndex(indices)
          geo.computeVertexNormals()

          const mesh = new THREE.Mesh(geo, roofMat)
          mesh.castShadow = true
          mesh.receiveShadow = true
          scene.add(mesh)
        }
      }
    }

    render3D(canvas) {
        // Store references for potential rebuild
        this.canvas = canvas

        if (!this.renderer) {
            // First time setup
            this.scene = new THREE.Scene()
            this.scene.background = new THREE.Color(0x87ceeb)

            this.camera = new THREE.PerspectiveCamera(45, canvas.width / canvas.height, 0.1, 200)
            this.camera.position.set(this.width, this.height, this.width)
            this.camera.lookAt(this.width / 2, 0, this.height / 2)

            this.renderer = new THREE.WebGLRenderer({canvas, antialias: true})
            this.renderer.setSize(canvas.width, canvas.height)
            this.renderer.shadowMap.enabled = true
            this.renderer.shadowMap.type = THREE.PCFSoftShadowMap

            this.controls = new OrbitControls(this.camera, this.renderer.domElement)
            this.controls.target.set(this.width / 2, 3, this.height / 2)
            this.controls.enableDamping = true
            this.controls.maxPolarAngle = Math.PI / 2 - 0.05

            const ambient = new THREE.AmbientLight(0xffffff, 0.4)
            this.scene.add(ambient)

            const sun = new THREE.DirectionalLight(0xffffff, 1.0)
            sun.position.set(20, 30, 20)
            sun.castShadow = true
            sun.shadow.mapSize.width = 2048
            sun.shadow.mapSize.height = 2048
            sun.shadow.camera.near = 0.5
            sun.shadow.camera.far = 100
            sun.shadow.camera.left = -30
            sun.shadow.camera.right = 30
            sun.shadow.camera.top = 30
            sun.shadow.camera.bottom = -30
            this.scene.add(sun)

            const groundGeo = new THREE.PlaneGeometry(this.width * 4, this.height * 4)
            const groundMat = new THREE.MeshStandardMaterial({color: 0x8b7355})
            this.ground = new THREE.Mesh(groundGeo, groundMat)
            this.ground.rotation.x = -Math.PI / 2
            this.ground.position.set(this.width / 2, 0, this.height / 2)
            this.ground.receiveShadow = true
            this.scene.add(this.ground)

            // Start animation loop
            const animate = () => {
                requestAnimationFrame(animate)
                this.controls.update()
                this.renderer.render(this.scene, this.camera)
            }
            animate()
        }

        // Clear old building meshes (keep lights and ground)
        const toRemove = []
        this.scene.traverse(obj => {
            if (obj.isMesh && obj !== this.ground) {
                toRemove.push(obj)
            }
        })
        toRemove.forEach(obj => {
            obj.geometry.dispose()
            if (obj.material.map) obj.material.map.dispose()
            obj.material.dispose()
            this.scene.remove(obj)
        })

        const scene = this.scene

        const textureLoader = new THREE.TextureLoader()
        const wallTexture = textureLoader.load('/static/projects/stein/wall_texture.png')
        wallTexture.wrapS = THREE.RepeatWrapping
        wallTexture.wrapT = THREE.RepeatWrapping
        wallTexture.repeat.set(5, 5)

        const roofTexture = textureLoader.load('/static/projects/stein/roof_texture2.png')
        roofTexture.repeat.set(2, 2)

        const grassMat = new THREE.MeshStandardMaterial({color: GRASS_COLOR})

        for (const building of this.buildings) {
            // Render greenspace as flat grass
            if (building.isGreenspace) {
                for (const cell of building.cells) {
                    const corners = cell.corners
                    const geo = new THREE.BufferGeometry()
                    const vertices = new Float32Array([
                        corners.nw.x, 0.01, corners.nw.z,
                        corners.ne.x, 0.01, corners.ne.z,
                        corners.se.x, 0.01, corners.se.z,
                        corners.sw.x, 0.01, corners.sw.z,
                    ])
                    const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])
                    const indices = [0, 2, 1, 0, 3, 2]

                    geo.setAttribute('position', new THREE.BufferAttribute(vertices, 3))
                    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
                    geo.setIndex(indices)
                    geo.computeVertexNormals()

                    const mesh = new THREE.Mesh(geo, grassMat)
                    mesh.receiveShadow = true
                    scene.add(mesh)
                }
                continue
            }

            const wallMat = new THREE.MeshStandardMaterial({
                color: building.wallColor,
                map: wallTexture,
            })

            for (const cell of building.cells) {
                const corners = cell.corners
                const h = cell.h

                for (let y = 0; y < h; y++) {
                    const y0 = y * BLOCK_HEIGHT
                    const y1 = (y + 1) * BLOCK_HEIGHT

                    const isBottom = y === 0
                    const isTop = y === h - 1

                    const faces = [
                        {v0: corners.nw, v1: corners.ne}, // North
                        {v0: corners.ne, v1: corners.se}, // East
                        {v0: corners.se, v1: corners.sw}, // South
                        {v0: corners.sw, v1: corners.nw}, // West
                    ]

                    for (const face of faces) {
                        const geo = new THREE.BufferGeometry()
                        const vertices = new Float32Array([
                            face.v0.x, y0, face.v0.z,
                            face.v1.x, y0, face.v1.z,
                            face.v1.x, y1, face.v1.z,
                            face.v0.x, y1, face.v0.z,
                        ])
                        const uvs = new Float32Array([
                            0, 0,
                            1, 0,
                            1, 1,
                            0, 1,
                        ])
                        const indices = [0, 2, 1, 0, 3, 2]

                        geo.setAttribute('position', new THREE.BufferAttribute(vertices, 3))
                        geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
                        geo.setIndex(indices)
                        geo.computeVertexNormals()

                        const mesh = new THREE.Mesh(geo, wallMat)
                        mesh.castShadow = true
                        mesh.receiveShadow = true
                        scene.add(mesh)
                    }

                    if (isTop) {
                        const geo = new THREE.BufferGeometry()
                        const vertices = new Float32Array([
                            corners.nw.x, y1, corners.nw.z,
                            corners.ne.x, y1, corners.ne.z,
                            corners.se.x, y1, corners.se.z,
                            corners.sw.x, y1, corners.sw.z,
                        ])
                        const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])
                        const indices = [0, 2, 1, 0, 3, 2]

                        geo.setAttribute('position', new THREE.BufferAttribute(vertices, 3))
                        geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
                        geo.setIndex(indices)
                        geo.computeVertexNormals()

                        const mesh = new THREE.Mesh(geo, wallMat)
                        mesh.castShadow = true
                        mesh.receiveShadow = true
                        scene.add(mesh)
                    }
                }
            }
        }

        this.buildRoofs(scene, roofTexture)
    }

    rebuild() {
        // Rebuild town with current params and re-render
        this.build(false)
        if (this.canvas) {
            this.render3D(this.canvas)
        }
    }

    render2D(canvas) {
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#2d1b0e'
        ctx.fillRect(0, 0, canvas.width, canvas.height)

        let minX = Infinity, maxX = -Infinity
        let minZ = Infinity, maxZ = -Infinity
        for (const building of this.buildings) {
            for (const cell of building.cells) {
                const c = cell.corners
                for (const corner of [c.nw, c.ne, c.sw, c.se]) {
                    minX = Math.min(minX, corner.x)
                    maxX = Math.max(maxX, corner.x)
                    minZ = Math.min(minZ, corner.z)
                    maxZ = Math.max(maxZ, corner.z)
                }
            }
        }

        const scaleX = canvas.width / (maxX - minX)
        const scaleZ = canvas.height / (maxZ - minZ)
        const scale = Math.min(scaleX, scaleZ)

        for (const building of this.buildings) {
            for (const cell of building.cells) {
                const corners = cell.corners
                const h = cell.h

                const t = h / 5
                const r = Math.floor(100 + t * 155)
                const g = Math.floor(100 + t * 155)
                const b = Math.floor(200 + t * 55)
                ctx.fillStyle = `rgb(${r},${g},${b})`

                ctx.beginPath()
                ctx.moveTo((corners.nw.x - minX) * scale, (corners.nw.z - minZ) * scale)
                ctx.lineTo((corners.ne.x - minX) * scale, (corners.ne.z - minZ) * scale)
                ctx.lineTo((corners.se.x - minX) * scale, (corners.se.z - minZ) * scale)
                ctx.lineTo((corners.sw.x - minX) * scale, (corners.sw.z - minZ) * scale)
                ctx.closePath()
                ctx.fill()
            }
        }
    }

    render(canvas, threed) {
        if (threed) {
            this.render3D(canvas)
        } else {
            this.render2D(canvas)
        }
    }
}

export {Town}