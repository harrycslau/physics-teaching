/*
 * Heat Bench — DOM-free thermal model.
 *
 * This file contains no browser or DOM access. It is loaded as a plain
 * <script> in the browser (exposing window.HeatBench) and can be require()d
 * directly by the Node test runner.
 *
 * Current model assumptions (deliberately idealised for teaching):
 *   - ideal mode equilibrates instantly; realistic mode exchanges heat at
 *     finite rates between phases and with the room
 *   - no heat capacity of glassware / apparatus
 *   - pure water at standard pressure
 *   - ice can enter at 0 °C or -18 °C; water at 0 °C or 20 °C
 *   - ice has its own specific heat capacity below 0 °C
 *   - melting and boiling are phase plateaus at 0 °C and 100 °C
 *   - ideal mode has no evaporation below 100 °C
 *   - electrical energy is only delivered to a valid heater load
 *   - electrical heater branches run in parallel, optionally through a meter
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.HeatBench = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CONST = {
    C_WATER: 4200,       // J kg^-1 K^-1
    C_ICE: 2100,         // J kg^-1 K^-1
    L_FUSION: 334000,    // J kg^-1
    L_VAPOR: 2260000,    // J kg^-1
    AMBIENT: 20,         // °C
    BOILING: 100,        // °C
    G: 0.001             // kg per gram
  };

  const GEOM = {
    scene: { w: 1500, h: 760, benchY: 640 },
    beaker: { w: 140, h: 175, emptyMass: 95, capacity: 300 },
    cup: { w: 110, h: 140, emptyMass: 6, capacity: 250 },
    funnel: { w: 130, h: 170, emptyMass: 70, capacity: 200 },
    lid: { w: 140, h: 18, emptyMass: 30, capacity: 20 },
    plate: { w: 200, h: 42 },
    immersion: { w: 36, h: 185 },
    coil: { w: 36, h: 185 },
    kwhmeter: { w: 140, h: 92 },
    thermometer: { w: 20, h: 190 },
    joulemeter: { w: 140, h: 92 },
    supply: { w: 140, h: 92 },
    balance: { w: 170, h: 100, panTop: 60 },
    timer: { w: 140, h: 88 }
  };

  const DEFAULTS = {
    supply: { x: 100 },
    joulemeter: { x: 290 },
    beaker: { x: 500 },
    plate: { x: 700 },
    cup: { x: 900 },
    funnel: { x: 1070 },
    lid: { x: 1070 },
    balance: { x: 1250 },
    timer: { x: 1410 },
    immersion: { x: 610 },
    thermometer: { x: 820 }
  };

  const POWER_OPTIONS = {
    immersion: [40, 60, 80],
    coil: [200, 400, 600],
    plate: [400, 600, 800, 1000]
  };

  const KIND_LABELS = {
    beaker: 'Beaker',
    cup: 'Foam cup',
    funnel: 'Filter funnel',
    lid: 'Vented lid',
    plate: 'Hot plate',
    immersion: 'Immersion heater',
    coil: 'Coil heater',
    kwhmeter: 'kWh meter',
    thermometer: 'Thermometer',
    supply: 'Power supply',
    joulemeter: 'Joulemeter',
    balance: 'Balance',
    timer: 'Timer'
  };

  // Thermal vessels. The filter funnel is a separate separating tool:
  // it retains ice and drains liquid to a vessel below.
  const CONTAINER_KINDS = ['beaker', 'cup'];
  const HEATER_KINDS = ['immersion', 'coil', 'plate'];
  const SINGLETON_KINDS = ['supply', 'joulemeter', 'kwhmeter', 'balance'];
  const FUNNEL_MOUTH_OFFSET = 8; // stem bottom sits this far inside a vessel mouth

  function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
  }

  function funnelIceSurface(f) {
    return -62 - 108 * Math.sqrt(clamp(f.iceMass / f.capacity, 0, 1));
  }

  // The renderer's seeded cone packing, in funnel-local coordinates. The
  // circular footprints are conservative packing bounds, not contact shapes.
  function packFunnelCubes(cubes, previous, dt) {
    const placed = [];
    return cubes.map(function (cube) {
      // A 10 g piece is drawn smaller than its original icon so all twenty
      // pieces at the 200 g capacity fit below the funnel mouth.
      const scale = 0.68 * Math.cbrt(cube.mass / 10);
      let seed = 2166136261;
      for (const ch of String(cube.id)) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
      const angle = ((seed >>> 0) % 17) - 8;
      const radius = 12.5 * scale;
      let best = null;
      const old = previous.find(p => p.id === cube.id);
      for (let n = 0; n <= (old ? 0 : 100); n++) {
        const x = old ? old.x : -54 + ((n * 37 + (seed >>> 0) % 101) % 101) * 1.08;
        let y = -62 - Math.max(0, (Math.abs(x) + radius - 9) * 108 / 56) - radius;
        for (const other of placed) {
          const dx = x - other.x, sum = radius + other.radius;
          if (Math.abs(dx) < sum) y = Math.min(y, other.y - Math.sqrt(sum * sum - dx * dx));
        }
        if (!best || y > best.y) best = { x: x, y: y, radius: radius };
      }
      if (old && dt !== undefined) best.y = clamp(best.y, old.y - 20 * dt, old.y + 20 * dt);
      placed.push(best);
      return { id: cube.id, mass: cube.mass, x: best.x, y: best.y, angle: angle, scale: scale };
    });
  }

  function round(v, places) {
    const f = Math.pow(10, places || 0);
    return Math.round(v * f) / f;
  }

  // Shared fill geometry used by both the model and the SVG renderer.  The
  // drawn water line and the immersion/thermometer contact test therefore use
  // exactly the same numbers.
  function waterFillFor(container) {
    const g = GEOM[container.kind];
    const st = container.state();
    const bottom = -10;
    const top = -g.h + 18;
    const span = bottom - top;
    const fill = clamp(st.waterMass / g.capacity, 0, 1);
    const surfaceLocal = bottom - fill * span;
    return {
      bottom: bottom,
      top: top,
      span: span,
      fill: fill,
      waterMass: st.waterMass,
      surfaceLocal: surfaceLocal
    };
  }

  // Internal energy of ice relative to liquid water at 0 °C.  This includes
  // warming the ice from its starting temperature up to 0 °C and then melting.
  function iceEnergy(grams, tempC) {
    const t = Math.min(0, tempC || 0);
    return grams * CONST.G * (CONST.C_ICE * t - CONST.L_FUSION);
  }

  // ---------------------------------------------------------------------------
  // Thermal body
  // ---------------------------------------------------------------------------

  /*
   * Thermal state is stored as total mass (g) and internal energy relative to
   * liquid water at 0 °C (J):
   *
   *   liquid at T    ->  U = m_kg * c_water * T
   *   ice at T < 0   ->  U = m_kg * (c_ice * T - L_fusion)
   *   ice/water 0 °C ->  U = -m_ice_kg * L_fusion
   *
   * Deriving temperature / ice / water from U automatically gives the melting
   * plateau, exact mixing temperatures and conservation of energy.  The C_ICE
   * term means cold ice warms to 0 °C before it starts to melt, and adding
   * cold ice to water can freeze some of that water rather than lowering the
   * whole mixture below 0 °C unnecessarily.
   */
  class ThermalBody {
    constructor(opts) {
      this.kind = opts.kind;
      this.id = opts.id;
      this.emptyMass = opts.emptyMass;
      this.capacity = opts.capacity;
      this.x = opts.x || 0;
      this.baseY = opts.baseY || 0;
      this.mass = 0;
      this.energy = 0;
      this.boiledAway = 0;
      this.realistic = !!opts.realistic;
      if (this.realistic) {
        this.liquid = new ThermalBody({ capacity: opts.capacity });
        this.solid = new ThermalBody({ capacity: opts.capacity });
      }
    }

    state() {
      if (this.realistic) {
        const w = this.liquid.state(), i = this.solid.state();
        return { mass: this.mass, waterMass: w.mass, iceMass: i.mass,
          waterTemp: w.temp, iceTemp: i.temp, temp: w.mass ? w.temp : i.temp };
      }
      if (this.mass <= 1e-9) {
        return { temp: null, mass: 0, waterMass: 0, iceMass: 0 };
      }

      const m = this.mass;
      const allIceAtZero = -m * CONST.G * CONST.L_FUSION;

      if (this.energy < allIceAtZero - 1e-9) {
        // Everything is solid and below 0 °C.
        const temp = (this.energy - allIceAtZero) / (m * CONST.G * CONST.C_ICE);
        return {
          temp: Math.min(0, temp),
          mass: m,
          waterMass: 0,
          iceMass: m
        };
      }

      if (this.energy < -1e-9) {
        // Melting plateau: ice and liquid water together at 0 °C.
        const ice = clamp(-this.energy / (CONST.L_FUSION * CONST.G), 0, m);
        return {
          temp: 0,
          mass: m,
          waterMass: m - ice,
          iceMass: ice
        };
      }

      const temp = this.energy / (m * CONST.G * CONST.C_WATER);
      return {
        temp: Math.min(CONST.BOILING, temp),
        mass: m,
        waterMass: m,
        iceMass: 0
      };
    }

    temp() {
      return this.state().temp;
    }

    grossMass() {
      return this.emptyMass + this.mass;
    }

    // Evaporate any energy above the boiling point.  At 100 °C the remaining
    // energy is pure latent heat, so dm = Q / L_vapor.
    settle() {
      if (this.realistic) {
        this.liquid.settle();
        this.syncPhases();
        return;
      }
      if (this.mass <= 1e-9) {
        this.mass = 0;
        this.energy = 0;
        return;
      }
      const boilEnergy = this.mass * CONST.G * CONST.C_WATER * CONST.BOILING;
      if (this.energy <= boilEnergy + 1e-9) return;

      const excess = this.energy - boilEnergy;
      let dm = excess / CONST.L_VAPOR / CONST.G; // grams
      dm = Math.min(dm, this.mass);
      this.mass -= dm;
      this.boiledAway += dm;
      if (this.mass <= 1e-9) {
        this.mass = 0;
        this.energy = 0;
      } else {
        this.energy = this.mass * CONST.G * CONST.C_WATER * CONST.BOILING;
      }
    }

    /*
     * Maximum energy this body can absorb before its contents reach 100 °C
     * with `minMass` grams remaining.  `minMass = 0` means "until dry";
     * a positive value is used by the immersion heater, whose element stops
     * being immersed when the water line reaches it.
     */
    maxAbsorbableEnergy(minMass) {
      if (this.mass <= 1e-9) return 0;
      const keep = clamp(minMass || 0, 0, this.mass);
      let sensible;
      if (this.energy < 0) {
        // Warm/melt all ice to liquid at 0 °C, then warm the whole mass to
        // 100 °C.  -energy already includes the ice warming below 0 °C.
        sensible = -this.energy + this.mass * CONST.G * CONST.C_WATER * CONST.BOILING;
      } else {
        sensible = Math.max(0, this.mass * CONST.G * CONST.C_WATER * CONST.BOILING - this.energy);
      }
      const latent = (this.mass - keep) * CONST.G * CONST.L_VAPOR;
      return sensible + latent;
    }

    // Returns the energy actually absorbed.  This is capped at dry-out / the
    // immersion contact cutoff so the joulemeter never counts more than the
    // water actually received.
    addHeat(q, minMass) {
      if (this.realistic) {
        const part = this.liquid.mass > 1e-9 ? this.liquid : this.solid;
        const delivered = part.addHeat(q, minMass);
        this.normalizeSolid();
        this.syncPhases();
        return delivered;
      }
      if (!(q > 0) || this.mass <= 0) return 0;
      const allowed = Math.min(q, this.maxAbsorbableEnergy(minMass || 0));
      if (allowed <= 1e-9) return 0;
      this.energy += allowed;
      this.settle();
      return allowed;
    }

    addWater(grams, tempC) {
      if (!(grams > 0)) return { ok: false, reason: 'amount' };
      if (this.mass + grams > this.capacity + 1e-9) {
        return { ok: false, reason: 'overflow' };
      }
      if (this.realistic) {
        this.liquid.addWater(grams, tempC);
        this.syncPhases();
        return { ok: true };
      }
      this.mass += grams;
      this.energy += grams * CONST.G * CONST.C_WATER * tempC;
      this.settle();
      return { ok: true };
    }

    addIce(grams, tempC) {
      if (!(grams > 0)) return { ok: false, reason: 'amount' };
      if (this.mass + grams > this.capacity + 1e-9) {
        return { ok: false, reason: 'overflow' };
      }
      if (this.realistic) {
        this.solid.addIce(grams, tempC);
        this.syncPhases();
        return { ok: true };
      }
      this.mass += grams;
      this.energy += iceEnergy(grams, tempC);
      this.settle();
      return { ok: true };
    }

    empty() {
      if (this.realistic) { this.liquid.empty(); this.solid.empty(); }
      this.mass = 0;
      this.energy = 0;
      this.boiledAway = 0;
    }

    syncPhases() {
      this.mass = this.liquid.mass + this.solid.mass;
      this.energy = this.liquid.energy + this.solid.energy;
      this.boiledAway = this.liquid.boiledAway + this.solid.boiledAway;
    }

    normalizeSolid() {
      const st = this.solid.state();
      if (st.waterMass > 0) {
        const melted = st.waterMass;
        const energy = st.iceMass > 0 ? 0 : this.solid.energy;
        this.solid.mass -= melted;
        this.solid.energy -= energy;
        this.liquid.mass += melted;
        this.liquid.energy += energy;
      }
    }

    exchange(dt) {
      const w = this.liquid, i = this.solid;
      if (!w.mass || !i.mass) return;
      const wt = w.state().temp, it = i.state().temp;
      const delta = wt - it;
      if (delta <= 0) return;
      // At 0 °C liquid may freeze at the cold interface, releasing latent
      // heat; neither phase is permitted to cross its phase boundary.
      const latent = CONST.G * CONST.L_FUSION;
      // No more heat than the liquid can supply by cooling/freezing, or
      // the solid can absorb before it is entirely liquid at zero degrees.
      const q = Math.min(2 * delta * dt, w.energy + w.mass * latent, -i.energy);
      if (!(q > 0)) return;
      w.energy -= q;
      i.energy += q;
      if (w.energy < 0) {
        const frozen = Math.min(w.mass, -w.energy / (CONST.G * CONST.L_FUSION));
        w.mass -= frozen;
        w.energy += frozen * CONST.G * CONST.L_FUSION;
        i.mass += frozen;
        i.energy -= frozen * CONST.G * CONST.L_FUSION;
      }
      this.normalizeSolid();
      this.syncPhases();
    }
  }

  // ---------------------------------------------------------------------------
  // Filter funnel (standalone; ice retained, liquid drains below)
  // ---------------------------------------------------------------------------

  class FilterFunnel extends ThermalBody {
    constructor(opts) {
      super(Object.assign({}, opts, { kind: 'funnel' }));
      this.targetId = null;
      this.cubes = [];
      this.nextCubeId = 1;
      this.draining = false;
      this.drainRate = 0; // g/s during the latest step
      this._packedCubes = [];
      this.displayDrainRate = 0;
      this.showDraining = false;
      this.dripMass = 0;
      this.dripTime = 0;
    }

    packedCubes() {
      if (this._packedCubes.length !== this.cubes.length ||
          this.cubes.some((cube, n) => cube.id !== this._packedCubes[n].id ||
            cube.mass !== this._packedCubes[n].mass)) {
        this._packedCubes = packFunnelCubes(this.cubes, this._packedCubes, 0);
      }
      return this._packedCubes;
    }

    get iceMass() { return this.state().iceMass; }
    get iceEnergy() {
      const st = this.state();
      return iceEnergy(st.iceMass, this.realistic ? st.iceTemp : st.temp);
    }

    // Equilibrium changes all retained pieces proportionally. Frozen water is
    // distributed across existing pieces, or forms new 10 g pieces if none.
    syncCubes() {
      const ice = this.state().iceMass;
      const old = this.cubes.reduce((sum, cube) => sum + cube.mass, 0);
      if (ice <= 1e-9) { this.cubes = []; return; }
      if (old > 1e-9) {
        for (const cube of this.cubes) cube.mass *= ice / old;
      } else {
        let left = ice;
        while (left > 1e-9) {
          const mass = Math.min(10, left);
          this.cubes.push({ id: this.id + '-cube-' + this.nextCubeId++, mass: mass });
          left -= mass;
        }
      }
    }

    addIce(grams, tempC) {
      const result = super.addIce(grams, tempC);
      if (result.ok) {
        let left = grams;
        while (left > 1e-9) {
          const mass = Math.min(10, left);
          this.cubes.push({ id: this.id + '-cube-' + this.nextCubeId++, mass: mass });
          left -= mass;
        }
        this.syncCubes();
      }
      return result;
    }

    addWater(grams, tempC) {
      const result = super.addWater(grams, tempC);
      if (result.ok) this.syncCubes();
      return result;
    }

    empty() {
      super.empty();
      this.cubes = [];
      this.draining = false;
      this.drainRate = 0;
      this.displayDrainRate = 0;
      this.showDraining = false;
      this.dripMass = 0;
      this.dripTime = 0;
      this._packedCubes = [];
    }
  }

  // ---------------------------------------------------------------------------
  // Bench
  // ---------------------------------------------------------------------------

  class HeatBench {
    constructor(mode) {
      this.mode = mode === undefined ? 'realistic' : mode;
      if (!['ideal', 'realistic'].includes(this.mode)) throw new Error('Invalid thermal mode');
      this.reset();
    }

    // Switching modes clears the bench rather than converting thermal states.
    setMode(mode) {
      if (!['ideal', 'realistic'].includes(mode)) throw new Error('Invalid thermal mode');
      if (mode !== this.mode) {
        this.mode = mode;
        this.reset();
      }
      return this;
    }

    reset() {
      this.time = 0;
      this.counters = {};
      this.apparatus = {};
      this.thermometers = [];
      this.message = '';
      this._lastStatus = null;
      return this;
    }

    // ----- collections and stable ids -----------------------------------------

    nextId(kind) {
      if (SINGLETON_KINDS.indexOf(kind) >= 0) return kind;
      this.counters[kind] = (this.counters[kind] || 0) + 1;
      const id = kind + '-' + this.counters[kind];
      if (this.apparatus[id]) return this.nextId(kind);
      return id;
    }

    items() {
      const list = [];
      for (const id in this.apparatus) {
        if (Object.prototype.hasOwnProperty.call(this.apparatus, id)) {
          list.push(this.apparatus[id]);
        }
      }
      return list;
    }

    itemsOfKind(kind) {
      return this.items().filter(function (item) { return item.kind === kind; });
    }

    item(ref) {
      if (!ref) return null;
      if (typeof ref === 'object' && ref.id) {
        return this.apparatus[ref.id] || null;
      }
      if (this.apparatus[ref]) return this.apparatus[ref];
      const list = this.itemsOfKind(ref);
      return list.length ? list[0] : null;
    }

    first(kind) {
      return this.item(kind);
    }

    containers() {
      const self = this;
      return this.items().filter(function (item) {
        return CONTAINER_KINDS.indexOf(item.kind) >= 0;
      });
    }

    heaters() {
      return this.items().filter(function (item) {
        return HEATER_KINDS.indexOf(item.kind) >= 0;
      });
    }

    funnels() {
      return this.itemsOfKind('funnel');
    }

    lids() {
      return this.itemsOfKind('lid');
    }

    lidFor(ref) {
      const c = this.item(ref);
      return c ? this.lids().find(l => l.targetId === c.id) || null : null;
    }

    labelOf(ref) {
      const item = this.item(ref);
      if (!item) return '';
      const base = KIND_LABELS[item.kind] || item.kind;
      const list = this.itemsOfKind(item.kind);
      if (list.length <= 1) return base;
      return base + ' ' + (list.indexOf(item) + 1);
    }

    // ----- apparatus management ------------------------------------------------

    addApparatus(type) {
      const benchY = GEOM.scene.benchY;
      const g = GEOM[type];

      if (!g || !KIND_LABELS[type]) return { ok: false, reason: 'unknown' };

      if (type === 'thermometer') {
        const id = this.nextId(type);
        const spot = this.freeSpot(g.w, DEFAULTS.thermometer.x);
        const t = {
          kind: type,
          id: id,
          x: spot,
          bulbY: benchY - 10,
          pinned: false,
          attachedTo: null,
          attachOffsetX: 0,
          attachDepth: 0
        };
        this.apparatus[id] = t;
        this.thermometers.push(t);
        return { ok: true, id: id };
      }

      if (SINGLETON_KINDS.indexOf(type) >= 0) {
        if (this.apparatus[type]) return { ok: false, reason: 'exists' };
        const preferred = DEFAULTS[type] ? DEFAULTS[type].x : GEOM.scene.w / 2;
        const spot = this.freeSpot(g.w, preferred);
        if (type === 'supply') {
          this.apparatus[type] = {
            kind: type, id: type, x: spot, baseY: benchY, on: false
          };
        } else if (type === 'joulemeter' || type === 'kwhmeter') {
          this.apparatus[type] = {
            kind: type, id: type, x: spot, baseY: benchY,
            total: 0, pinned: false, supplyConnected: false
          };
        } else {
          this.apparatus[type] = {
            kind: type, id: type, x: spot, baseY: benchY,
            tareOffset: 0
          };
        }
        return { ok: true, id: type };
      }

      if (CONTAINER_KINDS.indexOf(type) >= 0) {
        const id = this.nextId(type);
        const preferred = DEFAULTS[type] ? DEFAULTS[type].x : GEOM.scene.w / 2;
        const spot = this.freeSpot(g.w, preferred);
        this.apparatus[id] = new ThermalBody({
          kind: type,
          id: id,
          emptyMass: g.emptyMass,
          capacity: g.capacity,
          realistic: this.mode === 'realistic',
          x: spot,
          baseY: benchY
        });
        return { ok: true, id: id };
      }

      if (type === 'funnel') {
        const id = this.nextId(type);
        const spot = this.freeSpot(g.w, DEFAULTS.funnel.x);
        this.apparatus[id] = new FilterFunnel({
          id: id,
          emptyMass: g.emptyMass,
          capacity: g.capacity,
          realistic: this.mode === 'realistic',
          x: spot,
          baseY: benchY
        });
        return { ok: true, id: id };
      }

      if (type === 'lid') {
        const id = this.nextId(type);
        this.apparatus[id] = {
          kind: type, id: id, x: this.freeSpot(g.w, DEFAULTS.lid.x),
          baseY: benchY, targetId: null, emptyMass: g.emptyMass,
          capacity: g.capacity, pendingMass: 0, captureRate: 0, drainRate: 0
        };
        return { ok: true, id: id };
      }

      if (type === 'immersion' || type === 'coil') {
        const id = this.nextId(type);
        const spot = this.freeSpot(36, DEFAULTS.immersion.x);
        this.apparatus[id] = {
          kind: type,
          id: id,
          x: spot,
          tipY: benchY - 10,
          power: type === 'immersion' ? 40 : 400,
          connected: false,
          connection: null,
          attachedTo: null,
          attachOffsetX: 0,
          attachDepth: 0
        };
        return { ok: true, id: id };
      }

      if (type === 'plate') {
        const id = this.nextId(type);
        const spot = this.freeSpot(g.w, DEFAULTS.plate.x);
        this.apparatus[id] = {
          kind: type,
          id: id,
          x: spot,
          baseY: benchY,
          power: 400,
          on: false
        };
        return { ok: true, id: id };
      }

      if (type === 'timer') {
        const id = this.nextId(type);
        const spot = this.freeSpot(g.w, DEFAULTS.timer.x);
        this.apparatus[id] = {
          kind: type,
          id: id,
          x: spot,
          baseY: benchY,
          running: false,
          elapsed: 0
        };
        return { ok: true, id: id };
      }

      return { ok: false, reason: 'unknown' };
    }

    removeApparatus(ref) {
      const item = this.item(ref);
      if (!item) return false;
      if ((item.kind === 'funnel' && item.mass > 1e-9) ||
          this.funnels().some(f => f.targetId === item.id && f.mass > 1e-9)) return false;

      if (item.kind === 'thermometer') {
        this.thermometers = this.thermometers.filter(function (t) {
          return t.id !== item.id;
        });
      }

      if (CONTAINER_KINDS.indexOf(item.kind) >= 0) {
        this._detachFromContainer(item.id);
      }

      if (item.kind === 'plate') {
        const c = this.plateBeaker(item);
        if (c) {
          c.baseY = GEOM.scene.benchY;
          this._moveAttachedItems(c);
        }
      }

      if (item.kind === 'balance') {
        const c = this.balanceContainer();
        if (c) {
          c.baseY = GEOM.scene.benchY;
          this._moveAttachedItems(c);
        } else {
          const f = this.balanceFunnel();
          if (f) {
            f.baseY = GEOM.scene.benchY;
            f.targetId = null;
          }
        }
      }

      if (item.kind === 'supply') {
        for (const meter of this.items().filter(m => m.kind === 'joulemeter' || m.kind === 'kwhmeter')) meter.supplyConnected = false;
      }
      for (const heater of this.heaters()) {
        if (heater.connection === item.id) { heater.connection = null; heater.connected = false; }
      }
      delete this.apparatus[item.id];
      return true;
    }

    // ----- spawn placement -----------------------------------------------------

    _benchFootprint(item) {
      if (!item) return null;
      const benchY = GEOM.scene.benchY;
      const kind = item.kind;
      const g = GEOM[kind];
      if (!g) return null;

      if (CONTAINER_KINDS.indexOf(kind) >= 0 || kind === 'funnel' || kind === 'lid') {
        if (Math.abs(item.baseY - benchY) > 1) return null;
        return { x: item.x, w: g.w };
      }
      if (kind === 'immersion' || kind === 'coil') {
        if (item.tipY < benchY - 42) return null;
        return { x: item.x, w: 34 };
      }
      if (kind === 'thermometer') {
        if (item.bulbY < benchY - 42) return null;
        return { x: item.x, w: 26 };
      }
      if (SINGLETON_KINDS.indexOf(kind) >= 0 || kind === 'plate' || kind === 'timer') {
        return { x: item.x, w: g.w };
      }
      return null;
    }

    _occupiedBenchSpots() {
      const spots = [];
      for (const item of this.items()) {
        const spot = this._benchFootprint(item);
        if (spot) spots.push(spot);
      }
      return spots;
    }

    spotFree(x, width) {
      const margin = 22;
      for (const o of this._occupiedBenchSpots()) {
        if (Math.abs(x - o.x) < (width + o.w) / 2 + margin) return false;
      }
      return true;
    }

    freeSpot(width, preferred) {
      const minX = 85 + width / 2;
      const maxX = GEOM.scene.w - 85 - width / 2;
      const start = clamp(isFinite(preferred) ? preferred : GEOM.scene.w / 2, minX, maxX);
      if (this.spotFree(start, width)) return start;

      for (let d = 30; d <= GEOM.scene.w; d += 30) {
        for (const sign of [1, -1]) {
          const x = start + sign * d;
          if (x >= minX && x <= maxX && this.spotFree(x, width)) return x;
        }
      }

      // If the bench is extremely crowded, put the new item where it has the
      // largest clearance rather than directly on top of another item.
      const occupied = this._occupiedBenchSpots();
      let bestX = start;
      let bestClear = -Infinity;
      for (let x = minX; x <= maxX; x += 5) {
        let clear = Infinity;
        for (const o of occupied) {
          clear = Math.min(clear, Math.abs(x - o.x) - (width + o.w) / 2);
        }
        if (clear > bestClear) {
          bestClear = clear;
          bestX = x;
        }
      }
      return bestX;
    }

    // ----- supports ------------------------------------------------------------

    plateTop() {
      return GEOM.scene.benchY - GEOM.plate.h;
    }

    balanceTop() {
      return GEOM.scene.benchY - GEOM.balance.panTop;
    }

    plateBeaker(plateRef) {
      const plate = this.item(plateRef);
      if (!plate || plate.kind !== 'plate') return null;
      for (const c of this.containers()) {
        if (c.kind !== 'beaker') continue;
        if (Math.abs(c.baseY - this.plateTop()) < 2 &&
            Math.abs(c.x - plate.x) < 80) {
          return c;
        }
      }
      return null;
    }

    balanceContainer() {
      const balance = this.apparatus.balance;
      if (!balance) return null;
      for (const c of this.containers()) {
        if (Math.abs(c.baseY - this.balanceTop()) < 2 &&
            Math.abs(c.x - balance.x) < 80) {
          return c;
        }
      }
      return null;
    }

    balanceFunnel(funnelRef) {
      const balance = this.apparatus.balance;
      if (!balance) return null;
      const funnels = funnelRef ? [this.item(funnelRef)] : this.funnels();
      for (const f of funnels) {
        if (!f) continue;
        if (Math.abs(f.baseY - this.balanceTop()) < 2 &&
            Math.abs(f.x - balance.x) < 80) {
          return f;
        }
      }
      return null;
    }

    balanceItem() {
      return this.balanceContainer();
    }

    vesselMouthTop(c) {
      return c.baseY - GEOM[c.kind].h;
    }

    canPlaceOnPlate(kind) {
      return kind === 'beaker';
    }

    _nearestPlate(x, baseY) {
      const plateTop = this.plateTop();
      if (baseY > plateTop + 30 || baseY < plateTop - 160) return null;
      let best = null;
      let bestDist = Infinity;
      for (const plate of this.itemsOfKind('plate')) {
        const d = Math.abs(x - plate.x);
        if (d < 100 && d < bestDist) {
          best = plate;
          bestDist = d;
        }
      }
      return best;
    }

    _nearBalance(x, baseY) {
      const balance = this.apparatus.balance;
      if (!balance) return false;
      const panTop = this.balanceTop();
      return baseY <= panTop + 30 && baseY >= panTop - 160 &&
        Math.abs(x - balance.x) < 100;
    }

    previewContainerDrop(ref, x, baseY) {
      const c = this.item(ref);
      if (!c) return null;

      const plate = this._nearestPlate(x, baseY);
      const balance = this.apparatus.balance;
      const nearBalance = this._nearBalance(x, baseY);
      const plateTop = this.plateTop();
      const panTop = this.balanceTop();

      let target = 'bench';
      let snapX = clamp(x, 80, GEOM.scene.w - 80);
      let snapY = GEOM.scene.benchY;
      let valid = true;
      let message = '';

      const usePlate = plate && (!nearBalance ||
        Math.abs(x - plate.x) <= Math.abs(x - balance.x));

      if (usePlate) {
        target = 'plate';
        snapX = plate.x;
        snapY = plateTop;
        if (!this.canPlaceOnPlate(c.kind)) {
          valid = false;
          message = c.kind === 'cup'
            ? 'A foam cup must not be placed on the hot plate. Use a beaker.'
            : 'Only a glass beaker can go on the hot plate.';
        } else {
          const occupant = this.plateBeaker(plate);
          if (occupant && occupant.id !== c.id) {
            valid = false;
            message = 'That hot plate already has a beaker on it.';
          }
        }
      } else if (nearBalance) {
        target = 'balance';
        snapX = balance.x;
        snapY = panTop;
        const occupant = this.balanceItem();
        if (occupant && occupant.id !== c.id) {
          valid = false;
          message = 'The balance already has something on it.';
        }
      }

      return {
        target: target,
        targetId: target === 'plate' && plate ? plate.id :
          target === 'balance' && balance ? balance.id : null,
        valid: valid,
        message: message,
        snapX: snapX,
        snapY: snapY
      };
    }

    moveContainerRaw(ref, x, baseY) {
      const c = this.item(ref);
      if (!c) return false;
      if (!isFinite(x)) x = c.x;
      if (!isFinite(baseY)) baseY = GEOM.scene.benchY;
      c.x = clamp(x, 80, GEOM.scene.w - 80);
      c.baseY = clamp(baseY, 380, GEOM.scene.benchY);
      this._moveAttachedItems(c);
      return true;
    }

    dropContainer(ref, x, baseY) {
      const preview = this.previewContainerDrop(ref, x, baseY);
      if (!preview) return { ok: false, reason: 'missing' };
      if (!preview.valid) {
        return { ok: false, reason: preview.target, message: preview.message, preview: preview };
      }
      const c = this.item(ref);
      this.moveContainerRaw(c.id, preview.snapX, preview.snapY);
      return { ok: true, preview: preview };
    }

    funnelTarget(funnelRef) {
      const funnel = funnelRef ? this.item(funnelRef) : this.funnels()[0];
      if (!funnel || funnel.kind !== 'funnel' || !funnel.targetId) return null;
      const c = this.item(funnel.targetId);
      if (!c || CONTAINER_KINDS.indexOf(c.kind) < 0) return null;
      return c;
    }

    funnelOnBalance(funnelRef) {
      return !!this.balanceFunnel(funnelRef);
    }

    // Renderer-facing snapshot; contacts use the same geometry as the model.
    funnelRenderData(funnelRef) {
      const f = this.item(funnelRef);
      if (!f || f.kind !== 'funnel') return null;
      const state = f.state();
      const contacts = this.thermometers.concat(this.heaters().filter(
        h => h.kind === 'immersion' || h.kind === 'coil'
      )).filter(item => {
        const y = item.kind === 'thermometer' ? item.bulbY : item.tipY;
        return this.funnelIceAtPoint(item.x, y) === f ||
          (item.kind === 'thermometer' && this.funnelWaterAtPoint(item.x, y) === f);
      })
        .map(item => item.id);
      return {
        cubes: f.packedCubes().map(cube => Object.assign({}, cube)),
        waterMass: state.waterMass,
        waterLevel: clamp(state.waterMass / f.capacity, 0, 1),
        draining: f.draining,
        drainRate: f.drainRate,
        contacts: contacts
      };
    }

    previewFunnelDrop(ref, x, baseY) {
      const funnel = this.item(ref);
      if (!funnel || funnel.kind !== 'funnel') return null;
      if (funnel.mass > 1e-9) {
        if (Math.abs(x - funnel.x) > 1 || Math.abs(baseY - funnel.baseY) > 1) {
          return { valid: false, target: 'loaded', message: 'Empty the funnel before moving it; move the beaker instead.' };
        }
        return { valid: true, target: 'vessel', targetId: funnel.targetId, snapX: funnel.x, snapY: funnel.baseY };
      }
      const plate = this._nearestPlate(x, baseY);
      const balance = this.apparatus.balance;
      const plateTop = this.plateTop();
      const panTop = this.balanceTop();

      // Prefer snapping over a vessel mouth.  The funnel stem is allowed to
      // sit a little inside the mouth, and the position is relative to the
      // vessel so it follows a moved vessel.
      let vessel = null;
      let bestDx = Infinity;
      for (const c of this.containers()) {
        const mouth = this.vesselMouthTop(c);
        if (Math.abs(x - c.x) < 80 &&
            baseY <= mouth + 50 && baseY >= mouth - 130) {
          const d = Math.abs(x - c.x);
          if (d < bestDx) {
            bestDx = d;
            vessel = c;
          }
        }
      }
      if (vessel) {
        return {
          target: 'vessel',
          targetId: vessel.id,
          valid: !this.lidFor(vessel),
          message: this.lidFor(vessel) ? 'Remove the lid first.' : '',
          snapX: vessel.x,
          snapY: this.vesselMouthTop(vessel) + FUNNEL_MOUTH_OFFSET
        };
      }

      const nearBalance = this._nearBalance(x, baseY);
      if (nearBalance) {
        return {
          target: 'balance',
          targetId: balance.id,
          valid: false,
          message: 'Mount the funnel on a beaker before weighing it.',
          snapX: balance.x,
          snapY: panTop
        };
      }

      if (plate) {
        return {
          target: 'plate',
          targetId: plate.id,
          valid: false,
          message: 'The filter funnel cannot stand on the hot plate.',
          snapX: plate.x,
          snapY: plateTop
        };
      }

      return {
        target: 'bench',
        targetId: null,
        valid: true,
        message: '',
        snapX: clamp(x, 80, GEOM.scene.w - 80),
        snapY: GEOM.scene.benchY
      };
    }

    moveFunnelRaw(ref, x, baseY) {
      const funnel = this.item(ref);
      if (!funnel || funnel.kind !== 'funnel' || funnel.mass > 1e-9) return false;
      if (!isFinite(x)) x = funnel.x;
      if (!isFinite(baseY)) baseY = GEOM.scene.benchY;
      funnel.targetId = null;
      funnel.x = clamp(x, 80, GEOM.scene.w - 80);
      funnel.baseY = clamp(baseY, 176, GEOM.scene.benchY);
      this._moveAttachedItems(funnel);
      return true;
    }

    dropFunnel(ref, x, baseY) {
      const preview = this.previewFunnelDrop(ref, x, baseY);
      if (!preview) return { ok: false, reason: 'missing' };
      if (!preview.valid) {
        return { ok: false, reason: preview.target, message: preview.message, preview: preview };
      }
      const funnel = this.item(ref);
      funnel.x = preview.snapX;
      funnel.baseY = preview.snapY;
      funnel.targetId = preview.targetId;
      this._moveAttachedItems(funnel);
      return { ok: true, preview: preview };
    }

    // Lid coordinates use baseY at the vessel mouth when mounted.
    previewLidDrop(ref, x, baseY) {
      const lid = this.item(ref);
      if (!lid || lid.kind !== 'lid') return null;
      let vessel = null, best = Infinity;
      for (const c of this.containers()) {
        const d = Math.abs(x - c.x);
        if (d < 80 && d < best && Math.abs(baseY - this.vesselMouthTop(c)) <= 100) {
          vessel = c; best = d;
        }
      }
      if (vessel) {
        const occupied = this.funnels().some(f => f.targetId === vessel.id) ||
          this.lids().some(l => l.targetId === vessel.id && l.id !== lid.id);
        return { target: 'vessel', targetId: vessel.id, valid: !occupied,
          message: occupied ? 'The vessel mouth is occupied.' : '',
          snapX: vessel.x, snapY: this.vesselMouthTop(vessel) };
      }
      return { target: 'bench', targetId: null, valid: true, message: '',
        snapX: clamp(x, 80, GEOM.scene.w - 80), snapY: GEOM.scene.benchY };
    }

    // Pending liquid stays on a detached lid, including when the receiver is full.
    moveLidRaw(ref, x, baseY) {
      const lid = this.item(ref);
      if (!lid || lid.kind !== 'lid') return false;
      lid.targetId = null;
      lid.captureRate = lid.drainRate = 0;
      lid.x = clamp(Number.isFinite(x) ? x : lid.x, 80, GEOM.scene.w - 80);
      lid.baseY = clamp(Number.isFinite(baseY) ? baseY : GEOM.scene.benchY, 176, GEOM.scene.benchY);
      return true;
    }

    dropLid(ref, x, baseY) {
      const preview = this.previewLidDrop(ref, x, baseY);
      if (!preview) return { ok: false, reason: 'missing' };
      if (!preview.valid) return { ok: false, reason: preview.target, message: preview.message, preview: preview };
      const lid = this.item(ref);
      let returnedMass = 0;
      const receiver = this.item(lid.targetId);
      if (preview.target === 'bench' && receiver && lid.pendingMass > 0) {
        const amount = Math.min(lid.pendingMass, Math.max(0, receiver.capacity - receiver.mass));
        if (amount > 0 && receiver.addWater(amount, CONST.BOILING).ok) {
          lid.pendingMass -= amount;
          returnedMass = amount;
        }
      }
      lid.x = preview.snapX; lid.baseY = preview.snapY; lid.targetId = preview.targetId;
      lid.captureRate = lid.drainRate = 0;
      return { ok: true, preview: preview, returnedMass: returnedMass };
    }

    lidRenderData(ref) {
      const lid = this.item(ref);
      if (!lid || lid.kind !== 'lid') return null;
      return { targetId: lid.targetId, pendingMass: lid.pendingMass,
        capacity: lid.capacity, captureRate: lid.captureRate, drainRate: lid.drainRate };
    }

    movePlate(ref, x) {
      const plate = this.item(ref);
      if (!plate || plate.kind !== 'plate') return;
      const current = this.plateBeaker(plate);
      plate.x = clamp(x, 120, GEOM.scene.w - 120);
      if (current) {
        current.x = plate.x;
        current.baseY = this.plateTop();
        this._moveAttachedItems(current);
      }
    }

    moveBalance(x) {
      const balance = this.apparatus.balance;
      if (!balance) return;
      const current = this.balanceContainer();
      const funnel = current ? null : this.balanceFunnel();
      balance.x = clamp(x, 120, GEOM.scene.w - 120);
      if (current) {
        current.x = balance.x;
        current.baseY = this.balanceTop();
        this._moveAttachedItems(current);
      } else if (funnel) {
        funnel.x = balance.x;
        funnel.baseY = this.balanceTop();
      }
    }

    moveInstrument(ref, x) {
      const a = this.item(ref);
      if (!a) return;
      a.x = clamp(x, 80, GEOM.scene.w - 80);
    }

    _detachFromContainer(containerId) {
      for (const t of this.thermometers) {
        if (t.attachedTo === containerId) t.attachedTo = null;
      }
      for (const imm of this.heaters().filter(h => h.kind === 'immersion' || h.kind === 'coil')) {
        if (imm.attachedTo === containerId) imm.attachedTo = null;
      }
      for (const funnel of this.funnels()) {
        if (funnel.targetId === containerId) {
          funnel.targetId = null;
          funnel.baseY = GEOM.scene.benchY;
        }
      }
      for (const lid of this.lids()) {
        if (lid.targetId === containerId) {
          lid.targetId = null; lid.baseY = GEOM.scene.benchY;
          lid.captureRate = lid.drainRate = 0;
        }
      }
    }

    _moveAttachedItems(container) {
      for (const t of this.thermometers) {
        if (t.attachedTo === container.id) {
          t.x = container.x + t.attachOffsetX;
          t.bulbY = container.baseY - t.attachDepth;
        }
      }
      for (const imm of this.heaters().filter(h => h.kind === 'immersion' || h.kind === 'coil')) {
        if (imm.attachedTo === container.id) {
          imm.x = container.x + imm.attachOffsetX;
          imm.tipY = container.baseY - imm.attachDepth;
        }
      }
      for (const funnel of this.funnels()) {
        if (funnel.targetId === container.id) {
          funnel.x = container.x;
          funnel.baseY = container.baseY - GEOM[container.kind].h + FUNNEL_MOUTH_OFFSET;
          this._moveAttachedItems(funnel);
        }
      }
      for (const lid of this.lids()) {
        if (lid.targetId === container.id) {
          lid.x = container.x;
          lid.baseY = this.vesselMouthTop(container);
        }
      }
    }

    containerList() {
      return this.containers();
    }

    // ----- probes --------------------------------------------------------------

    funnelIceAtPoint(x, y) {
      return this.funnels().find(function (f) {
        const localY = y - f.baseY;
        if (f.realistic) {
          const localX = x - f.x;
          const coneWidth = localY <= -62 ? 9 + (-62 - localY) * 56 / 108 : 9;
          if (localY < -173 || localY > -41 || Math.abs(localX) > coneWidth + 3) return false;
          // Rotated cube's 16 x 18 SVG bounds, expanded by a 3 px probe
          // tip; packing's larger circles leave real gaps between pieces.
          return f.packedCubes().some(function (cube) {
            const a = cube.angle * Math.PI / 180;
            const dx = localX - cube.x, dy = localY - cube.y;
            const cx = dx * Math.cos(a) + dy * Math.sin(a);
            const cy = -dx * Math.sin(a) + dy * Math.cos(a);
            const ex = Math.max(0, Math.abs(cx) - 8 * cube.scale);
            const ey = Math.max(0, Math.abs(cy) - 9 * cube.scale);
            return ex * ex + ey * ey <= 9;
          });
        }
        return f.iceMass > 1e-9 && localY > funnelIceSurface(f) + 1e-6 &&
          localY <= -62 && Math.abs(x - f.x) <= 9 + (-62 - localY) * 56 / 108;
      }) || null;
    }

    funnelWaterAtPoint(x, y) {
      return this.funnels().find(function (f) {
        if (!f.realistic || f.state().waterMass <= 1e-9) return false;
        const localY = y - f.baseY;
        const surface = -62 - 108 * Math.sqrt(clamp(f.state().waterMass / f.capacity, 0, 1));
        const width = localY <= -62 ? 9 + (-62 - localY) * 56 / 108 : 9;
        return localY >= surface && localY <= -44 && Math.abs(x - f.x) <= width;
      }) || null;
    }

    containerAtPoint(x, y, opts) {
      const kinds = (opts && opts.kinds) || CONTAINER_KINDS;
      let best = null;
      let bestDist = Infinity;
      for (const c of this.containers()) {
        if (kinds.indexOf(c.kind) < 0) continue;
        const g = GEOM[c.kind];
        const top = c.baseY - g.h + 18;
        const bottom = c.baseY - 6;
        const halfW = g.w / 2 - 12;
        if (x >= c.x - halfW && x <= c.x + halfW && y >= top && y <= bottom) {
          const d = Math.abs(x - c.x);
          if (d < bestDist) {
            bestDist = d;
            best = c;
          }
        }
      }
      return best;
    }

    dropThermometer(id, x, bulbY) {
      const t = this.item(id);
      if (!t || t.kind !== 'thermometer') return { ok: false, reason: 'missing' };
      const f = this.funnelIceAtPoint(x, bulbY) || this.funnelWaterAtPoint(x, bulbY);
      if (f) {
        t.attachedTo = f.id; t.attachOffsetX = x - f.x; t.attachDepth = f.baseY - bulbY;
        t.x = x; t.bulbY = bulbY;
        return { ok: true, containerId: f.id };
      }
      const c = this.containerAtPoint(x, bulbY);
      if (c) {
        t.attachedTo = c.id;
        t.attachOffsetX = clamp(x - c.x, -(GEOM[c.kind].w / 2 - 22), GEOM[c.kind].w / 2 - 22);
        t.attachDepth = this.thermometerDepth(c);
        t.x = c.x + t.attachOffsetX;
        t.bulbY = c.baseY - t.attachDepth;
        return { ok: true, containerId: c.id };
      }
      t.attachedTo = null;
      t.x = clamp(x, 60, GEOM.scene.w - 132);
      t.bulbY = clamp(bulbY, 196, GEOM.scene.benchY - 8);
      return { ok: false };
    }

    thermometerDepth(c) {
      // Bulb radius is 10 px; leave clearance above the drawn bottom.
      const fill = this.waterFill(c);
      return Math.max(24, Math.min(45, (10 - fill.surfaceLocal) / 2 + 10));
    }

    moveThermometerRaw(id, x, bulbY) {
      const t = this.item(id);
      if (!t || t.kind !== 'thermometer') return;
      t.attachedTo = null;
      t.x = clamp(x, 60, GEOM.scene.w - 132);
      t.bulbY = clamp(bulbY, 196, GEOM.scene.benchY - 8);
    }

    dropImmersion(ref, x, tipY) {
      const imm = this.item(ref);
      if (!imm || imm.kind !== 'immersion' && imm.kind !== 'coil') return { ok: false, reason: 'missing' };
      const f = this.funnelIceAtPoint(x, tipY);
      if (f) {
        imm.attachedTo = f.id; imm.attachOffsetX = x - f.x; imm.attachDepth = f.baseY - tipY;
        imm.x = x; imm.tipY = tipY;
        return { ok: true, containerId: f.id };
      }
      const c = this.containerAtPoint(x, tipY, { kinds: ['beaker', 'cup'] });
      if (c) {
        imm.attachedTo = c.id;
        imm.attachOffsetX = clamp(x - c.x, -(GEOM[c.kind].w / 2 - 25), GEOM[c.kind].w / 2 - 25);
        imm.attachDepth = 18;
        imm.x = c.x + imm.attachOffsetX;
        imm.tipY = c.baseY - imm.attachDepth;
        return { ok: true, containerId: c.id };
      }
      imm.attachedTo = null;
      imm.x = clamp(x, 80, GEOM.scene.w - 80);
      imm.tipY = clamp(tipY, 218, GEOM.scene.benchY - 8);
      return { ok: false };
    }

    moveImmersionRaw(ref, x, tipY) {
      const imm = this.item(ref);
      if (!imm || imm.kind !== 'immersion' && imm.kind !== 'coil') return;
      imm.attachedTo = null;
      imm.x = clamp(x, 80, GEOM.scene.w - 80);
      imm.tipY = clamp(tipY, 218, GEOM.scene.benchY - 8);
    }

    waterFill(container) {
      return waterFillFor(container);
    }

    _resolveImmersion(immRef, container) {
      let imm = this.item(immRef);
      let c = container;
      // Tolerate the old immersionContact(container) / immersionMinMass(container) call.
      if (imm && CONTAINER_KINDS.indexOf(imm.kind) >= 0) {
        c = imm;
        imm = this.itemsOfKind('immersion')[0] || null;
      }
      return { imm: imm, container: c };
    }

    immersionMinMass(immRef, container) {
      const pair = this._resolveImmersion(immRef, container);
      const imm = pair.imm;
      const c = pair.container;
      if (!imm || !c) return 0;
      const g = GEOM[c.kind];
      const bottom = -10;
      const top = -g.h + 18;
      const span = bottom - top;
      const tipLocal = imm.tipY - c.baseY;
      const fillThreshold = clamp((bottom - tipLocal) / span, 0, 1);
      return fillThreshold * c.capacity;
    }

    immersionContact(immRef, container) {
      const pair = this._resolveImmersion(immRef, container);
      const imm = pair.imm;
      const c = pair.container;
      if (!imm || !c) return { immersed: false, reason: 'dry', fill: null };
      const st = c.state();
      const fill = this.waterFill(c);
      if (st.waterMass <= 1e-9) {
        return { immersed: false, reason: 'dry', fill: fill };
      }
      const tipLocal = imm.tipY - c.baseY;
      // At the water line itself the element is already exposed, not immersed.
      if (tipLocal <= fill.surfaceLocal + 1e-6) {
        return { immersed: false, reason: 'above', fill: fill };
      }
      return { immersed: true, reason: 'ok', fill: fill };
    }

    readThermometer(id) {
      const t = this.item(id);
      if (!t || t.kind !== 'thermometer') {
        return { immersed: false, temp: null, containerId: null };
      }
      const f = this.funnelIceAtPoint(t.x, t.bulbY);
      if (f) return { immersed: true, temp: f.realistic ? f.state().iceTemp : f.state().temp, containerId: f.id };
      const wetFunnel = this.funnelWaterAtPoint(t.x, t.bulbY);
      if (wetFunnel) return { immersed: true, temp: wetFunnel.state().waterTemp, containerId: wetFunnel.id };
      const c = this.containerAtPoint(t.x, t.bulbY);
      if (!c) return { immersed: false, temp: null, containerId: null };
      const st = c.state();
      if (st.mass <= 1e-9) {
        return { immersed: false, temp: null, containerId: c.id, empty: true };
      }
      const fill = this.waterFill(c);
      const bulbLocal = t.bulbY - c.baseY;
      if (st.waterMass <= 1e-9) {
        return { immersed: false, temp: null, containerId: c.id, dry: true, fill: fill };
      }
      if (bulbLocal <= fill.surfaceLocal + 1e-6) {
        return { immersed: false, temp: null, containerId: c.id, aboveLiquid: true, fill: fill };
      }
      return { immersed: true, temp: c.realistic ? st.waterTemp : st.temp, containerId: c.id, fill: fill };
    }

    // ----- materials -----------------------------------------------------------

    addWaterTo(ref, grams, tempC) {
      const c = this.item(ref);
      if (!c || CONTAINER_KINDS.indexOf(c.kind) < 0) {
        return { ok: false, reason: 'missing' };
      }
      return c.addWater(grams, tempC);
    }

    addIceTo(ref, grams, tempC) {
      const c = this.item(ref);
      if (!c || CONTAINER_KINDS.indexOf(c.kind) < 0) {
        return { ok: false, reason: 'missing' };
      }
      return c.addIce(grams, tempC === undefined ? 0 : tempC);
    }

    emptyContainer(ref) {
      const c = this.item(ref);
      if (!c || CONTAINER_KINDS.indexOf(c.kind) < 0) return;
      c.empty();
    }

    addIceToFunnel(funnelRef, grams, tempC) {
      // Tolerate addIceToFunnel(grams, tempC).
      if (typeof funnelRef === 'number') {
        tempC = grams;
        grams = funnelRef;
        funnelRef = null;
      }
      const funnel = funnelRef ? this.item(funnelRef) : this.funnels()[0];
      if (!funnel || funnel.kind !== 'funnel') return { ok: false, reason: 'missing' };
      const target = this.funnelTarget(funnel);
      if (!target || target.kind !== 'beaker') return { ok: false, reason: 'no-target', message: 'Place the funnel over a beaker first.' };
      return funnel.addIce(grams, tempC === undefined ? 0 : tempC);
    }

    emptyFunnel(funnelRef) {
      const funnel = funnelRef ? this.item(funnelRef) : this.funnels()[0];
      if (funnel && funnel.kind === 'funnel') funnel.empty();
    }

    // Liquid remains until a step drains it.
    addWaterToFunnel(funnelRef, grams, tempC) {
      if (typeof funnelRef === 'number') {
        tempC = grams; grams = funnelRef; funnelRef = null;
      }
      const funnel = funnelRef ? this.item(funnelRef) : this.funnels()[0];
      if (!funnel || funnel.kind !== 'funnel') return { ok: false, reason: 'missing' };
      const target = this.funnelTarget(funnel);
      if (!target || target.kind !== 'beaker') return { ok: false, reason: 'no-target', message: 'Place the funnel over a beaker first.' };
      const result = funnel.addWater(grams, tempC);
      if (result.ok) result.drained = 0;
      return result;
    }

    // ----- electrical ----------------------------------------------------------

    connectHeater(ref, destination) {
      const heater = this.item(ref);
      if (!heater || (heater.kind !== 'immersion' && heater.kind !== 'coil')) return false;
      if (heater.connection) return false;
      const target = destination === undefined ? (this.apparatus.joulemeter || this.apparatus.kwhmeter || this.apparatus.supply) : this.item(destination);
      if (!target || !['joulemeter', 'kwhmeter', 'supply'].includes(target.kind)) return false;
      heater.connection = target.id;
      heater.connected = true;
      return true;
    }

    disconnectHeater(ref) {
      const heater = this.item(ref);
      if (!heater || (heater.kind !== 'immersion' && heater.kind !== 'coil')) return false;
      heater.connection = null;
      heater.connected = false;
      return true;
    }

    connectMeter(ref) {
      const meter = this.item(ref);
      if (!meter || !['joulemeter', 'kwhmeter'].includes(meter.kind) || !this.apparatus.supply || meter.supplyConnected) return false;
      meter.supplyConnected = true;
      return true;
    }

    disconnectMeter(ref) {
      const meter = this.item(ref);
      if (!meter || !['joulemeter', 'kwhmeter'].includes(meter.kind)) return false;
      meter.supplyConnected = false;
      return true;
    }

    setPlate(ref, on) {
      const plate = this.item(ref);
      if (!plate || plate.kind !== 'plate') return false;
      plate.on = !!on;
      return true;
    }

    togglePlate(ref) {
      const plate = this.item(ref);
      return plate && plate.kind === 'plate' ? this.setPlate(ref, !plate.on) : false;
    }

    get connectedHeater() {
      const heater = this.heaters().filter(function (h) { return h.connected; })[0];
      return heater ? heater.id : null;
    }

    setPower(ref, watts) {
      const a = this.item(ref);
      if (!a || HEATER_KINDS.indexOf(a.kind) < 0) return false;
      const opts = POWER_OPTIONS[a.kind];
      if (opts.indexOf(watts) < 0) return false;
      a.power = watts;
      return true;
    }

    cyclePower(ref) {
      const a = this.item(ref);
      if (!a || HEATER_KINDS.indexOf(a.kind) < 0) return false;
      const opts = POWER_OPTIONS[a.kind];
      const i = opts.indexOf(a.power);
      a.power = opts[(i + 1) % opts.length];
      return true;
    }

    setSupply(on) {
      if (!this.apparatus.supply) return false;
      this.apparatus.supply.on = !!on;
      return true;
    }

    toggleSupply() {
      if (!this.apparatus.supply) return;
      this.apparatus.supply.on = !this.apparatus.supply.on;
    }

    zeroMeter(ref) {
      const meter = this.item(ref || 'joulemeter');
      if (!meter || !['joulemeter', 'kwhmeter'].includes(meter.kind)) return false;
      meter.total = 0;
      return true;
    }

    immersionContainer(ref) {
      const imm = this.item(ref);
      if (!imm || imm.kind !== 'immersion' && imm.kind !== 'coil') return null;
      return this.funnelIceAtPoint(imm.x, imm.tipY) || this.containerAtPoint(imm.x, imm.tipY, { kinds: ['beaker', 'cup'] });
    }

    heaterStatus(ref) {
      const heater = this.item(ref);
      if (!heater || HEATER_KINDS.indexOf(heater.kind) < 0) {
        return {
          id: null, kind: null, connected: false, active: false, power: 0,
          code: 'unknown', message: 'No heater selected.'
        };
      }

      const base = {
        id: heater.id,
        kind: heater.kind,
        connected: heater.kind === 'plate' ? false : !!heater.connection,
        connection: heater.connection || null,
        active: false,
        power: 0,
        configuredPower: heater.power,
        target: null,
        targetId: null,
        code: 'disconnected',
        message: this.labelOf(heater) + ' is not connected.'
      };

      if (heater.kind === 'plate') {
        if (!heater.on) return Object.assign(base, { code: 'plate-off', message: 'Hot plate is off.' });
      } else {
        if (!heater.connection) return base;
        const supply = this.apparatus.supply;
        const route = this.apparatus[heater.connection];
        if (!supply) return Object.assign(base, { code: 'no-supply', message: 'No power supply is on the bench.' });
        if (!route || (route.kind !== 'supply' && !route.supplyConnected)) {
          return Object.assign(base, { code: 'meter-disconnected', message: 'Meter is not connected to the supply.' });
        }
        if (!supply.on) return Object.assign(base, { code: 'supply-off', message: 'Power supply is off.' });
      }

      if (heater.kind === 'immersion' || heater.kind === 'coil') {
        const c = this.immersionContainer(heater);
        if (!c) {
          return Object.assign(base, {
            code: 'not-immersed',
            message: this.labelOf(heater) + ' is not inside a beaker or cup.'
          });
        }
        if (c.kind === 'funnel') {
          return Object.assign(base, { active: true, power: heater.power, code: 'heating',
            target: c, targetId: c.id, message: 'Heating retained ice.' });
        }
        const contact = this.immersionContact(heater, c);
        if (!contact.immersed) {
          if (contact.reason === 'dry') {
            return Object.assign(base, {
              code: 'dry',
              target: c,
              targetId: c.id,
              message: this.labelOf(heater) + ' needs liquid water. Do not heat it dry.'
            });
          }
          return Object.assign(base, {
            code: 'exposed',
            target: c,
            targetId: c.id,
            message: this.labelOf(heater) + ' element is above the water line.'
          });
        }
        return Object.assign(base, {
          active: true,
          power: heater.power,
          code: 'heating',
          target: c,
          targetId: c.id,
          message: 'Heating ' + this.labelOf(c).toLowerCase() + '.'
        });
      }

      // Hot plate
      const beaker = this.plateBeaker(heater);
      if (!beaker) {
        return Object.assign(base, {
          code: 'no-vessel',
          message: this.labelOf(heater) + ' needs a beaker on it.'
        });
      }
      if (beaker.state().mass <= 1e-9) {
        return Object.assign(base, {
          code: 'empty',
          target: beaker,
          targetId: beaker.id,
          message: 'The beaker on ' + this.labelOf(heater).toLowerCase() + ' is empty.'
        });
      }
      return Object.assign(base, {
        active: true,
        power: heater.power,
        code: 'heating',
        target: beaker,
        targetId: beaker.id,
        message: 'Heating ' + this.labelOf(beaker).toLowerCase() + ' on ' + this.labelOf(heater).toLowerCase() + '.'
      });
    }

    electricalStatus() {
      const connected = this.heaters().filter(function (h) { return h.connection || h.kind === 'plate'; });
      const branches = connected.map((h) => this.heaterStatus(h.id));
      const active = branches.filter(function (b) { return b.active; });

      let code = 'no-heater';
      let message = 'No heater is connected or switched on.';

      if (!connected.length) {
        code = 'no-heater';
        message = 'No heater is connected or switched on.';
      } else if (!active.length) {
        const first = branches[0];
        code = first ? first.code : 'inactive';
        message = first ? first.message : 'No heater is delivering power.';
      } else if (active.length === 1) {
        code = 'heating';
        message = active[0].message;
      } else {
        code = 'heating';
        const power = active.reduce(function (sum, b) { return sum + b.power; }, 0);
        message = 'Heating with ' + active.length + ' heaters in parallel (' + power + ' W total).';
      }

      return {
        active: active.length > 0,
        activeCount: active.length,
        power: active.reduce(function (sum, b) { return sum + b.power; }, 0),
        branches: branches,
        targets: active.map(function (b) { return b.target; }),
        code: code,
        message: message
      };
    }

    currentPower() {
      return this.electricalStatus().power;
    }

    branchForTarget(targetId) {
      const status = this.electricalStatus();
      return status.branches.filter(function (b) {
        return b.active && b.targetId === targetId;
      });
    }

    // ----- balance -------------------------------------------------------------

    weighing() {
      const balance = this.apparatus.balance;
      if (!balance) {
        return { present: false, gross: 0, reading: 0, tareOffset: 0, containerId: null };
      }
      const item = this.balanceItem();
      if (!item) {
        return {
          present: false,
          gross: 0,
          reading: 0,
          tareOffset: balance.tareOffset,
          containerId: null
        };
      }
      let gross = item.grossMass();
      for (const funnel of this.funnels()) {
        if (funnel.targetId === item.id) gross += funnel.grossMass();
      }
      for (const lid of this.lids()) {
        if (lid.targetId === item.id) gross += lid.emptyMass + lid.pendingMass;
      }
      return {
        present: true,
        gross: gross,
        reading: gross - balance.tareOffset,
        tareOffset: balance.tareOffset,
        containerId: item.id
      };
    }

    tareBalance() {
      const balance = this.apparatus.balance;
      if (!balance) return false;
      balance.tareOffset = this.weighing().gross;
      return true;
    }

    // ----- timer ---------------------------------------------------------------

    _resolveTimer(ref) {
      if (ref) return this.item(ref);
      return this.itemsOfKind('timer')[0] || null;
    }

    startTimer(ref) {
      const t = this._resolveTimer(ref);
      if (t) t.running = true;
    }

    stopTimer(ref) {
      const t = this._resolveTimer(ref);
      if (t) t.running = false;
    }

    toggleTimer(ref) {
      const t = this._resolveTimer(ref);
      if (t) t.running = !t.running;
    }

    resetTimer(ref) {
      const t = this._resolveTimer(ref);
      if (!t) return;
      t.elapsed = 0;
      t.running = false;
    }

    // ----- stepping ------------------------------------------------------------

    step(dt) {
      if (!(dt > 0) || !Number.isFinite(dt)) return this.electricalStatus();
      // Keep the browser's 1/60 s path allocation-free. Larger realistic
      // steps interleave all processes at most 0.25 s apart; Ideal is unchanged.
      if (this.mode !== 'realistic' || dt <= 0.25) return this._step(dt);
      const count = Math.ceil(dt / 0.25);
      const slice = dt / count;
      const funnels = this.funnels();
      const drained = funnels.map(() => 0);
      const lids = this.lids();
      const captured = lids.map(() => 0), lidDrained = lids.map(() => 0);
      let status;
      for (let n = 0; n < count; n++) {
        const current = this._step(slice);
        if (n === 0) status = current;
        for (let i = 0; i < funnels.length; i++) {
          drained[i] += funnels[i].drainRate * slice;
        }
        for (let i = 0; i < lids.length; i++) {
          captured[i] += lids[i].captureRate * slice;
          lidDrained[i] += lids[i].drainRate * slice;
        }
      }
      for (let i = 0; i < funnels.length; i++) {
        funnels[i].draining = drained[i] > 0;
        funnels[i].drainRate = drained[i] / dt;
      }
      for (let i = 0; i < lids.length; i++) {
        lids[i].captureRate = captured[i] / dt;
        lids[i].drainRate = lidDrained[i] / dt;
      }
      return status;
    }

    _step(dt) {
      this.time += dt;

      for (const item of this.itemsOfKind('timer')) {
        if (item.running) item.elapsed += dt;
      }

      for (const lid of this.lids()) {
        lid.captureRate = lid.drainRate = 0;
        const receiver = this.item(lid.targetId);
        if (this.mode !== 'realistic' || !receiver) continue;
        // Condensation releases latent heat to the lid/room, not the water.
        // Return stored liquid at 100 °C over a short characteristic lag.
        const amount = Math.min(lid.pendingMass,
          Math.max(lid.pendingMass * -Math.expm1(-dt / 2), 0.01 * dt),
          Math.max(0, receiver.capacity - receiver.mass));
        if (amount > 0 && receiver.addWater(amount, CONST.BOILING).ok) {
          lid.pendingMass -= amount;
          lid.drainRate = amount / dt;
        }
      }

      const status = this.electricalStatus();
      for (const original of status.branches) {
        // Earlier branches may have removed contact or exhausted a load.
        const branch = this.heaterStatus(original.id);
        if (!branch.active || !branch.target) continue;
        const heater = this.item(branch.id);
        const q = branch.power * dt;
        let delivered;
        if (branch.target.kind === 'funnel') {
          const f = branch.target;
          const depth = Math.max(0, (f.baseY - heater.tipY - 62) / 108);
          const minIce = f.realistic ? 0 : f.capacity * depth * depth;
          const solid = f.realistic ? f.solid : f;
          const warming = Math.max(0, -solid.mass * CONST.G * CONST.L_FUSION - solid.energy);
          // Realistic contact is rechecked after each bounded substep against
          // the packed cubes; the old continuous-envelope depth cutoff is
          // only valid for Ideal. Never deliver beyond the remaining ice.
          delivered = Math.min(q, warming + Math.max(0, f.iceMass - minIce) * CONST.G * CONST.L_FUSION);
          solid.energy += delivered;
          if (f.realistic) { f.normalizeSolid(); f.syncPhases(); }
          f.syncCubes();
        } else {
          const minMass = (branch.kind === 'immersion' || branch.kind === 'coil')
            ? this.immersionMinMass(heater, branch.target) : 0;
          const beforeBoiled = branch.target.boiledAway;
          delivered = branch.target.addHeat(q, minMass);
          const lid = this.mode === 'realistic' && this.lidFor(branch.target);
          if (lid) {
            const captured = Math.min(Math.max(0, branch.target.boiledAway - beforeBoiled) * 0.85,
              Math.max(0, lid.capacity - lid.pendingMass));
            lid.pendingMass += captured;
            lid.captureRate += captured / dt;
          }
        }
        if (this.apparatus[heater.connection] && this.apparatus[heater.connection].kind !== 'supply') {
          this.apparatus[heater.connection].total += delivered;
        }
      }
      for (const f of this.funnels()) {
        const receiver = this.funnelTarget(f);
        f.draining = false;
        f.drainRate = 0;
        if (!receiver || receiver.kind !== 'beaker') continue;
        // Individual pieces no larger than 1 g fit through the outlet.
        for (const cube of f.cubes.slice()) {
          if (cube.mass > 1 + 1e-9 || cube.mass > receiver.capacity - receiver.mass + 1e-9) continue;
          const temp = f.realistic ? f.state().iceTemp : f.state().temp;
          const energy = iceEnergy(cube.mass, temp);
          if (f.realistic) {
            f.solid.mass -= cube.mass; f.solid.energy -= energy; f.syncPhases();
            receiver.addIce(cube.mass, temp);
          } else {
            f.mass -= cube.mass; f.energy -= energy;
            receiver.mass += cube.mass; receiver.energy += energy;
            receiver.settle();
          }
          f.cubes.splice(f.cubes.indexOf(cube), 1);
        }
        const st = f.state();
        const room = Math.max(0, receiver.capacity - receiver.mass);
        // Square-root head gives a finite draining time; ice obstructs the outlet.
        const rate = 4 * Math.sqrt(Math.min(1, st.waterMass / 20)) / (1 + st.iceMass / 20);
        const amount = Math.min(st.waterMass, room, rate * dt);
        if (amount > 0) {
          const temp = f.realistic ? st.waterTemp : st.temp;
          const energy = amount * CONST.G * CONST.C_WATER * temp;
          if (f.realistic) {
            f.liquid.mass -= amount; f.liquid.energy -= energy; f.syncPhases();
            receiver.addWater(amount, temp);
          } else {
            f.mass -= amount; f.energy -= energy;
            receiver.mass += amount; receiver.energy += energy;
            receiver.settle();
          }
          f.draining = true; f.drainRate = amount / dt;
        }
        if (f.mass <= 0) { f.mass = 0; f.energy = 0; }
      }
      if (this.mode === 'realistic') {
        // Conductance in W/K: foam insulates better than glass. Ambient
        // exchange is not electrical input and must not affect either meter.
        const conductance = { beaker: 0.8, cup: 0.15, funnel: 0.6 };
        for (const body of this.containers().concat(this.funnels())) {
          body.exchange(dt);
          const st = body.state();
          if (!st.mass) continue;
          const part = st.waterMass > 0 ? body.liquid : body.solid;
          const partState = part.state();
          const capacity = part.mass * CONST.G *
            (st.waterMass > 0 ? CONST.C_WATER : CONST.C_ICE);
          const covered = body.kind !== 'funnel' && this.lidFor(body);
          const fraction = -Math.expm1(-conductance[body.kind] * (covered ? 0.65 : 1) * dt / capacity);
          const q = capacity * (CONST.AMBIENT - partState.temp) * fraction;
          part.energy += q;
          body.normalizeSolid();
          body.syncPhases();
          if (body.kind === 'funnel') body.syncCubes();
        }
        // Open vessel surface evaporation carries liquid sensible energy and
        // latent heat away. Bound by available sensible energy so a large
        // step cannot manufacture ice or negative liquid energy.
        for (const body of this.containers()) {
          const liquid = body.liquid;
          if (!liquid.mass || liquid.energy <= 0) continue;
          const temp = liquid.state().temp;
          const rate = 0.00002 * Math.exp(Math.max(0, temp - 20) / 14) *
            (this.lidFor(body) ? 0.3 : 1);
          const vaporEnergy = CONST.G * (CONST.C_WATER * temp + CONST.L_VAPOR);
          const dm = Math.min(rate * dt, liquid.mass, liquid.energy / vaporEnergy);
          liquid.mass -= dm;
          liquid.energy -= dm * vaporEnergy;
          liquid.boiledAway += dm;
          body.syncPhases();
        }
      }
      for (const f of this.funnels()) {
        f.displayDrainRate += (f.drainRate - f.displayDrainRate) * -Math.expm1(-dt / 2);
        if (f.displayDrainRate >= 0.005) f.showDraining = true;
        else if (f.displayDrainRate < 0.003) f.showDraining = false;
        f.dripMass += f.drainRate * dt;
        f.dripTime = Math.max(0, f.dripTime - dt);
        if (f.dripMass >= 0.05 && f.dripTime === 0) {
          f.dripMass %= 0.05;
          f.dripTime = 0.4;
        }
        f._packedCubes = packFunnelCubes(f.cubes, f._packedCubes, dt);
      }
      this._lastStatus = status;
      return status;
    }

    status() {
      return this.electricalStatus();
    }
  }

  // ---------------------------------------------------------------------------
  // Wiring geometry (DOM-free so the tests can verify cable counts/endpoints)
  // ---------------------------------------------------------------------------

  /*
   * Distinct coloured contacts for each device.  A wire run consists of one
   * red wire and one black wire between the correspondingly coloured contacts.
   * The supply has a fixed output pair. Heaters have clearly separated
   * red/black lugs.
   */
  function terminalFor(item, towardX) {
    if (!item) return null;
    const side = towardX >= item.x ? 'right' : 'left';

    if (item.kind === 'supply') {
      const x = item.x + 76;
      return {
        side: 'right',
        red: { x: x, y: item.baseY - 58 },
        black: { x: x, y: item.baseY - 33 }
      };
    }

    if (item.kind === 'immersion' || item.kind === 'coil') {
      return {
        side: side,
        red: { x: item.x - 9, y: item.tipY - 212 },
        black: { x: item.x + 9, y: item.tipY - 212 }
      };
    }

    return null;
  }

  /*
   * The joulemeter keeps physically distinct input and output contact pairs,
   * fixed on the left (input) and right (output) sides regardless of where
   * the supply or heaters are placed.  Every parallel heater branch shares
   * only the output contacts; the supply run is the only thing on the input
   * side, so a supply and a heater sitting on the same side of the meter can
   * never reuse the same red/black points.
   */
  function meterTerminal(item, role) {
    if (!item || (item.kind !== 'joulemeter' && item.kind !== 'kwhmeter')) return null;
    const side = role === 'input' ? 'left' : 'right';
    const x = item.x + (side === 'right' ? 76 : -76);
    return {
      side: side,
      red: { x: x, y: item.baseY - 58 },
      black: { x: x, y: item.baseY - 33 }
    };
  }

  function makeWireRun(from, to, live, fromTerminal, toTerminal) {
    const a = fromTerminal || terminalFor(from, to.x);
    const b = toTerminal || terminalFor(to, from.x);
    if (!a || !b) return null;
    return {
      fromId: from.id,
      toId: to.id,
      live: !!live,
      red: { from: a.red, to: b.red },
      black: { from: a.black, to: b.black }
    };
  }

  function wireRuns(bench) {
    const runs = [];
    const supply = bench.apparatus.supply;
    for (const meter of bench.items().filter(m => m.kind === 'joulemeter' || m.kind === 'kwhmeter')) {
      if (supply && meter.supplyConnected) {
        const run = makeWireRun(supply, meter, supply.on, terminalFor(supply, meter.x), meterTerminal(meter, 'input'));
        if (run) runs.push(run);
      }
    }
    for (const heater of bench.heaters()) {
      const source = bench.apparatus[heater.connection];
      if (!source) continue;
      const output = source.kind === 'supply' ? null : meterTerminal(source, 'output');
      const run = makeWireRun(source, heater, bench.heaterStatus(heater.id).active, output, null);
      if (run) runs.push(run);
    }

    return runs;
  }

  return {
    CONST: CONST,
    GEOM: GEOM,
    DEFAULTS: DEFAULTS,
    POWER_OPTIONS: POWER_OPTIONS,
    KIND_LABELS: KIND_LABELS,
    CONTAINER_KINDS: CONTAINER_KINDS,
    HEATER_KINDS: HEATER_KINDS,
    SINGLETON_KINDS: SINGLETON_KINDS,
    ThermalBody: ThermalBody,
    FilterFunnel: FilterFunnel,
    HeatBench: HeatBench,
    iceEnergy: iceEnergy,
    funnelIceSurface: funnelIceSurface,
    terminalFor: terminalFor,
    meterTerminal: meterTerminal,
    wireRuns: wireRuns,
    round: round
  };
});
