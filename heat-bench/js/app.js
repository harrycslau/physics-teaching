(function () {
  'use strict';

  const HB = window.HeatBench;
  if (!HB) return;

  const GEOM = HB.GEOM;
  const SCENE = GEOM.scene;
  const C = HB.CONST;
  const MODEL = new HB.HeatBench();
  const SVGNS = 'http://www.w3.org/2000/svg';

  const CONTAINER_KINDS = HB.CONTAINER_KINDS;
  const POWER_OPTIONS = HB.POWER_OPTIONS;
  const SINGLETON_KINDS = HB.SINGLETON_KINDS;
  const SCENE_NAMES = {
    beaker: 'Beaker',
    cup: 'Foam cup',
    funnel: 'Filter funnel',
    lid: 'Vented lid',
    plate: 'Hot plate',
    immersion: 'Heater',
    coil: 'Coil',
    thermometer: 'Thermo',
    timer: 'Timer'
  };

  const HINTS = [
    'Start on the empty bench: add a beaker, the balance and the joulemeter from the toolbar. Tare the empty beaker, then add water.',
    'For melting, mount a funnel on a beaker, tare the combination on the balance, add ice and heat it while collecting meltwater.',
    'For boiling, zero the joulemeter and reset the timer together, then compare the energy and the mass lost over the same interval.'
  ];

  const ui = {
    selected: null,
    drag: null,
    speed: 1,
    hintStep: 0,
    waterAmount: 100,
    iceAmount: 20,
    waterTemp: 20,
    iceTemp: 0,
    timeAnim: 0,
    toastTimer: null,
    toolbarSig: '',
    lidKey: null
  };

  // ---------------------------------------------------------------------------
  // DOM references
  // ---------------------------------------------------------------------------

  const bench = document.getElementById('bench');
  const toast = document.getElementById('toast');
  const hintBox = document.getElementById('hint-box');
  const hintBtn = document.getElementById('btn-hint');
  const resetBtn = document.getElementById('btn-reset');
  const speedBtn = document.getElementById('btn-speed');
  const modeSel = document.getElementById('thermal-mode');
  const toolbar = document.getElementById('toolbar');
  const materialTarget = document.getElementById('material-target');
  const addWaterBtn = document.getElementById('btn-add-water');
  const addIceBtn = document.getElementById('btn-add-ice');
  const waterAmountSel = document.getElementById('water-amount');
  const waterTempSel = document.getElementById('water-temp');
  const iceAmountSel = document.getElementById('ice-amount');
  const iceTempSel = document.getElementById('ice-temp');
  const pinnedList = document.getElementById('pinned-list');
  const selectionPanel = document.getElementById('selection-panel');
  const selectionTitle = document.getElementById('selection-title');
  const selectionBody = document.getElementById('selection-body');

  // ---------------------------------------------------------------------------
  // SVG helpers
  // ---------------------------------------------------------------------------

  function el(tag, attrs, parent) {
    const node = document.createElementNS(SVGNS, tag);
    if (attrs) {
      for (const k in attrs) node.setAttribute(k, attrs[k]);
    }
    if (parent) parent.appendChild(node);
    return node;
  }

  function deco(node) {
    node.setAttribute('pointer-events', 'none');
    return node;
  }

  function setXY(node, x, y) {
    node.setAttribute('transform', 'translate(' + x + ',' + y + ')');
  }

  function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
  }

  function setGroupLabel(view, item, suffix) {
    const text = labelOf(item) + suffix;
    if (view.group.getAttribute('aria-label') !== text) {
      view.group.setAttribute('aria-label', text);
    }
  }

  function toLocal(svgRoot, evt) {
    const pt = svgRoot.createSVGPoint();
    pt.x = evt.clientX;
    pt.y = evt.clientY;
    const m = svgRoot.getScreenCTM();
    if (!m) return { x: evt.clientX, y: evt.clientY };
    return pt.matrixTransform(m.inverse());
  }

  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  function fmtTemp(t) {
    if (t === null || t === undefined) return '—';
    return t.toFixed(1).replace('-', '−') + ' °C';
  }

  function fmtMass(g) {
    return g.toFixed(1) + ' g';
  }

  function fmtJ(j) {
    return Math.round(j) + ' J';
  }

  function fmtTime(s) {
    const m = Math.floor(s / 60);
    const sec = s - m * 60;
    return String(m).padStart(2, '0') + ':' + sec.toFixed(1).padStart(4, '0');
  }

  function waterColor(temp) {
    return '#7ec7eb';
  }

  function labelOf(itemOrId) {
    return MODEL.labelOf(itemOrId);
  }

  function sceneName(item) {
    const base = SCENE_NAMES[item.kind] || labelOf(item);
    const items = MODEL.itemsOfKind(item.kind);
    if (items.length <= 1) return base;
    return base + ' ' + (items.indexOf(item) + 1);
  }

  function selectedItem() {
    return ui.selected ? MODEL.item(ui.selected.id) : null;
  }

  function plateForContainer(c) {
    if (!c || c.kind !== 'beaker') return null;
    for (const plate of MODEL.itemsOfKind('plate')) {
      if (MODEL.plateBeaker(plate) === c) return plate;
    }
    return null;
  }

  function containerLocation(c) {
    if (!c) return '';
    const plate = plateForContainer(c);
    if (plate) return 'On the ' + labelOf(plate).toLowerCase();
    if (MODEL.balanceContainer() === c) return 'On the balance';
    return 'On the bench';
  }

  function containerContents(c) {
    const st = c.state();
    if (st.mass <= 1e-9) return 'Empty';
    const bits = [];
    if (st.waterMass > 0.05) bits.push('water');
    if (st.iceMass > 0.05) bits.push('ice');
    let text = bits.join(' + ') || 'Empty';
    if (st.waterMass > 0.05 && st.iceMass > 0.05 && MODEL.mode === 'realistic') {
      text += ' · water ' + fmtTemp(st.waterTemp) + ' · ice ' + fmtTemp(st.iceTemp);
    } else if (bits.length && st.temp !== null) {
      text += ' at ' + fmtTemp(MODEL.mode === 'realistic' && st.iceMass > 0.05 && st.waterMass <= 0.05 ? st.iceTemp : st.temp);
    }
    return text;
  }

  function funnelContents(f) {
    const st = f.state();
    const data = MODEL.funnelRenderData(f.id);
    return 'Solid ice: ' + fmtMass(st.iceMass) + ' · Retained liquid: ' +
      fmtMass(data.waterMass) + (MODEL.mode === 'realistic' && st.iceMass > 0.05 && st.waterMass > 0.05
        ? ' · ice ' + fmtTemp(st.iceTemp) + ' · water ' + fmtTemp(st.waterTemp)
        : (st.iceMass > 0.05 && MODEL.mode === 'realistic' ? ' · ' + fmtTemp(st.iceTemp)
          : (st.waterMass > 0.05 && st.temp !== null ? ' · ' + fmtTemp(st.temp) : '')));
  }

  function funnelLocation(f) {
    if (!f) return '';
    const target = MODEL.funnelTarget(f);
    if (target) return 'Over ' + labelOf(target).toLowerCase();
    if (MODEL.funnelOnBalance(f)) return 'On the balance';
    return 'On the bench';
  }

  function balanceItemLabel(w) {
    if (!w.present) return 'Pan is empty';
    return labelOf(w.containerId) + ' on the pan';
  }

  function thermometerText(t) {
    const r = MODEL.readThermometer(t.id);
    if (!r.immersed) return 'Not immersed';
    return fmtTemp(r.temp);
  }

  function thermometerSub(t) {
    const r = MODEL.readThermometer(t.id);
    if (!r.immersed) {
      if (r.empty) return 'Vessel is empty';
      if (r.dry) return 'No liquid water';
      if (r.aboveLiquid) return 'Bulb above water';
      return 'Bulb is in air';
    }
    const c = MODEL.apparatus[r.containerId];
    return c ? labelOf(c) : '';
  }

  function heaterStatusText(item) {
    return MODEL.heaterStatus(item.id).message;
  }

  function meterPower(meter) {
    return MODEL.electricalStatus().branches.filter(function (b) {
      return b.connection === meter.id && b.active;
    }).reduce(function (sum, b) { return sum + b.power; }, 0) + ' W';
  }

  function meterTotal(meter) {
    return meter.kind === 'kwhmeter' ? (meter.total / 3600000).toFixed(6) + ' kWh' : fmtJ(meter.total);
  }

  function supplyStatusText() {
    const s = MODEL.apparatus.supply;
    if (!s) return '';
    if (!s.on) return 'Switch is OFF.';
    const branches = MODEL.electricalStatus().branches.filter(function (b) { return b.kind !== 'plate' && b.active; });
    const st = { active: branches.length > 0, activeCount: branches.length, power: branches.reduce(function (n, b) { return n + b.power; }, 0), message: 'No electrical branch is delivering power.' };
    if (st.active) {
      if (st.activeCount > 1) {
        return 'Switch is ON. Delivering ' + st.power + ' W total from ' +
          st.activeCount + ' heaters in parallel.';
      }
      return 'Switch is ON. Delivering ' + st.power + ' W.';
    }
    return 'Switch is ON. ' + st.message;
  }

  // ---------------------------------------------------------------------------
  // Defs and static scene
  // ---------------------------------------------------------------------------

  function beakerPath() {
    const w = GEOM.beaker.w;
    const h = GEOM.beaker.h;
    const r = 14;
    return 'M' + (-w / 2) + ',' + (-h) +
      ' L' + (-w / 2) + ',' + (-r) +
      ' Q' + (-w / 2) + ',0 ' + (-w / 2 + r) + ',0' +
      ' L' + (w / 2 - r) + ',0' +
      ' Q' + (w / 2) + ',0 ' + (w / 2) + ',' + (-r) +
      ' L' + (w / 2) + ',' + (-h);
  }

  function cupPath() {
    const h = GEOM.cup.h;
    return 'M-55,' + (-h) + ' L-39,-7 Q-36,0 0,0 Q36,0 39,-7 L55,' + (-h) + ' Z';
  }

  function funnelConePath() {
    return 'M-65,-170 L-9,-62 L-9,-44 L9,-44 L9,-62 L65,-170 Z';
  }

  function buildDefs() {
    const defs = el('defs', {}, bench);

    const glass = el('linearGradient', { id: 'gGlass', x1: '0', y1: '0', x2: '1', y2: '0' }, defs);
    el('stop', { offset: '0%', 'stop-color': '#d4e9f1', 'stop-opacity': '0.65' }, glass);
    el('stop', { offset: '38%', 'stop-color': '#f5fbfd', 'stop-opacity': '0.45' }, glass);
    el('stop', { offset: '100%', 'stop-color': '#a9cbd8', 'stop-opacity': '0.7' }, glass);

    const metal = el('linearGradient', { id: 'gMetal', x1: '0', y1: '0', x2: '0', y2: '1' }, defs);
    el('stop', { offset: '0%', 'stop-color': '#f0f4f7' }, metal);
    el('stop', { offset: '100%', 'stop-color': '#9eacb6' }, metal);

    const metalWarm = el('linearGradient', { id: 'gMetalWarm', x1: '0', y1: '0', x2: '0', y2: '1' }, defs);
    el('stop', { offset: '0%', 'stop-color': '#ffe1c9' }, metalWarm);
    el('stop', { offset: '100%', 'stop-color': '#db8a58' }, metalWarm);

    const plastic = el('linearGradient', { id: 'gPlastic', x1: '0', y1: '0', x2: '1', y2: '0' }, defs);
    el('stop', { offset: '0%', 'stop-color': '#dce8ee' }, plastic);
    el('stop', { offset: '50%', 'stop-color': '#f7fbfd' }, plastic);
    el('stop', { offset: '100%', 'stop-color': '#c9d9e2' }, plastic);

    const foam = el('linearGradient', { id: 'gFoam', x1: '0', y1: '0', x2: '1', y2: '0' }, defs);
    el('stop', { offset: '0%', 'stop-color': '#f4f0e8' }, foam);
    el('stop', { offset: '45%', 'stop-color': '#fffdf8' }, foam);
    el('stop', { offset: '100%', 'stop-color': '#e8e1d4' }, foam);

    const screen = el('linearGradient', { id: 'gScreen', x1: '0', y1: '0', x2: '0', y2: '1' }, defs);
    el('stop', { offset: '0%', 'stop-color': '#254a57' }, screen);
    el('stop', { offset: '100%', 'stop-color': '#142b34' }, screen);

    const red = el('linearGradient', { id: 'gRed', x1: '0', y1: '0', x2: '0', y2: '1' }, defs);
    el('stop', { offset: '0%', 'stop-color': '#f27564' }, red);
    el('stop', { offset: '100%', 'stop-color': '#c1271b' }, red);

    const beakerClip = el('clipPath', { id: 'clip-beaker' }, defs);
    el('path', { d: beakerPath() }, beakerClip);
    const cupClip = el('clipPath', { id: 'clip-cup' }, defs);
    el('path', { d: cupPath() }, cupClip);
  }

  let wireLayer;
  let supportLayer;
  let containerLayer;
  let funnelLayer;
  let probeLayer;
  let instrumentLayer;
  let labelLayer;
  let dropLayer;
  let selectionLayer;

  function buildStatic() {
    el('rect', { x: 0, y: 0, width: SCENE.w, height: SCENE.h, fill: '#f4f9fb' }, bench);

    const grid = el('g', {}, bench);
    for (let gx = 0; gx <= SCENE.w; gx += 60) {
      el('line', { x1: gx, y1: 0, x2: gx, y2: SCENE.benchY, stroke: '#eaf2f6', 'stroke-width': 1 }, grid);
    }
    for (let gy = 36; gy < SCENE.benchY; gy += 60) {
      el('line', { x1: 0, y1: gy, x2: SCENE.w, y2: gy, stroke: '#eaf2f6', 'stroke-width': 1 }, grid);
    }
    deco(grid);

    deco(el('rect', { x: 0, y: SCENE.benchY, width: SCENE.w, height: 78, fill: '#cbb68d' }, bench));
    deco(el('rect', { x: 0, y: SCENE.benchY, width: SCENE.w, height: 8, fill: '#e2d4b2' }, bench));
    deco(el('line', {
      x1: 0, y1: SCENE.benchY + 78, x2: SCENE.w, y2: SCENE.benchY + 78,
      stroke: '#b6a17a', 'stroke-width': 3
    }, bench));

    wireLayer = el('g', { id: 'wires' }, bench);
    const apparatusLayer = el('g', { id: 'apparatus' }, bench);
    supportLayer = el('g', { id: 'supports' }, apparatusLayer);
    containerLayer = el('g', { id: 'containers' }, apparatusLayer);
    funnelLayer = el('g', { id: 'funnels' }, apparatusLayer);
    probeLayer = el('g', { id: 'probes' }, apparatusLayer);
    instrumentLayer = el('g', { id: 'instruments' }, apparatusLayer);
    labelLayer = el('g', { id: 'item-labels' }, bench);
    dropLayer = el('g', { id: 'drop-highlights' }, bench);
    selectionLayer = el('g', { id: 'selection' }, bench);
  }

  // ---------------------------------------------------------------------------
  // Views
  // ---------------------------------------------------------------------------

  const views = new Map();

  function attachDrag(group, item) {
    group.setAttribute('data-type', item.kind);
    group.setAttribute('data-id', item.id);
    group.setAttribute('tabindex', '0');
    group.addEventListener('focus', function () {
      select(item.id);
    });
    group.addEventListener('pointerdown', function (evt) {
      beginDrag(evt, item.id);
    });
  }

  function hitRect(group, x, y, w, h, label) {
    const rect = el('rect', {
      x: x, y: y, width: w, height: h,
      fill: 'transparent', 'pointer-events': 'all'
    }, group);
    if (label) group.setAttribute('aria-label', label);
    return rect;
  }

  function bindControl(node, handler) {
    node.setAttribute('class', (node.getAttribute('class') || '') + ' clickable');
    node.setAttribute('pointer-events', 'all');
    node.addEventListener('pointerdown', function (evt) {
      evt.stopPropagation();
    });
    node.addEventListener('click', function (evt) {
      evt.stopPropagation();
      handler();
    });
  }

  function sceneLabel(row) {
    return deco(el('text', {
      x: 0, y: 0, 'text-anchor': 'middle', class: 'item-label'
    }, labelLayer));
  }

  function updateSceneLabel(node, item, row) {
    const items = MODEL.itemsOfKind(item.kind);
    setText(node, items.length > 1 ? String(items.indexOf(item) + 1) : '');
    const y = item.kind === 'funnel' ? item.baseY - 176 : item.kind === 'lid' ? item.baseY - 20 :
      CONTAINER_KINDS.indexOf(item.kind) >= 0 ? item.baseY - GEOM[item.kind].h - 6 :
      (item.tipY || item.bulbY || item.baseY) - 10;
    node.setAttribute('transform', 'translate(' + (item.x + GEOM[item.kind].w / 2 + 8) + ',' + y + ')');
  }

  // ----- containers ----------------------------------------------------------

  function buildContainer(item) {
    const kind = item.kind;
    const g = el('g', {
      class: 'apparatus',
      role: 'button',
      'aria-label': labelOf(item) + '. Drag it, or drop it on a support.'
    }, containerLayer);

    const w = GEOM[kind].w;
    const h = GEOM[kind].h;

    hitRect(g, -w / 2 - 10, -h - 12, w + 20, h + 22);

    deco(el('ellipse', {
      cx: 0, cy: 5, rx: w / 2 + 8, ry: 7,
      fill: 'rgba(60,50,30,0.15)'
    }, g));

    const clipId = 'clip-' + kind;
    const bodyPath = kind === 'cup' ? cupPath() : beakerPath();

    deco(el('path', {
      d: bodyPath,
      fill: kind === 'cup' ? 'url(#gFoam)' : 'url(#gGlass)',
      stroke: kind === 'cup' ? '#c9beac' : '#9fbecd',
      'stroke-width': kind === 'cup' ? 2.5 : 3
    }, g));

    const liquid = el('g', { 'clip-path': 'url(#' + clipId + ')' }, g);
    const water = el('rect', {
      x: -w, y: 0, width: w * 2, height: 0,
      fill: '#7cc4e8', opacity: 0
    }, liquid);
    const surface = el('ellipse', {
      cx: 0, cy: 0, rx: 40, ry: 4,
      fill: '#b7e4f5', opacity: 0
    }, liquid);
    const bubbles = el('g', {}, liquid);

    deco(el('ellipse', {
      cx: 0, cy: -h, rx: w / 2, ry: 5,
      fill: '#f7fcfd', stroke: '#9fbecd', 'stroke-width': 2.5
    }, g));
    if (kind === 'beaker') {
      for (let i = 1; i <= 3; i++) {
        const y = -h + 30 + i * 28;
        deco(el('line', {
          x1: -w / 2 + 8, y1: y, x2: -w / 2 + 24, y2: y,
          stroke: '#9ab9c7', 'stroke-width': 1.6, opacity: 0.9
        }, g));
      }
      deco(el('path', {
        d: 'M' + (-w / 2 + 4) + ',' + (-h + 4) + ' l-9,-8',
        stroke: '#9fbecd', 'stroke-width': 3, fill: 'none', 'stroke-linecap': 'round'
      }, g));
    } else {
      for (let i = 0; i < 3; i++) {
        deco(el('path', {
          d: 'M-38,' + (-h + 26 + i * 20) + ' L38,' + (-h + 20 + i * 20),
          stroke: '#ded6c7', 'stroke-width': 1.4, fill: 'none'
        }, g));
      }
      deco(el('ellipse', {
        cx: 0, cy: -h, rx: 55, ry: 7,
        fill: '#fffdf8', stroke: '#c9beac', 'stroke-width': 2.5
      }, g));
    }

    deco(el('path', {
      d: kind === 'cup'
        ? 'M-27,-118 L-18,-24'
        : 'M' + (-w / 2 + 18) + ',' + (-h + 28) + ' L' + (-w / 2 + 9) + ',-38',
      stroke: 'rgba(255,255,255,0.7)',
      'stroke-width': 4,
      fill: 'none',
      'stroke-linecap': 'round'
    }, g));

    const iceNodes = [];
    for (let i = 0; i < 4; i++) {
      iceNodes.push(el('rect', {
        x: -9, y: -9, width: 18, height: 18, rx: 4,
        fill: 'rgba(224,245,253,0.97)', stroke: '#93cbe3',
        'stroke-width': 1.8, opacity: 0
      }, g));
    }

    const bubbleNodes = [];
    for (let i = 0; i < 4; i++) {
      bubbleNodes.push(el('circle', {
        r: 2.2, fill: 'rgba(255,255,255,0.9)', opacity: 0
      }, bubbles));
    }
    const vaporNodes = [];
    for (let i = 0; i < 3; i++) {
      vaporNodes.push(el('circle', {
        r: 4 + i, fill: '#d6eaf2', opacity: 0
      }, g));
    }

    const label = sceneLabel(16);
    attachDrag(g, item);
    return {
      group: g,
      bounds: null,
      water: water,
      surface: surface,
      iceNodes: iceNodes,
      bubbleNodes: bubbleNodes,
      vaporNodes: vaporNodes,
      kind: kind,
      label: label,
      labelRow: 16
    };
  }

  function updateContainer(view, c) {
    const g = GEOM[c.kind];
    setXY(view.group, c.x, c.baseY);
    setGroupLabel(view, c, '. Drag it, or drop it on a support.');
    updateSceneLabel(view.label, c, view.labelRow);

    const st = c.state();
    const fillState = MODEL.waterFill(c);
    const w = g.w;
    const h = g.h;
    const bottom = fillState.bottom;
    const surfaceY = fillState.surfaceLocal;
    const showWater = st.waterMass > 0.05;

    view.water.setAttribute('opacity', showWater ? 0.74 : 0);
    view.water.setAttribute('fill', waterColor(st.temp));
    if (showWater) {
      view.water.setAttribute('x', -w);
      view.water.setAttribute('y', surfaceY);
      view.water.setAttribute('height', Math.max(0, bottom - surfaceY));
    }

    view.surface.setAttribute('opacity', showWater ? 0.8 : 0);
    view.surface.setAttribute('fill', waterColor(st.temp));
    if (showWater) {
      view.surface.setAttribute('cx', 0);
      view.surface.setAttribute('cy', surfaceY);
      view.surface.setAttribute('rx', w / 2 - 12);
    }

    const iceCount = st.iceMass > 0.05 ? clamp(Math.ceil(st.iceMass / 10), 1, 4) : 0;
    for (let i = 0; i < view.iceNodes.length; i++) {
      const node = view.iceNodes[i];
      if (i >= iceCount) {
        node.setAttribute('opacity', 0);
        continue;
      }
      const x = -30 + i * 20;
      const y = showWater ? surfaceY - 3 + Math.sin(ui.timeAnim * 1.8 + i) * 2 : bottom - 12;
      node.setAttribute('opacity', 1);
      node.setAttribute('transform',
        'translate(' + x + ',' + y + ') rotate(' + ((i % 2 ? 13 : -11) + Math.sin(ui.timeAnim + i) * 3) + ')' +
        ' scale(' + (0.8 + Math.min(0.5, st.iceMass / 80)) + ')');
    }

    const branches = MODEL.branchForTarget(c.id);
    const boiling = st.temp !== null && st.temp >= 99.9 && st.waterMass > 1 &&
      branches.length > 0;
    const activity = MODEL.mode === 'realistic' && st.waterMass > 1 && st.temp !== null
      ? clamp((st.temp - 60) / 40, 0, 1) : 0;
    for (let i = 0; i < view.bubbleNodes.length; i++) {
      const node = view.bubbleNodes[i];
      if (!boiling && activity <= 0) {
        node.setAttribute('opacity', 0);
        continue;
      }
      const span = boiling ? Math.max(1, bottom - surfaceY - 8) : 5 + activity * 10;
      const y = boiling ? bottom - 8 - ((ui.timeAnim * 46 + i * 21) % span)
        : surfaceY + ((ui.timeAnim * 10 + i * 4) % span);
      node.setAttribute('cx', -24 + i * 16 + Math.sin(ui.timeAnim * 3 + i) * 5);
      node.setAttribute('cy', y);
      node.setAttribute('opacity', boiling ? 0.55 + (i % 2) * 0.25 : activity * 0.55);
    }
    view.vaporNodes.forEach(function (node, i) {
      const phase = (ui.timeAnim * 12 + i * 13) % 38;
      node.setAttribute('cx', -18 + i * 18 + Math.sin(ui.timeAnim + i) * 4);
      node.setAttribute('cy', surfaceY - 5 - phase);
      node.setAttribute('opacity', activity * 0.45 * (1 - phase / 38));
    });

    view.bounds = {
      x: c.x - w / 2 - 6,
      y: c.baseY - h - 6,
      w: w + 12,
      h: h + 12
    };
  }

  // ----- filter funnel -------------------------------------------------------

  function buildLid(item) {
    const g = el('g', { class: 'apparatus', role: 'button' }, funnelLayer);
    hitRect(g, -70, -18, 140, 20);
    deco(el('path', { d: 'M-70,-2 Q-68,-12 -55,-14 L55,-14 Q68,-12 70,-2 Z',
      fill: 'url(#gMetal)', stroke: '#718994', 'stroke-width': 2 }, g));
    deco(el('path', { d: 'M-17,-14 L-12,-19 L12,-19 L17,-14 M-9,-11 h6 M3,-11 h6',
      fill: 'none', stroke: '#526b76', 'stroke-width': 2, 'stroke-linecap': 'round' }, g));
    const condensate = deco(el('path', { d: 'M-45,-1 Q0,6 45,-1', fill: 'none',
      stroke: '#42a9d3', 'stroke-width': 3, opacity: 0 }, g));
    const drip = deco(el('path', { d: 'M0,-4 C-3,0 -4,2 -4,4 A4,4 0 0 0 4,4 C4,2 3,0 0,-4 Z',
      fill: '#38a5d6', opacity: 0 }, g));
    const label = sceneLabel(0);
    attachDrag(g, item);
    return { group: g, label: label, condensate: condensate, drip: drip, bounds: null };
  }

  function updateLid(view, lid) {
    const data = MODEL.lidRenderData(lid.id);
    setXY(view.group, lid.x, lid.baseY);
    setGroupLabel(view, lid, '. Drag onto a beaker or foam cup.');
    updateSceneLabel(view.label, lid, 0);
    view.condensate.setAttribute('opacity', data.pendingMass > 1e-9 || data.captureRate > 0 ? 0.9 : 0);
    const draining = data.targetId && data.drainRate > 0;
    view.drip.setAttribute('opacity', draining ? 1 : 0);
    view.drip.setAttribute('transform', 'translate(0,' + (draining ? 4 + (ui.timeAnim * 25 % 25) : 4) + ')');
    view.bounds = { x: lid.x - 70, y: lid.baseY - 19, w: 140, h: 21 };
  }

  function buildFunnel(item) {
    const g = el('g', {
      class: 'apparatus',
      role: 'button',
      'aria-label': labelOf(item) + '. Place it over a beaker to add materials and collect liquid.'
    }, funnelLayer);

    hitRect(g, -70, -178, 140, 190);

    deco(el('path', {
      d: funnelConePath(),
      fill: 'url(#gGlass)',
      stroke: '#9fbecd',
      'stroke-width': 2.5
    }, g));
    deco(el('ellipse', {
      cx: 0, cy: -170, rx: 65, ry: 8,
      fill: '#eef9fc', stroke: '#9fbecd', 'stroke-width': 2.5
    }, g));
    deco(el('rect', {
      x: -8.5, y: -62, width: 17, height: 62,
      fill: 'url(#gGlass)', stroke: '#9fbecd', 'stroke-width': 2
    }, g));
    deco(el('path', {
      d: 'M-48,-150 L-31,-72',
      stroke: 'rgba(255,255,255,0.7)', 'stroke-width': 4,
      fill: 'none', 'stroke-linecap': 'round'
    }, g));

    const clip = el('clipPath', { id: 'funnel-cone-' + item.id }, g);
    el('path', { d: funnelConePath() }, clip);
    const contents = deco(el('g', { 'clip-path': 'url(#funnel-cone-' + item.id + ')' }, g));
    const water = el('rect', { x: -65, width: 130, fill: '#54b8e5', opacity: 0.65 }, contents);
    const ice = el('g', {}, contents);
    const drip = deco(el('path', {
      d: 'M0,-4 C-2,-1 -4,2 -4,4 A4,4 0 0 0 4,4 C4,2 2,-1 0,-4 Z',
      fill: '#38a5d6', stroke: '#e6faff', 'stroke-width': 0.8, opacity: 0
    }, g));

    const label = sceneLabel(34);
    attachDrag(g, item);
    return {
      group: g,
      bounds: null,
      ice: ice,
      cubes: new Map(),
      water: water,
      drip: drip,
      label: label,
      labelRow: 34
    };
  }

  function updateFunnel(view, f) {
    setXY(view.group, f.x, f.baseY);
    setGroupLabel(view, f, '. Place it over a beaker to add materials and collect liquid.');
    updateSceneLabel(view.label, f, view.labelRow);
    const data = MODEL.funnelRenderData(f.id);
    const height = 108 * Math.sqrt(data.waterLevel);
    view.water.setAttribute('y', -62 - height);
    view.water.setAttribute('height', height + 18);
    view.water.setAttribute('visibility', data.waterMass > 0.05 ? 'visible' : 'hidden');
    const ids = new Set(data.cubes.map(function (cube) { return cube.id; }));
    for (const [id, node] of view.cubes) {
      if (!ids.has(id)) { node.remove(); view.cubes.delete(id); }
    }
    data.cubes.forEach(function (cube) {
      let node = view.cubes.get(cube.id);
      if (!node) {
        node = el('g', { 'data-cube-id': cube.id }, view.ice);
        el('path', { d: 'M-8,-5 L-4,-9 L8,-9 L8,5 L4,9 L-8,9 Z',
          fill: '#bce7f7', stroke: '#5ca7c9', 'stroke-width': 1.3 }, node);
        el('path', { d: 'M-8,-5 L-4,-9 L8,-9 L4,-5 Z', fill: '#f3fdff' }, node);
        el('path', { d: 'M4,-5 L8,-9 L8,5 L4,9 Z', fill: '#85cce9' }, node);
        el('path', { d: 'M-5,-2 L-5,4', stroke: '#fff', 'stroke-width': 1.5, opacity: 0.8 }, node);
        view.cubes.set(cube.id, node);
      }
      node.setAttribute('transform', 'translate(' + cube.x + ',' + cube.y + ') rotate(' +
        cube.angle + ') scale(' + cube.scale + ')');
    });
    const phase = 1 - f.dripTime / 0.4;
    view.drip.setAttribute('opacity', f.dripTime > 0 ? 1 : 0);
    view.drip.setAttribute('transform', 'translate(0,' + (2 + phase * 28) + ')');
    view.bounds = { x: f.x - 70, y: f.baseY - 178, w: 140, h: 186 };
  }

  // ----- supports ------------------------------------------------------------

  function buildPlate(item) {
    const g = el('g', {
      class: 'apparatus',
      role: 'button',
      'aria-label': labelOf(item) + '. Drag to move. Click the power badge to change power.'
    }, supportLayer);
    setXY(g, item.x, item.baseY);

    hitRect(g, -102, -46, 204, 52);

    deco(el('ellipse', {
      cx: 0, cy: 6, rx: 108, ry: 7, fill: 'rgba(60,50,30,0.16)'
    }, g));
    deco(el('rect', {
      x: -100, y: -30, width: 200, height: 30, rx: 8,
      fill: 'url(#gPlastic)', stroke: '#8fa2ac', 'stroke-width': 2.5
    }, g));
    const top = deco(el('rect', {
      x: -92, y: -42, width: 184, height: 13, rx: 4,
      fill: 'url(#gMetal)', stroke: '#7d8b95', 'stroke-width': 2
    }, g));
    deco(el('rect', {
      x: -84, y: -40, width: 168, height: 5, rx: 2.5,
      fill: '#7b878f', opacity: 0.55
    }, g));
    deco(el('circle', {
      cx: -68, cy: -17, r: 9, fill: '#d5e2e9', stroke: '#8598a3', 'stroke-width': 2
    }, g));
    deco(el('line', {
      x1: -68, y1: -17, x2: -63, y2: -23,
      stroke: '#4f606b', 'stroke-width': 2, 'stroke-linecap': 'round'
    }, g));

    const badge = el('g', {}, g);
    deco(el('rect', {
      x: 22, y: -28, width: 68, height: 18, rx: 9,
      fill: '#fff4ea', stroke: '#e4b18c', 'stroke-width': 1.5
    }, badge));
    const badgeText = deco(el('text', {
      x: 56, y: -15, 'text-anchor': 'middle', 'font-size': 12,
      'font-weight': 700, fill: '#99431f'
    }, badge));
    const badgeHit = el('rect', {
      x: 18, y: -32, width: 76, height: 26, fill: 'transparent'
    }, badge);
    bindControl(badgeHit, function () {
      select(item.id);
      MODEL.cyclePower(item.id);
      renderSelectionPanel();
      updateToolbarState();
    });

    const label = sceneLabel(52);
    attachDrag(g, item);
    return {
      group: g,
      bounds: null,
      top: top,
      badgeText: badgeText,
      label: label,
      labelRow: 52
    };
  }

  function updatePlate(view, item) {
    setXY(view.group, item.x, item.baseY);
    setGroupLabel(view, item, '. Drag to move. Click the power badge to change power.');
    updateSceneLabel(view.label, item, view.labelRow);
    setText(view.badgeText, item.power + ' W');
    const status = MODEL.heaterStatus(item.id);
    view.top.setAttribute('fill', status.active ? 'url(#gMetalWarm)' : 'url(#gMetal)');
    view.bounds = { x: item.x - 106, y: item.baseY - 46, w: 212, h: 52 };
  }

  function buildBalance() {
    const g = el('g', {
      class: 'apparatus',
      role: 'button',
      'aria-label': 'Balance. Drag to move. Click TARE to zero it.'
    }, supportLayer);
    const bal = MODEL.apparatus.balance;
    setXY(g, bal.x, bal.baseY);

    hitRect(g, -88, -104, 176, 110);

    deco(el('ellipse', {
      cx: 0, cy: 6, rx: 92, ry: 7, fill: 'rgba(60,50,30,0.15)'
    }, g));
    deco(el('rect', {
      x: -85, y: -40, width: 170, height: 40, rx: 9,
      fill: 'url(#gPlastic)', stroke: '#91a5b0', 'stroke-width': 2.5
    }, g));
    deco(el('rect', {
      x: -74, y: -60, width: 148, height: 8, rx: 4,
      fill: 'url(#gMetal)', stroke: '#8496a1', 'stroke-width': 2
    }, g));
    deco(el('rect', {
      x: -6, y: -53, width: 12, height: 15,
      fill: '#aebbc3', stroke: '#8598a3', 'stroke-width': 1.5
    }, g));

    deco(el('rect', {
      x: -64, y: -32, width: 82, height: 20, rx: 4,
      fill: '#18323d'
    }, g));
    const reading = deco(el('text', {
      x: -23, y: -17, 'text-anchor': 'middle', 'font-size': 12.5,
      'font-family': 'ui-monospace, SFMono-Regular, Menlo, monospace',
      'font-weight': 700, fill: '#e8fbff'
    }, g));

    const tareG = el('g', {}, g);
    deco(el('rect', {
      x: 30, y: -33, width: 45, height: 21, rx: 7,
      fill: '#eef6f9', stroke: '#b5c7d1', 'stroke-width': 1.5
    }, tareG));
    deco(el('text', {
      x: 52.5, y: -18.5, 'text-anchor': 'middle', 'font-size': 10.5,
      'font-weight': 800, fill: '#526471'
    }, tareG)).textContent = 'TARE';
    const tareHit = el('rect', {
      x: 27, y: -36, width: 52, height: 28, fill: 'transparent'
    }, tareG);
    bindControl(tareHit, function () {
      select('balance');
      MODEL.tareBalance();
      renderSelectionPanel();
      showToast('Balance tared.');
    });

    deco(el('text', {
      x: -57, y: -38, 'font-size': 10.5, 'font-weight': 800,
      fill: '#6c7e8a', 'letter-spacing': '0.06em'
    }, g)).textContent = 'BALANCE';

    attachDrag(g, MODEL.apparatus.balance);
    return { group: g, bounds: null, reading: reading };
  }

  function updateBalance(view) {
    const bal = MODEL.apparatus.balance;
    if (!bal) return;
    setXY(view.group, bal.x, bal.baseY);
    const w = MODEL.weighing();
    setText(view.reading, w.present ? fmtMass(w.reading) : '0.0 g');
    view.bounds = { x: bal.x - 92, y: bal.baseY - 104, w: 184, h: 110 };
  }

  // ----- instruments ---------------------------------------------------------

  function buildSupply() {
    const g = el('g', {
      class: 'apparatus',
      role: 'button',
      'aria-label': 'Power supply. Drag to move. Click the switch to turn it on or off.'
    }, instrumentLayer);
    const s = MODEL.apparatus.supply;
    setXY(g, s.x, s.baseY);

    hitRect(g, -72, -94, 144, 96);

    deco(el('rect', {
      x: -70, y: -92, width: 140, height: 92, rx: 10,
      fill: 'url(#gPlastic)', stroke: '#8ea2ad', 'stroke-width': 2.5
    }, g));
    deco(el('rect', {
      x: -62, y: -82, width: 124, height: 26, rx: 6,
      fill: '#f9fcfd', stroke: '#d4e1e7', 'stroke-width': 1.5
    }, g));
    deco(el('text', {
      x: -54, y: -64, 'font-size': 11.5, 'font-weight': 800,
      fill: '#526471', 'letter-spacing': '0.05em'
    }, g)).textContent = 'POWER SUPPLY';
    deco(el('text', {
      x: -54, y: -48, 'font-size': 10, fill: '#8b9ba7'
    }, g)).textContent = 'DC OUTPUT';

    const led = deco(el('circle', {
      cx: 48, cy: -69, r: 5, fill: '#c5d2d9', stroke: '#93a5b0', 'stroke-width': 1
    }, g));

    const switchG = el('g', {}, g);
    deco(el('rect', {
      x: -20, y: -38, width: 40, height: 20, rx: 10,
      fill: '#e9f1f5', stroke: '#a9bcc7', 'stroke-width': 1.5
    }, switchG));
    const knob = deco(el('circle', { cx: -10, cy: -28, r: 7, fill: '#ffffff', stroke: '#7f95a1', 'stroke-width': 2 }, switchG));
    deco(el('text', {
      x: -27, y: -24, 'text-anchor': 'end', 'font-size': 10.5, 'font-weight': 800,
      fill: '#526471'
    }, switchG)).textContent = 'OFF';
    deco(el('text', {
      x: 27, y: -24, 'font-size': 10.5, 'font-weight': 800,
      fill: '#526471'
    }, switchG)).textContent = 'ON';
    const switchHit = el('rect', {
      x: -52, y: -42, width: 104, height: 28, fill: 'transparent'
    }, switchG);
    bindControl(switchHit, function () {
      select('supply');
      MODEL.toggleSupply();
      renderSelectionPanel();
      updateToolbarState();
    });

    for (let i = 0; i < 2; i++) {
      deco(el('circle', {
        cx: 76, cy: -58 + i * 25, r: 5,
        fill: i ? '#39434b' : '#b9472d', stroke: '#6d7d87', 'stroke-width': 1.5
      }, g));
    }

    attachDrag(g, MODEL.apparatus.supply);
    return { group: g, bounds: null, led: led, knob: knob };
  }

  function updateSupply(view) {
    const s = MODEL.apparatus.supply;
    if (!s) return;
    setXY(view.group, s.x, s.baseY);
    view.knob.setAttribute('cx', s.on ? 10 : -10);
    view.led.setAttribute('fill', s.on ? '#28bb69' : '#c5d2d9');
    view.led.setAttribute('stroke', s.on ? '#12864a' : '#93a5b0');
    view.bounds = { x: s.x - 76, y: s.baseY - 98, w: 152, h: 102 };
  }

  function buildJoulemeter(m) {
    const g = el('g', {
      class: 'apparatus',
      role: 'button',
      'aria-label': labelOf(m) + '. Shows total energy and current power. Click ZERO to reset the total.'
    }, instrumentLayer);
    setXY(g, m.x, m.baseY);

    hitRect(g, -72, -96, 144, 102);

    deco(el('rect', {
      x: -70, y: -92, width: 140, height: 92, rx: 10,
      fill: 'url(#gPlastic)', stroke: '#8ea2ad', 'stroke-width': 2.5
    }, g));
    deco(el('text', {
      x: -58, y: -80, 'font-size': 10.5, 'font-weight': 800,
      fill: '#526471', 'letter-spacing': '0.06em'
    }, g)).textContent = m.kind === 'kwhmeter' ? 'kWh METER' : 'JOULEMETER';

    deco(el('rect', {
      x: -57, y: -72, width: 114, height: 45, rx: 5,
      fill: 'url(#gScreen)', stroke: '#0d2028', 'stroke-width': 1.5
    }, g));
    const total = deco(el('text', {
      x: -46, y: -54, 'font-size': 15, 'font-family': 'ui-monospace, SFMono-Regular, Menlo, monospace',
      'font-weight': 700, fill: '#e8fbff'
    }, g));
    const power = deco(el('text', {
      x: -46, y: -38, 'font-size': 10.5, 'font-family': 'ui-monospace, SFMono-Regular, Menlo, monospace',
      'font-weight': 700, fill: '#8fe3c1'
    }, g));

    deco(el('text', {
      x: -48, y: -11, 'text-anchor': 'middle', 'font-size': 8.5,
      'font-weight': 800, 'letter-spacing': '0.1em', fill: '#8b9ba7'
    }, g)).textContent = 'IN';
    deco(el('text', {
      x: 48, y: -11, 'text-anchor': 'middle', 'font-size': 8.5,
      'font-weight': 800, 'letter-spacing': '0.1em', fill: '#8b9ba7'
    }, g)).textContent = 'OUT';

    const zeroG = el('g', {}, g);
    deco(el('rect', {
      x: -26, y: -22, width: 52, height: 16, rx: 6,
      fill: '#eef6f9', stroke: '#b5c7d1', 'stroke-width': 1.5
    }, zeroG));
    deco(el('text', {
      x: 0, y: -10.5, 'text-anchor': 'middle', 'font-size': 10,
      'font-weight': 800, fill: '#526471'
    }, zeroG)).textContent = 'ZERO';
    const zeroHit = el('rect', {
      x: -30, y: -26, width: 60, height: 24, fill: 'transparent'
    }, zeroG);
    bindControl(zeroHit, function () {
      select(m.id);
      MODEL.zeroMeter(m.id);
      renderSelectionPanel();
      showToast(labelOf(m) + ' zeroed.');
    });

    for (let i = 0; i < 2; i++) {
      deco(el('circle', {
        cx: -76, cy: -58 + i * 25, r: 5,
        fill: i ? '#39434b' : '#b9472d', stroke: '#6d7d87', 'stroke-width': 1.5
      }, g));
      deco(el('circle', {
        cx: 76, cy: -58 + i * 25, r: 5,
        fill: i ? '#39434b' : '#b9472d', stroke: '#6d7d87', 'stroke-width': 1.5
      }, g));
    }

    attachDrag(g, m);
    return { group: g, bounds: null, total: total, power: power };
  }

  function updateJoulemeter(view, m) {
    if (!m) return;
    setXY(view.group, m.x, m.baseY);
    setText(view.total, meterTotal(m));
    setText(view.power, meterPower(m));
    view.bounds = { x: m.x - 76, y: m.baseY - 98, w: 152, h: 102 };
  }

  function buildTimer(item) {
    const g = el('g', {
      class: 'apparatus',
      role: 'button',
      'aria-label': labelOf(item) + '. Start, stop or reset it independently of the heater.'
    }, instrumentLayer);
    setXY(g, item.x, item.baseY);

    hitRect(g, -72, -92, 144, 98);

    deco(el('rect', {
      x: -70, y: -88, width: 140, height: 88, rx: 10,
      fill: 'url(#gPlastic)', stroke: '#8ea2ad', 'stroke-width': 2.5
    }, g));
    deco(el('text', {
      x: -58, y: -76, 'font-size': 10.5, 'font-weight': 800,
      fill: '#526471', 'letter-spacing': '0.08em'
    }, g)).textContent = 'TIMER';

    deco(el('rect', {
      x: -57, y: -68, width: 114, height: 30, rx: 5,
      fill: 'url(#gScreen)', stroke: '#0d2028', 'stroke-width': 1.5
    }, g));
    const time = deco(el('text', {
      x: 0, y: -47, 'text-anchor': 'middle', 'font-size': 17,
      'font-family': 'ui-monospace, SFMono-Regular, Menlo, monospace',
      'font-weight': 700, fill: '#e8fbff'
    }, g));

    const startG = el('g', {}, g);
    deco(el('rect', {
      x: -57, y: -28, width: 52, height: 19, rx: 6,
      fill: '#e7f5ec', stroke: '#9fcdb2', 'stroke-width': 1.5
    }, startG));
    const startText = deco(el('text', {
      x: -31, y: -15, 'text-anchor': 'middle', 'font-size': 10,
      'font-weight': 800, fill: '#176a41'
    }, startG));
    const startHit = el('rect', {
      x: -61, y: -32, width: 60, height: 27, fill: 'transparent'
    }, startG);
    bindControl(startHit, function () {
      select(item.id);
      MODEL.toggleTimer(item.id);
      renderSelectionPanel();
    });

    const resetG = el('g', {}, g);
    deco(el('rect', {
      x: 5, y: -28, width: 52, height: 19, rx: 6,
      fill: '#f2f6f8', stroke: '#bcccd5', 'stroke-width': 1.5
    }, resetG));
    deco(el('text', {
      x: 31, y: -15, 'text-anchor': 'middle', 'font-size': 10,
      'font-weight': 800, fill: '#526471'
    }, resetG)).textContent = 'RESET';
    const resetHit = el('rect', {
      x: 1, y: -32, width: 60, height: 27, fill: 'transparent'
    }, resetG);
    bindControl(resetHit, function () {
      select(item.id);
      MODEL.resetTimer(item.id);
      renderSelectionPanel();
    });

    const label = sceneLabel(52);
    attachDrag(g, item);
    return {
      group: g, bounds: null, time: time, startText: startText,
      label: label, labelRow: 52
    };
  }

  function updateTimer(view, item) {
    setXY(view.group, item.x, item.baseY);
    setGroupLabel(view, item, '. Start, stop or reset it independently of the heater.');
    updateSceneLabel(view.label, item, view.labelRow);
    setText(view.time, fmtTime(item.elapsed));
    setText(view.startText, item.running ? 'STOP' : 'START');
    view.bounds = { x: item.x - 76, y: item.baseY - 92, w: 152, h: 96 };
  }

  // ----- probes --------------------------------------------------------------

  function buildThermometer(t) {
    const g = el('g', {
      class: 'apparatus',
      role: 'button',
      'aria-label': labelOf(t) + '. Drag its bulb into water or funnel ice.'
    }, probeLayer);
    setXY(g, t.x, t.bulbY);

    hitRect(g, -14, -196, 28, 208);

    deco(el('rect', {
      x: -9, y: -190, width: 18, height: 184, rx: 9,
      fill: '#f8fcfd', stroke: '#8fb4c1', 'stroke-width': 2.2
    }, g));
    const column = deco(el('rect', {
      x: -3.2, y: -8, width: 6.4, height: 0, rx: 3.2,
      fill: 'url(#gRed)'
    }, g));
    deco(el('circle', {
      cx: 0, cy: 0, r: 10, fill: 'url(#gRed)', stroke: '#8fb4c1', 'stroke-width': 2.2
    }, g));

    for (let i = 0; i < 5; i++) {
      deco(el('line', {
        x1: 10, y1: -170 + i * 34, x2: 16, y2: -170 + i * 34,
        stroke: '#a8c2cc', 'stroke-width': 1.4
      }, g));
    }

    const labelG = el('g', {}, g);
    deco(el('rect', {
      x: 15, y: -172, width: 108, height: 28, rx: 7,
      fill: 'rgba(255,255,255,0.94)', stroke: '#c7d8e0', 'stroke-width': 1.5
    }, labelG));
    const label = deco(el('text', {
      x: 69, y: -153, 'text-anchor': 'middle', 'font-size': 12,
      'font-weight': 750, fill: '#314754'
    }, labelG));

    const name = sceneLabel(70);
    attachDrag(g, t);
    return {
      group: g, bounds: null, column: column, label: label,
      name: name, labelRow: 70, id: t.id
    };
  }

  function updateThermometer(view, t) {
    setXY(view.group, t.x, t.bulbY);
    setGroupLabel(view, t, '. Drag its bulb into water or funnel ice.');
    updateSceneLabel(view.name, t, view.labelRow);
    const r = MODEL.readThermometer(t.id);
    if (r.immersed && r.temp !== null) {
      const frac = clamp(r.temp / C.BOILING, 0, 1);
      const top = -8 - frac * 168;
      view.column.setAttribute('y', top);
      view.column.setAttribute('height', Math.max(0, -8 - top));
      view.column.setAttribute('opacity', 1);
      setText(view.label, fmtTemp(r.temp));
      view.label.setAttribute('fill', '#314754');
    } else {
      view.column.setAttribute('height', 0);
      view.column.setAttribute('opacity', 0);
      setText(view.label, 'Not immersed');
      view.label.setAttribute('fill', '#7b8d99');
    }
    view.bounds = { x: t.x - 16, y: t.bulbY - 196, w: 142, h: 208 };
  }

  function buildImmersion(item) {
    const g = el('g', {
      class: 'apparatus',
      role: 'button',
      'aria-label': labelOf(item) + '. Drag its element into water or funnel ice.'
    }, probeLayer);
    setXY(g, item.x, item.tipY);

    hitRect(g, -22, -214, 44, 222);

    let glow;
    if (item.kind === 'coil') {
      deco(el('path', { d: 'M-6,-174 V-53 M6,-174 V-53', fill: 'none', stroke: '#8295a0', 'stroke-width': 5 }, g));
      glow = deco(el('path', { d: 'M-6,-53 C-25,-50 -25,-40 0,-40 C25,-40 25,-30 0,-30 C-25,-30 -25,-20 0,-20 C25,-20 25,-10 0,-10 C-18,-10 -18,-3 0,-3 C12,-3 14,-8 14,-12', fill: 'none', stroke: '#8295a0', 'stroke-width': 5, 'stroke-linecap': 'round' }, g));
    } else {
      deco(el('rect', { x: -10, y: -174, width: 20, height: 174, rx: 10, fill: 'url(#gMetal)', stroke: '#8295a0', 'stroke-width': 2.2 }, g));
      glow = deco(el('rect', { x: -7, y: -48, width: 14, height: 46, rx: 7, fill: '#d9a17f', opacity: 0.65 }, g));
    }
    deco(el('rect', {
      x: -14, y: -210, width: 28, height: 42, rx: 8,
      fill: 'url(#gPlastic)', stroke: '#8ea2ad', 'stroke-width': 2.2
    }, g));
    deco(el('rect', {
      x: -3, y: -214, width: 6, height: 10, rx: 3,
      fill: '#6d7d87'
    }, g));

    const badge = el('g', {}, g);
    deco(el('rect', {
      x: 16, y: -154, width: 60, height: 18, rx: 9,
      fill: '#fff4ea', stroke: '#e4b18c', 'stroke-width': 1.5
    }, badge));
    const badgeText = deco(el('text', {
      x: 46, y: -141, 'text-anchor': 'middle', 'font-size': 11.5,
      'font-weight': 700, fill: '#99431f'
    }, badge));
    const badgeHit = el('rect', {
      x: 12, y: -158, width: 68, height: 26, fill: 'transparent'
    }, badge);
    bindControl(badgeHit, function () {
      select(item.id);
      MODEL.cyclePower(item.id);
      renderSelectionPanel();
      updateToolbarState();
    });

    const label = sceneLabel(70);
    attachDrag(g, item);
    return {
      group: g, bounds: null, glow: glow, badgeText: badgeText,
      label: label, labelRow: 70
    };
  }

  function updateImmersion(view, item) {
    setXY(view.group, item.x, item.tipY);
    setGroupLabel(view, item, '. Drag its element into water or funnel ice.');
    updateSceneLabel(view.label, item, view.labelRow);
    setText(view.badgeText, item.power + ' W');
    const status = MODEL.heaterStatus(item.id);
    view.glow.setAttribute(item.kind === 'coil' ? 'stroke' : 'fill', status.active ? '#f26a32' : '#8295a0');
    view.glow.setAttribute('opacity', status.active ? 0.95 : 0.55);
    view.bounds = { x: item.x - 26, y: item.tipY - 214, w: 96, h: 220 };
  }

  // ---------------------------------------------------------------------------
  // View synchronisation
  // ---------------------------------------------------------------------------

  function isSelectedPresent() {
    return !!(ui.selected && MODEL.item(ui.selected.id));
  }

  function syncViews() {
    const present = new Set();

    for (const item of MODEL.items()) {
      present.add(item.id);
      let view;

      if (item.kind === 'plate') {
        view = ensureView(item.id, function () { return buildPlate(item); }, supportLayer);
        updatePlate(view, item);
      } else if (item.kind === 'balance') {
        view = ensureView(item.id, buildBalance, supportLayer);
        updateBalance(view);
      } else if (CONTAINER_KINDS.indexOf(item.kind) >= 0) {
        view = ensureView(item.id, function () { return buildContainer(item); }, containerLayer);
        updateContainer(view, item);
      } else if (item.kind === 'funnel') {
        view = ensureView(item.id, function () { return buildFunnel(item); }, funnelLayer);
        updateFunnel(view, item);
      } else if (item.kind === 'lid') {
        view = ensureView(item.id, function () { return buildLid(item); }, funnelLayer);
        updateLid(view, item);
      } else if ((item.kind === 'immersion' || item.kind === 'coil')) {
        view = ensureView(item.id, function () { return buildImmersion(item); }, probeLayer);
        updateImmersion(view, item);
      } else if (item.kind === 'thermometer') {
        view = ensureView(item.id, function () { return buildThermometer(item); }, probeLayer);
        updateThermometer(view, item);
      } else if (item.kind === 'supply') {
        view = ensureView(item.id, buildSupply, instrumentLayer);
        updateSupply(view);
      } else if (item.kind === 'joulemeter' || item.kind === 'kwhmeter') {
        view = ensureView(item.id, function () { return buildJoulemeter(item); }, instrumentLayer);
        updateJoulemeter(view, item);
      } else if (item.kind === 'timer') {
        view = ensureView(item.id, function () { return buildTimer(item); }, instrumentLayer);
        updateTimer(view, item);
      }
    }

    let removed = false;
    for (const pair of Array.from(views.entries())) {
      if (!present.has(pair[0])) {
        pair[1].group.remove();
        // Labels are parented to the shared label layer, not the group, so
        // they must be removed explicitly or they ghost in the SVG.
        if (pair[1].label) pair[1].label.remove();
        if (pair[1].name) pair[1].name.remove();
        views.delete(pair[0]);
        removed = true;
      }
    }

    if (ui.selected && !isSelectedPresent()) {
      select(null);
    }
    if (removed) renderPinned();

    drawWires();
    updateSelectionOutline();
    updateDropHighlights();
    updateSelectionLive();
    updatePinnedLive();
    updateToolbarState();
  }

  function ensureView(key, builder, layer) {
    let v = views.get(key);
    if (!v) {
      v = builder(layer);
      v.key = key;
      views.set(key, v);
    }
    return v;
  }

  // ---------------------------------------------------------------------------
  // Wires
  // ---------------------------------------------------------------------------

  function wirePath(x1, y1, x2, y2) {
    const dx = x2 - x1;
    const lift = Math.min(y1, y2) - 62;
    return 'M' + x1 + ',' + y1 +
      ' C' + (x1 + dx * 0.25) + ',' + lift +
      ' ' + (x2 - dx * 0.25) + ',' + lift +
      ' ' + x2 + ',' + y2;
  }

  function drawWires() {
    while (wireLayer.firstChild) wireLayer.removeChild(wireLayer.firstChild);

    const runs = HB.wireRuns(MODEL);
    const terminals = new Map();

    function addTerminal(point, colour) {
      const key = point.x.toFixed(2) + ',' + point.y.toFixed(2) + ',' + colour;
      if (!terminals.has(key)) terminals.set(key, { point: point, colour: colour });
    }

    for (const run of runs) {
      for (const colour of ['red', 'black']) {
        const seg = run[colour];
        if (!seg) continue;
        const path = el('path', {
          d: wirePath(seg.from.x, seg.from.y, seg.to.x, seg.to.y),
          class: 'wire ' + colour + (run.live ? ' live' : ''),
          'stroke-width': 3
        }, wireLayer);
        path.setAttribute('opacity', 0.94);
        addTerminal(seg.from, colour);
        addTerminal(seg.to, colour);
      }
    }

    for (const entry of terminals.values()) {
      el('circle', {
        cx: entry.point.x,
        cy: entry.point.y,
        r: 4.5,
        fill: entry.colour === 'red' ? '#b9472d' : '#39434b',
        stroke: '#ffffff',
        'stroke-width': 1.5,
        class: 'terminal'
      }, wireLayer);
    }
  }

  // ---------------------------------------------------------------------------
  // Selection, drop highlights and live readouts
  // ---------------------------------------------------------------------------

  function select(id) {
    const item = id ? MODEL.item(id) : null;
    ui.selected = item ? { id: item.id, kind: item.kind } : null;
    renderSelectionPanel();
    updateMaterialTarget();
    updateToolbarState();
  }

  function updateSelectionOutline() {
    while (selectionLayer.firstChild) selectionLayer.removeChild(selectionLayer.firstChild);
    if (!ui.selected) return;
    const v = views.get(ui.selected.id);
    if (!v || !v.bounds) return;
    const b = v.bounds;
    el('rect', {
      x: b.x - 5, y: b.y - 5, width: b.w + 10, height: b.h + 10,
      rx: 14, class: 'sel-outline'
    }, selectionLayer);
  }

  function updateDropHighlights() {
    while (dropLayer.firstChild) dropLayer.removeChild(dropLayer.firstChild);
    if (!ui.drag) return;

    if (ui.drag.kind === 'lid') {
      const p = ui.drag.preview;
      if (!p || p.target !== 'vessel') return;
      const c = MODEL.item(p.targetId);
      if (!c) return;
      const g = GEOM[c.kind];
      el('ellipse', { cx: c.x, cy: c.baseY - g.h, rx: g.w / 2, ry: 8,
        class: p.valid ? 'drop-valid' : 'drop-invalid' }, dropLayer);
      const label = el('text', { x: c.x, y: c.baseY - g.h - 24, 'text-anchor': 'middle',
        class: 'drop-label' + (p.valid ? '' : ' bad') }, dropLayer);
      label.textContent = p.valid ? 'On ' + labelOf(c).toLowerCase() : 'Mouth occupied';
      return;
    }

    if (ui.drag.kind === 'funnel') {
      const p = ui.drag.preview;
      if (!p || p.target === 'bench') return;
      if (p.target === 'vessel' && p.targetId) {
        const c = MODEL.item(p.targetId);
        if (!c) return;
        const g = GEOM[c.kind];
        el('ellipse', {
          cx: c.x, cy: c.baseY - g.h + 16, rx: g.w / 2 - 8, ry: 6,
          class: p.valid ? 'drop-valid' : 'drop-invalid'
        }, dropLayer);
        const label = el('text', {
          x: c.x, y: c.baseY - g.h - 10, 'text-anchor': 'middle',
          class: 'drop-label' + (p.valid ? '' : ' bad')
        }, dropLayer);
        label.textContent = p.valid ? 'Over ' + labelOf(c).toLowerCase() : (p.message || 'Mouth occupied');
      } else if (p.target === 'balance' && MODEL.apparatus.balance) {
        const bal = MODEL.apparatus.balance;
        el('rect', {
          x: bal.x - 80, y: bal.baseY - 66, width: 160, height: 14,
          rx: 6, class: p.valid ? 'drop-valid' : 'drop-invalid'
        }, dropLayer);
        const label = el('text', {
          x: bal.x, y: bal.baseY - 78, 'text-anchor': 'middle',
          class: 'drop-label' + (p.valid ? '' : ' bad')
        }, dropLayer);
        label.textContent = p.valid ? 'Balance' : 'Balance occupied';
      } else if (p.target === 'plate') {
        const plate = MODEL.item(p.targetId) || MODEL.itemsOfKind('plate')[0];
        if (!plate) return;
        el('rect', {
          x: plate.x - 96, y: plate.baseY - 46, width: 192, height: 20,
          rx: 7, class: 'drop-invalid'
        }, dropLayer);
        const label = el('text', {
          x: plate.x, y: plate.baseY - 58, 'text-anchor': 'middle',
          class: 'drop-label bad'
        }, dropLayer);
        label.textContent = 'Not on the hot plate';
      }
      return;
    }

    if (CONTAINER_KINDS.indexOf(ui.drag.kind) >= 0) {
      const p = ui.drag.preview;
      if (!p || p.target === 'bench') return;
      if (p.target === 'plate') {
        const plate = MODEL.item(p.targetId) || MODEL.itemsOfKind('plate')[0];
        if (!plate) return;
        el('rect', {
          x: plate.x - 96, y: plate.baseY - 46, width: 192, height: 20,
          rx: 7, class: p.valid ? 'drop-valid' : 'drop-invalid'
        }, dropLayer);
        const label = el('text', {
          x: plate.x, y: plate.baseY - 58, 'text-anchor': 'middle',
          class: 'drop-label' + (p.valid ? '' : ' bad')
        }, dropLayer);
        label.textContent = p.valid
          ? 'Hot plate'
          : ui.drag.kind === 'cup' ? 'Foam cup not allowed' : 'Beaker only';
      } else if (p.target === 'balance' && MODEL.apparatus.balance) {
        const bal = MODEL.apparatus.balance;
        el('rect', {
          x: bal.x - 80, y: bal.baseY - 66, width: 160, height: 14,
          rx: 6, class: p.valid ? 'drop-valid' : 'drop-invalid'
        }, dropLayer);
        const label = el('text', {
          x: bal.x, y: bal.baseY - 78, 'text-anchor': 'middle',
          class: 'drop-label' + (p.valid ? '' : ' bad')
        }, dropLayer);
        label.textContent = p.valid ? 'Balance' : 'Balance occupied';
      }
      return;
    }

    if (ui.drag.kind === 'thermometer' || (ui.drag.kind === 'immersion' || ui.drag.kind === 'coil')) {
      const kinds = (ui.drag.kind === 'immersion' || ui.drag.kind === 'coil') ? ['beaker', 'cup'] : CONTAINER_KINDS;
      for (const c of MODEL.containers()) {
        if (kinds.indexOf(c.kind) < 0) continue;
        const g = GEOM[c.kind];
        const active = ui.drag.candidateId === c.id;
        el('ellipse', {
          cx: c.x,
          cy: c.baseY - g.h + 16,
          rx: g.w / 2 - 8,
          ry: 6,
          class: 'drop-valid',
          opacity: active ? 1 : 0.35
        }, dropLayer);
        if (active) {
          const label = el('text', {
            x: c.x, y: c.baseY - g.h - 8, 'text-anchor': 'middle',
            class: 'drop-label'
          }, dropLayer);
          label.textContent = 'Place in ' + labelOf(c).toLowerCase();
        }
      }
    }
  }

  function updateSelectionLive() {
    const item = selectedItem();
    if (!item) return;
    const kind = item.kind;
    setText(selectionTitle, labelOf(item));
    if (kind === 'funnel' || CONTAINER_KINDS.indexOf(kind) >= 0) {
      setText(materialTarget, 'Adding to: ' + labelOf(item));
    }
    if (kind === 'thermometer') {
      setLive('sel-reading', thermometerText(item));
      setLive('sel-reading-sub', thermometerSub(item));
      return;
    }
    if (kind === 'joulemeter' || kind === 'kwhmeter') {
      setLive('sel-total', meterTotal(item));
      setLive('sel-power', meterPower(item));
      return;
    }
    if (kind === 'balance') {
      const w = MODEL.weighing();
      setLive('sel-reading', w.present ? fmtMass(w.reading) : '0.0 g');
      setLive('sel-reading-sub', balanceItemLabel(w));
      return;
    }
    if (kind === 'timer') {
      setLive('sel-time', fmtTime(item.elapsed));
      return;
    }
    if (kind === 'funnel') {
      setLive('sel-funnel-contents', funnelContents(item));
      const data = MODEL.funnelRenderData(item.id);
      setLive('sel-funnel-drip', item.showDraining
        ? 'Dripping: ' + Math.max(0.01, item.displayDrainRate).toFixed(2) + ' g/s' : 'Dripping: stopped');
      setLive('sel-funnel-location', funnelLocation(item));
      return;
    }
    if (kind === 'lid') {
      const data = MODEL.lidRenderData(item.id);
      setLive('sel-lid-location', data.targetId ? 'On ' + labelOf(data.targetId).toLowerCase() : 'On the bench');
      setLive('sel-lid-water', 'Condensate: ' + fmtMass(data.pendingMass));
      return;
    }
    if (CONTAINER_KINDS.indexOf(kind) >= 0) {
      setLive('sel-contents', containerContents(item));
      setLive('sel-location', containerLocation(item));
      return;
    }
    if (kind === 'immersion' || kind === 'coil' || kind === 'plate') {
      setLive('sel-status', heaterStatusText(item));
      return;
    }
    if (kind === 'supply') {
      setLive('sel-status', supplyStatusText());
    }
  }

  function setLive(id, text) {
    const node = document.getElementById(id);
    if (node) setText(node, text);
  }

  // ---------------------------------------------------------------------------
  // Selection panel
  // ---------------------------------------------------------------------------

  function powerButtons(item) {
    if (!item) return '';
    return '<div class="row power-row">' + POWER_OPTIONS[item.kind].map(function (w) {
      return '<button type="button" data-power="' + w + '" class="' +
        (item.power === w ? 'active' : '') + '" aria-pressed="' +
        (item.power === w ? 'true' : 'false') + '">' + w + ' W</button>';
    }).join('') + '</div>';
  }

  function renderSelectionPanel() {
    const item = selectedItem();
    if (!item) {
      selectionPanel.hidden = true;
      return;
    }
    selectionPanel.hidden = false;
    const kind = item.kind;

    if (kind === 'thermometer') {
      selectionTitle.textContent = labelOf(item);
      selectionBody.innerHTML =
        '<p class="sel-big" id="sel-reading">' + thermometerText(item) + '</p>' +
        '<p class="sel-sub" id="sel-reading-sub">' + thermometerSub(item) + '</p>' +
        '<div class="row">' +
        '<button type="button" class="connect" data-action="pin-thermo">' +
        (item.pinned ? 'Unpin from side' : 'Pin to side') + '</button>' +
        '<button type="button" class="ghost danger" data-action="remove">Put away</button>' +
        '</div>';
    } else if (kind === 'joulemeter' || kind === 'kwhmeter') {
      selectionTitle.textContent = labelOf(item);
      selectionBody.innerHTML =
        '<p class="sel-big" id="sel-total">' + meterTotal(item) + '</p>' +
        '<p class="sel-sub">Total energy &nbsp;·&nbsp; <span id="sel-power">' + meterPower(item) + '</span> now</p>' +
        '<p class="sel-sub">' + (item.supplyConnected ? 'Connected to supply' : 'Not connected to supply') + '</p>' +
        '<div class="row"><button type="button" class="connect" data-action="meter-toggle">' + (item.supplyConnected ? 'Disconnect from supply' : 'Connect to supply') + '</button></div>' +
        '<div class="row">' +
        '<button type="button" class="connect" data-action="pin-meter">' + (item.pinned ? 'Unpin from side' : 'Pin to side') + '</button>' +
        '<button type="button" class="ghost" data-action="zero">Zero total</button>' +
        '<button type="button" class="ghost danger" data-action="remove">Put away</button>' +
        '</div>';
    } else if (kind === 'balance') {
      selectionTitle.textContent = 'Balance';
      const w = MODEL.weighing();
      selectionBody.innerHTML =
        '<p class="sel-big" id="sel-reading">' + (w.present ? fmtMass(w.reading) : '0.0 g') + '</p>' +
        '<p class="sel-sub" id="sel-reading-sub">' + balanceItemLabel(w) + '</p>' +
        '<div class="row">' +
        '<button type="button" class="connect" data-action="tare">Tare</button>' +
        '<button type="button" class="ghost danger" data-action="remove">Put away</button>' +
        '</div>' +
        '<p class="panel-note">Put a beaker or foam cup on the pan, then tare it before adding material.</p>';
    } else if (kind === 'timer') {
      selectionTitle.textContent = labelOf(item);
      selectionBody.innerHTML =
        '<p class="sel-big" id="sel-time">' + fmtTime(item.elapsed) + '</p>' +
        '<p class="sel-sub">Independent of the power supply</p>' +
        '<div class="row">' +
        '<button type="button" class="connect" data-action="timer-toggle">' + (item.running ? 'Stop' : 'Start') + '</button>' +
        '<button type="button" class="ghost" data-action="timer-reset">Reset</button>' +
        '<button type="button" class="ghost danger" data-action="remove">Put away</button>' +
        '</div>';
    } else if (kind === 'supply') {
      selectionTitle.textContent = 'Power supply';
      selectionBody.innerHTML =
        '<p class="sel-status" id="sel-status">' + supplyStatusText() + '</p>' +
        '<div class="row">' +
        '<button type="button" class="connect" data-action="supply-toggle">Switch ' + (item.on ? 'off' : 'on') + '</button>' +
        '<button type="button" class="ghost danger" data-action="remove">Put away</button>' +
        '</div>' +
        '<p class="panel-note">Connect heaters directly or through a separately connected meter. Hot plates are independent.</p>';
    } else if (kind === 'plate' || kind === 'immersion' || kind === 'coil') {
      selectionTitle.textContent = labelOf(item);
      const plate = kind === 'plate';
      const routes = !plate && !item.connection
        ? ['joulemeter', 'kwhmeter', 'supply'].filter(function (id) { return MODEL.item(id); })
        : [];
      selectionBody.innerHTML =
        '<p class="sel-status" id="sel-status">' + heaterStatusText(item) + '</p>' + powerButtons(item) +
        (!plate && item.connection ? '<p class="sel-sub">Connected to ' + labelOf(item.connection) + '. Disconnect before rerouting.</p>' : '') +
        (routes.length > 1 ? '<div class="field-row"><label for="heater-route">Connect to</label><select id="heater-route">' +
          routes.map(function (id) { return '<option value="' + id + '">' + labelOf(id) + '</option>'; }).join('') +
          '</select></div>' : '') +
        '<div class="row">' + (plate ? '<button type="button" class="connect" data-action="plate-toggle">Switch ' + (item.on ? 'off' : 'on') + '</button>' :
          '<button type="button" class="connect" data-action="' + (item.connection ? 'disconnect' : 'connect') + '">' + (item.connection ? 'Disconnect' : 'Connect') + '</button>') +
        '<button type="button" class="ghost danger" data-action="remove">Put away</button></div>' +
        '<p class="panel-note">' + (plate ? 'Standalone power; only a glass beaker is supported.' : 'Element must touch funnel ice or be under water. Meters must also be connected to the supply.') + '</p>';
    } else if (kind === 'funnel') {
      selectionTitle.textContent = labelOf(item);
      selectionBody.innerHTML =
        '<p class="sel-status" id="sel-funnel-contents">' + funnelContents(item) + '</p>' +
        '<p class="sel-sub" id="sel-funnel-drip"></p>' +
        '<p class="sel-sub" id="sel-funnel-location">' + funnelLocation(item) + '</p>' +
        '<div class="row">' +
        '<button type="button" class="ghost" data-action="empty-funnel">Empty</button>' +
        '<button type="button" class="ghost danger" data-action="remove">Put away</button>' +
        '</div>' +
        '<p class="panel-note">Place the funnel over a beaker before adding water or ice. Move the beaker to move a loaded funnel, and weigh the combination on the balance.</p>';
    } else if (kind === 'lid') {
      selectionTitle.textContent = labelOf(item);
      selectionBody.innerHTML =
        '<p class="sel-status" id="sel-lid-location"></p>' +
        '<p class="sel-sub" id="sel-lid-water"></p>' +
        '<div class="row"><button type="button" class="ghost danger" data-action="remove">Put away</button></div>';
      updateSelectionLive();
    } else if (CONTAINER_KINDS.indexOf(kind) >= 0) {
      selectionTitle.textContent = labelOf(item);
      selectionBody.innerHTML =
        '<p class="sel-status" id="sel-contents">' + containerContents(item) + '</p>' +
        '<p class="sel-sub" id="sel-location">' + containerLocation(item) + '</p>' +
        '<div class="row">' +
        '<button type="button" class="ghost" data-action="empty">Empty</button>' +
        '<button type="button" class="ghost danger" data-action="remove">Put away</button>' +
        '</div>' +
        '<p class="panel-note">Select this vessel, then use the Materials panel to add water or ice.</p>';
    }

    selectionBody.querySelectorAll('[data-power]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        MODEL.setPower(item.id, Number(btn.getAttribute('data-power')));
        renderSelectionPanel();
        updateToolbarState();
      });
    });
    selectionBody.querySelectorAll('[data-action]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const action = btn.getAttribute('data-action');
        if (action === 'remove') {
          const wetLid = item.kind === 'lid' && item.pendingMass > 1e-9;
          if (!MODEL.removeApparatus(item.id)) {
            showToast('Empty the funnel before putting it or its beaker away.');
            return;
          }
          select(null);
          syncViews();
          if (wetLid) showToast('Lid and its condensate put away.');
        } else if (action === 'empty') {
          MODEL.emptyContainer(item.id);
          renderSelectionPanel();
        } else if (action === 'empty-funnel') {
          MODEL.emptyFunnel(item.id);
          renderSelectionPanel();
        } else if (action === 'tare') {
          MODEL.tareBalance();
          renderSelectionPanel();
          showToast('Balance tared.');
        } else if (action === 'zero') {
          MODEL.zeroMeter(item.id);
          renderSelectionPanel();
          showToast(labelOf(item) + ' zeroed.');
        } else if (action === 'pin-thermo') {
          item.pinned = !item.pinned;
          renderPinned();
          renderSelectionPanel();
        } else if (action === 'pin-meter') {
          item.pinned = !item.pinned;
          renderPinned();
          renderSelectionPanel();
        } else if (action === 'connect') {
          const route = document.getElementById('heater-route');
          if (MODEL.connectHeater(item.id, route ? route.value : undefined)) {
            showToast(labelOf(item) + ' connected to ' + labelOf(item.connection) + '.');
          } else {
            showToast('Add a joulemeter, kWh meter or power supply before connecting.');
          }
          renderSelectionPanel();
        } else if (action === 'disconnect') {
          MODEL.disconnectHeater(item.id);
          renderSelectionPanel();
          showToast(labelOf(item) + ' disconnected.');
        } else if (action === 'meter-toggle') {
          if (item.supplyConnected) MODEL.disconnectMeter(item.id);
          else if (!MODEL.connectMeter(item.id)) showToast('Add a power supply before connecting the meter.');
          renderSelectionPanel();
        } else if (action === 'plate-toggle') {
          MODEL.togglePlate(item.id);
          renderSelectionPanel();
        } else if (action === 'supply-toggle') {
          MODEL.toggleSupply();
          renderSelectionPanel();
        } else if (action === 'timer-toggle') {
          MODEL.toggleTimer(item.id);
          renderSelectionPanel();
        } else if (action === 'timer-reset') {
          MODEL.resetTimer(item.id);
          renderSelectionPanel();
        }
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Pinned instruments
  // ---------------------------------------------------------------------------

  function renderPinned() {
    const pins = MODEL.thermometers.filter(function (t) { return t.pinned; });
    const meters = [MODEL.apparatus.joulemeter, MODEL.apparatus.kwhmeter].filter(Boolean);
    let html = '';

    for (const t of pins) {
      html +=
        '<div class="pin-card">' +
        '<div class="pin-head"><span id="pin-name-' + t.id + '">' + labelOf(t) + '</span>' +
        '<button type="button" class="unpin" data-unpin-thermo="' + t.id + '">Unpin</button></div>' +
        '<div class="pin-value" id="pin-temp-' + t.id + '">' + thermometerText(t) + '</div>' +
        '<div class="pin-sub" id="pin-loc-' + t.id + '">' + thermometerSub(t) + '</div>' +
        '</div>';
    }

    for (const meter of meters.filter(function (m) { return m.pinned; })) {
      html += '<div class="pin-card"><div class="pin-head"><span>' + labelOf(meter) + '</span>' +
        '<button type="button" class="unpin" data-unpin-meter="' + meter.id + '">Unpin</button></div>' +
        '<div class="pin-value" id="pin-total-' + meter.id + '">' + meterTotal(meter) + '</div>' +
        '<div class="pin-sub">Total energy · <span id="pin-power-' + meter.id + '">' + meterPower(meter) + '</span> now</div></div>';
    }

    if (!html) {
      html = '<p class="empty-note">Pin a thermometer or a meter to keep its reading in view.</p>';
    }
    pinnedList.innerHTML = html;

    pinnedList.querySelectorAll('[data-unpin-thermo]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const id = btn.getAttribute('data-unpin-thermo');
        const t = MODEL.item(id);
        if (t) t.pinned = false;
        renderPinned();
        renderSelectionPanel();
      });
    });
    pinnedList.querySelectorAll('[data-unpin-meter]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const meter = MODEL.item(btn.getAttribute('data-unpin-meter'));
        if (meter) meter.pinned = false;
        renderPinned();
        renderSelectionPanel();
      });
    });
  }

  function updatePinnedLive() {
    for (const t of MODEL.thermometers) {
      if (!t.pinned) continue;
      setLive('pin-name-' + t.id, labelOf(t));
      setLive('pin-temp-' + t.id, thermometerText(t));
      setLive('pin-loc-' + t.id, thermometerSub(t));
    }
    for (const m of [MODEL.apparatus.joulemeter, MODEL.apparatus.kwhmeter]) {
      if (!m || !m.pinned) continue;
      setLive('pin-total-' + m.id, meterTotal(m));
      setLive('pin-power-' + m.id, meterPower(m));
    }
  }

  // ---------------------------------------------------------------------------
  // Materials
  // ---------------------------------------------------------------------------

  function selectedMaterialTarget() {
    const item = selectedItem();
    if (!item) return null;
    if (item.kind === 'funnel') return item;
    if (CONTAINER_KINDS.indexOf(item.kind) < 0) return null;
    return item;
  }

  function updateMaterialTarget() {
    const c = selectedMaterialTarget();
    if (c) {
      materialTarget.textContent = 'Adding to: ' + labelOf(c);
      materialTarget.classList.add('ready');
      addWaterBtn.disabled = false;
      addIceBtn.disabled = false;
    } else {
      materialTarget.textContent = 'Select a vessel or funnel first';
      materialTarget.classList.remove('ready');
      addWaterBtn.disabled = true;
      addIceBtn.disabled = true;
    }
  }

  function addWater() {
    const target = selectedMaterialTarget();
    if (!target) {
      showToast('Select a vessel or funnel first.');
      return;
    }
    const res = target.kind === 'funnel'
      ? MODEL.addWaterToFunnel(target.id, ui.waterAmount, ui.waterTemp)
      : MODEL.addWaterTo(target.id, ui.waterAmount, ui.waterTemp);
    if (!res.ok) {
      if (res.reason === 'no-target') {
        showToast('Place the funnel over a beaker first.');
      } else if (res.reason === 'overflow') {
        showToast('That is more than the vessel can hold.');
      } else {
        showToast('Could not add water.');
      }
      return;
    }
    renderSelectionPanel();
  }

  function addIce() {
    const target = selectedMaterialTarget();
    if (!target) {
      showToast('Select a vessel or funnel first.');
      return;
    }
    const res = target.kind === 'funnel'
      ? MODEL.addIceToFunnel(target.id, ui.iceAmount, ui.iceTemp)
      : MODEL.addIceTo(target.id, ui.iceAmount, ui.iceTemp);
    if (!res.ok) {
      showToast(res.reason === 'no-target' ? 'Place the funnel over a beaker first.' : res.reason === 'overflow' ? 'That is more than the vessel or funnel can hold.' : 'Could not add ice.');
      return;
    }
    renderSelectionPanel();
  }

  // ---------------------------------------------------------------------------
  // Toolbar
  // ---------------------------------------------------------------------------

  function updateToolbarState() {
    const kinds = ['immersion', 'coil', 'plate', 'beaker', 'cup', 'funnel', 'lid', 'supply',
      'joulemeter', 'kwhmeter', 'thermometer', 'balance', 'timer'];
    const sig = kinds.map(function (kind) {
      return MODEL.itemsOfKind(kind).length;
    }).join(',') + '|' + (ui.selected ? ui.selected.id : '');
    if (sig === ui.toolbarSig) return;
    ui.toolbarSig = sig;

    toolbar.querySelectorAll('[data-add]').forEach(function (btn) {
      const type = btn.getAttribute('data-add');
      const count = MODEL.itemsOfKind(type).length;
      const present = count > 0;
      const active = !!(ui.selected && ui.selected.kind === type);
      btn.classList.toggle('present', present);
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
      if (count > 1 && !SINGLETON_KINDS.includes(type)) {
        btn.setAttribute('data-count', String(count));
      } else {
        btn.removeAttribute('data-count');
      }
    });
  }

  function setupToolbar() {
    toolbar.querySelectorAll('[data-add]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const type = btn.getAttribute('data-add');

        if (SINGLETON_KINDS.includes(type)) {
          const existing = MODEL.itemsOfKind(type)[0];
          if (existing) {
            select(existing.id);
            return;
          }
        }

        const res = MODEL.addApparatus(type);
        if (!res.ok) {
          showToast('Could not add that apparatus.');
          return;
        }
        select(res.id);
        if (type === 'thermometer') {
          showToast(labelOf(res.id) + ' added. Drag it into a vessel.');
        } else {
          showToast(labelOf(res.id) + ' added.');
        }
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Drag and drop
  // ---------------------------------------------------------------------------

  function beginDrag(evt, id) {
    if (evt.button !== undefined && evt.button !== 0) return;
    const item = MODEL.item(id);
    if (!item) return;
    ui.lidKey = null;
    select(item.id);
    const p = toLocal(bench, evt);
    let refX;
    let refY;
    let origin = null;

    if (CONTAINER_KINDS.indexOf(item.kind) >= 0 || item.kind === 'funnel' || item.kind === 'lid') {
      refX = item.x;
      refY = item.baseY;
      origin = { x: item.x, baseY: item.baseY, targetId: item.targetId };
    } else if (item.kind === 'thermometer') {
      refX = item.x;
      refY = item.bulbY;
    } else if ((item.kind === 'immersion' || item.kind === 'coil')) {
      refX = item.x;
      refY = item.tipY;
    } else {
      refX = item.x;
      refY = item.baseY;
    }

    ui.drag = {
      id: item.id,
      kind: item.kind,
      offsetX: p.x - refX,
      offsetY: p.y - refY,
      start: p,
      last: p,
      moved: false,
      preview: null,
      candidateId: null,
      origin: origin
    };

    try { bench.setPointerCapture(evt.pointerId); } catch (e) { /* ignore */ }
    if (evt.cancelable) evt.preventDefault();
  }

  function dragPoint(evt) {
    return toLocal(bench, evt);
  }

  function moveDrag(evt) {
    if (!ui.drag) return;
    const p = dragPoint(evt);
    const d = ui.drag;
    const item = MODEL.item(d.id);
    if (!item) return;
    if (Math.hypot(p.x - d.start.x, p.y - d.start.y) > 4) d.moved = true;
    d.last = p;

    const targetX = p.x - d.offsetX;
    const targetY = p.y - d.offsetY;

    if (CONTAINER_KINDS.indexOf(d.kind) >= 0) {
      const preview = MODEL.previewContainerDrop(d.id, targetX, targetY);
      d.preview = preview;
      if (preview && preview.valid) {
        MODEL.moveContainerRaw(d.id, preview.snapX, preview.snapY);
      } else {
        MODEL.moveContainerRaw(d.id, targetX, targetY);
      }
    } else if (d.kind === 'funnel') {
      const preview = MODEL.previewFunnelDrop(d.id, targetX, targetY);
      d.preview = preview;
      if (preview && preview.valid) {
        MODEL.moveFunnelRaw(d.id, preview.snapX, preview.snapY);
      } else {
        MODEL.moveFunnelRaw(d.id, targetX, targetY);
      }
    } else if (d.kind === 'lid') {
      const preview = MODEL.previewLidDrop(d.id, targetX, targetY);
      d.preview = preview;
      MODEL.moveLidRaw(d.id, preview && preview.valid ? preview.snapX : targetX,
        preview && preview.valid ? preview.snapY : targetY);
      item.targetId = d.origin.targetId;
    } else if (d.kind === 'plate') {
      MODEL.movePlate(d.id, targetX);
    } else if (d.kind === 'balance') {
      MODEL.moveBalance(targetX);
    } else if (d.kind === 'supply' || d.kind === 'joulemeter' || d.kind === 'kwhmeter' || d.kind === 'timer') {
      MODEL.moveInstrument(d.id, targetX);
    } else if ((d.kind === 'immersion' || d.kind === 'coil')) {
      const c = MODEL.containerAtPoint(targetX, targetY, { kinds: ['beaker', 'cup'] });
      d.candidateId = c ? c.id : null;
      if (c) {
        const offset = clamp(targetX - c.x, -(GEOM[c.kind].w / 2 - 25), GEOM[c.kind].w / 2 - 25);
        MODEL.moveImmersionRaw(d.id, c.x + offset, c.baseY - 18);
      } else {
        MODEL.moveImmersionRaw(d.id, targetX, targetY);
      }
    } else if (d.kind === 'thermometer') {
      const c = MODEL.containerAtPoint(targetX, targetY);
      d.candidateId = c ? c.id : null;
      if (c) {
        const offset = clamp(targetX - c.x, -(GEOM[c.kind].w / 2 - 22), GEOM[c.kind].w / 2 - 22);
        MODEL.moveThermometerRaw(d.id, c.x + offset, c.baseY - MODEL.thermometerDepth(c));
      } else {
        MODEL.moveThermometerRaw(d.id, targetX, targetY);
      }
    }
    if (evt.cancelable) evt.preventDefault();
  }

  function endDrag(evt) {
    if (!ui.drag) return;
    const d = ui.drag;
    const p = d.last;

    if (CONTAINER_KINDS.indexOf(d.kind) >= 0) {
      const res = MODEL.dropContainer(d.id, p.x - d.offsetX, p.y - d.offsetY);
      if (!res.ok && res.message) {
        showToast(res.message);
        if (d.origin) MODEL.moveContainerRaw(d.id, d.origin.x, d.origin.baseY);
      }
    } else if (d.kind === 'funnel') {
      const res = MODEL.dropFunnel(d.id, p.x - d.offsetX, p.y - d.offsetY);
      if (!res.ok && res.message) {
        showToast(res.message);
        if (d.origin) MODEL.dropFunnel(d.id, d.origin.x, d.origin.baseY);
      }
    } else if (d.kind === 'lid') {
      const res = evt.type === 'pointercancel' ? null :
        MODEL.dropLid(d.id, d.moved ? p.x - d.offsetX : d.origin.x,
          d.moved ? p.y - d.offsetY : d.origin.baseY);
      if (!res || !res.ok) {
        if (res && res.message) showToast(res.message);
        MODEL.moveLidRaw(d.id, d.origin.x, d.origin.baseY);
        MODEL.item(d.id).targetId = d.origin.targetId;
      } else if (res.returnedMass > 0) {
        showToast(MODEL.item(d.id).pendingMass > 1e-9
          ? 'Some condensate dripped back; the rest remains on the lid.'
          : 'Condensate dripped back into the vessel.');
      }
    } else if ((d.kind === 'immersion' || d.kind === 'coil') && d.moved) {
      MODEL.dropImmersion(d.id, p.x - d.offsetX, p.y - d.offsetY);
    } else if (d.kind === 'thermometer' && d.moved) {
      MODEL.dropThermometer(d.id, p.x - d.offsetX, p.y - d.offsetY);
    }

    ui.drag = null;
    try { bench.releasePointerCapture(evt.pointerId); } catch (e) { /* ignore */ }
    renderSelectionPanel();
  }

  function bindPointer() {
    bench.addEventListener('pointermove', moveDrag);
    bench.addEventListener('pointerup', endDrag);
    bench.addEventListener('pointercancel', endDrag);
    bench.addEventListener('pointerdown', function (evt) {
      const app = evt.target.closest ? evt.target.closest('.apparatus') : null;
      if (!app) select(null);
    });
  }

  // ---------------------------------------------------------------------------
  // Keyboard nudging
  // ---------------------------------------------------------------------------

  function nudge(target, dx, dy) {
    const id = target.getAttribute('data-id');
    const item = MODEL.item(id);
    if (!item) return;

    if (CONTAINER_KINDS.indexOf(item.kind) >= 0) {
      const preview = MODEL.previewContainerDrop(item.id, item.x + dx, item.baseY + (dy || 0));
      if (preview && preview.valid) {
        MODEL.moveContainerRaw(item.id, preview.snapX, preview.snapY);
      } else {
        MODEL.moveContainerRaw(item.id, item.x + dx, item.baseY);
      }
    } else if (item.kind === 'funnel') {
      const res = MODEL.dropFunnel(item.id, item.x + dx, item.baseY + (dy || 0));
      if (!res.ok && res.message) showToast(res.message);
    } else if (item.kind === 'lid') {
      if (!ui.lidKey || ui.lidKey.id !== item.id) ui.lidKey = { id: item.id, x: item.x, y: item.baseY };
      const x = ui.lidKey.x += dx, y = ui.lidKey.y += dy;
      const preview = MODEL.previewLidDrop(item.id, x, y);
      if (preview.valid) {
        const res = MODEL.dropLid(item.id, x, y);
        if (res.returnedMass > 0) showToast(item.pendingMass > 1e-9
          ? 'Some condensate dripped back; the rest remains on the lid.'
          : 'Condensate dripped back into the vessel.');
      }
      else showToast(preview.message);
      ui.drag = { kind: 'lid', preview: preview, keyboard: true };
      setTimeout(function () { if (ui.drag && ui.drag.keyboard) ui.drag = null; }, 800);
    } else if (item.kind === 'plate') {
      MODEL.movePlate(item.id, item.x + dx);
    } else if (item.kind === 'balance') {
      MODEL.moveBalance(item.x + dx);
    } else if (item.kind === 'supply' || item.kind === 'joulemeter' || item.kind === 'kwhmeter' || item.kind === 'timer') {
      MODEL.moveInstrument(item.id, item.x + dx);
    } else if ((item.kind === 'immersion' || item.kind === 'coil')) {
      MODEL.moveImmersionRaw(item.id, item.x + dx, item.tipY + (dy || 0));
    } else if (item.kind === 'thermometer') {
      MODEL.moveThermometerRaw(item.id, item.x + dx, item.bulbY + (dy || 0));
    }
  }

  function bindKeyboard() {
    bench.addEventListener('keydown', function (evt) {
      const app = evt.target.closest ? evt.target.closest('.apparatus') : null;
      if (!app) return;
      const step = 10;
      if (evt.key === 'ArrowLeft') {
        nudge(app, -step, 0);
        evt.preventDefault();
      } else if (evt.key === 'ArrowRight') {
        nudge(app, step, 0);
        evt.preventDefault();
      } else if (evt.key === 'ArrowUp') {
        nudge(app, 0, -step);
        evt.preventDefault();
      } else if (evt.key === 'ArrowDown') {
        nudge(app, 0, step);
        evt.preventDefault();
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Top bar, hints, toast
  // ---------------------------------------------------------------------------

  function showToast(message) {
    toast.textContent = message;
    toast.classList.add('show');
    if (ui.toastTimer) clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(function () {
      toast.classList.remove('show');
    }, 2800);
  }

  function setupTopBar() {
    modeSel.value = MODEL.mode;
    modeSel.addEventListener('change', function () {
      if (MODEL.items().length && !window.confirm('Changing the model clears the bench. Continue?')) {
        modeSel.value = MODEL.mode;
        return;
      }
      MODEL.setMode(modeSel.value);
      ui.selected = null;
      ui.drag = null;
      syncViews();
      renderPinned();
      renderSelectionPanel();
      updateMaterialTarget();
      showToast('Model changed; bench cleared.');
    });
    resetBtn.addEventListener('click', function () {
      MODEL.reset();
      ui.selected = null;
      ui.drag = null;
      syncViews();
      renderPinned();
      renderSelectionPanel();
      updateMaterialTarget();
      showToast('Bench cleared.');
    });

    speedBtn.addEventListener('click', function () {
      ui.speed = ui.speed === 1 ? 2 : ui.speed === 2 ? 4 : 1;
      speedBtn.textContent = 'Speed ' + ui.speed + '×';
      speedBtn.setAttribute('aria-pressed', String(ui.speed > 1));
      speedBtn.classList.toggle('active', ui.speed > 1);
    });

    hintBtn.addEventListener('click', function () {
      if (hintBox.hidden) {
        ui.hintStep = 0;
      } else if (ui.hintStep < HINTS.length - 1) {
        ui.hintStep += 1;
      } else {
        hintBox.hidden = true;
        hintBtn.setAttribute('aria-expanded', 'false');
        hintBtn.textContent = 'Hint';
        ui.hintStep = 0;
        return;
      }
      hintBox.hidden = false;
      hintBox.innerHTML = '<strong>Hint ' + (ui.hintStep + 1) + '</strong><br>' + HINTS[ui.hintStep];
      hintBtn.setAttribute('aria-expanded', 'true');
      hintBtn.textContent = ui.hintStep === HINTS.length - 1 ? 'Hide hints' : 'Next hint';
    });
  }

  function setupMaterials() {
    waterAmountSel.addEventListener('change', function () {
      ui.waterAmount = Number(waterAmountSel.value);
    });
    waterTempSel.addEventListener('change', function () {
      ui.waterTemp = Number(waterTempSel.value);
    });
    iceAmountSel.addEventListener('change', function () {
      ui.iceAmount = Number(iceAmountSel.value);
    });
    iceTempSel.addEventListener('change', function () {
      ui.iceTemp = Number(iceTempSel.value);
    });
    addWaterBtn.addEventListener('click', addWater);
    addIceBtn.addEventListener('click', addIce);
  }

  // ---------------------------------------------------------------------------
  // Animation loop
  // ---------------------------------------------------------------------------

  function init() {
    buildDefs();
    buildStatic();
    setupTopBar();
    setupToolbar();
    setupMaterials();
    bindPointer();
    bindKeyboard();
    renderPinned();
    renderSelectionPanel();
    updateMaterialTarget();
    updateToolbarState();
    syncViews();

    let last = performance.now();
    let acc = 0;
    const STEP = 1 / 60;

    function frame(now) {
      let dt = (now - last) / 1000;
      last = now;
      if (dt > 0.1) dt = 0.1;
      ui.timeAnim += dt;
      acc += dt * ui.speed;

      let steps = 0;
      while (acc >= STEP && steps < 24) {
        MODEL.step(STEP);
        acc -= STEP;
        steps += 1;
      }
      if (steps >= 24) acc = 0;

      syncViews();
      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
