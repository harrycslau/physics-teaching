# Heat Bench

An open practical bench for heating, melting, boiling, weighing and electrical-energy
measurements. It is a standalone, dependency-free browser simulation with a light
laboratory palette.

## Running

No build step or dependencies. Open `index.html` in a modern browser, or serve the folder:

```
python3 -m http.server 8000
# then visit http://localhost:8000/heat-bench/
```

The bench is designed for a laptop/tablet-sized window. On narrow screens the side
panels stack below the bench and the whole SVG scene scales down. The material controls
stay compact enough to fit a narrow panel.

## What students can do

The bench starts empty in **Realistic** mode. Choose **Ideal** for comparison using
the model selector; changing mode clears the bench after confirmation if it is occupied.
Add apparatus from the toolbar; **Reset bench** clears it again but retains the mode.
Everything except the power supply, joulemeter, kWh meter and balance can be added more than once.

- Add any number of beakers, foam cups, filter funnels, hot plates, immersion heaters, coil heaters,
  thermometers and timers. The supply, joulemeter, kWh meter and balance are singletons.
- Only duplicates get small numbers on the bench. The selection panel, material target
  and instrument names show the full names, with matching numbers for duplicates.
  Each instance has its own
  stable internal id, so moving, selecting, removing and re-adding it cannot bind another
  instance's state or view by accident.
- Drag apparatus by its body. Vessels snap onto a chosen hot plate or the balance pan.
  Probes (straight and coil heaters and thermometers) snap into a vessel and follow it when it
  moves. Each filter funnel snaps independently over a glass beaker. Valid supports
  and vessel openings are highlighted while dragging.
- Select a vessel (or a funnel), then use **Materials** to add a chosen mass of water at
  20 °C or 0 °C, or a chosen mass of ice at 0 °C or −18 °C. Water added to a funnel drains
  gradually into the beaker below it; ice is retained as individual pieces until small enough
  to pass through the outlet. A beaker must be underneath before adding either material.
- Straight heaters offer 40/60/80 W, coils 200/400/600 W, and hot plates
  400/600/800/1000 W. Click a power badge or select a setting in the panel.
- Select a straight or coil heater and **Connect** it to a joulemeter, kWh meter
  or supply. If only one is loaded, **Connect** uses it without a menu. With
  multiple options, the menu defaults to the joulemeter, then kWh meter, then
  supply. Adding a meter does not change an existing connection; disconnect
  before reconnecting.
  Each meter must separately be connected to the supply from its panel; neither
  connection is automatic. Switch on the supply to power its parallel branches.
- Each meter shows only its own branches' delivered energy and current power; zero
  and pin them independently. kWh totals are displayed to six decimal places (the
  model stores joules; 1 kWh = 3,600,000 J).
- Hot plates are standalone, use their own panel switch, and have no wires or meter
  connection. They heat a beaker independently of the power supply.
- Each thermometer reads the water or retained funnel ice it touches, or shows **Not immersed**.
  Pin thermometers and meters to keep their readings in the **Instruments** area.
- The balance can be tared. Put a beaker or foam cup on the pan, tare it, then add material
  to weigh water or ice by itself.
- A loaded funnel stays mounted: move its beaker to move it, or use **Empty** before removing the funnel or beaker.
- Each timer runs independently. Start, stop and reset a timer from the bench or its
  selected panel.
- **Speed** cycles 1× / 2× / 4×. Every timer and the thermal model use the same simulated
  time, so a measured interval and a measured energy correspond.
- **Hint** reveals short optional prompts. The **Practical ideas** panel lists the three
  suggested investigations without giving expected values.

## Suggested practicals

1. **Specific heat / energy and temperature rise.** Weigh some water, heat it with the
   straight or coil heater through a connected joulemeter, and compare its reading with the
   thermometer's temperature rise and the timer.
2. **Melting ice.** Mount a funnel on a beaker, tare the empty assembly, and add ice.
   For a fusion-only measurement, start with ice at 0 °C. Heat through a connected
   joulemeter and collect the meltwater below. To weigh the meltwater separately,
   record the empty beaker's mass first, then detach the empty funnel after melting
   and reweigh the beaker.
3. **Steady boiling.** Bring water to a steady boil, then compare an interval of
   joulemeter energy with the mass lost over the same interval (weigh before and after,
   or weigh the vessel on the balance while using the immersion heater).

## Apparatus notes

- **Straight and coil heaters:** must touch retained funnel ice, or be inside a beaker or cup with
  its element below the drawn water line. It is interlocked when dry or exposed. Several
  immersion heaters can be used as independent branches, including two in the same vessel.
- **Hot plate:** only supports a glass beaker. A foam cup is rejected with a clear
  message; use the immersion heater for a foam cup. Multiple hot plates support their own
  beakers independently.
- **Filter funnel:** stands empty on the bench, or snaps over a separately positioned
  glass beaker. Adding material requires a beaker beneath it. Liquid is temporarily retained
  and drains gradually into that beaker, respecting its capacity; visible drips reflect the
  current flow rate. Individual ice pieces shrink as they melt and pass through at 1 g or less.
  Each funnel has its own drain target. With cold ice, incoming water can freeze and remain in the funnel.
  Up to 200 g of ice fits in the funnel. A thermometer or immersion heater touching
  the retained ice reads or heats it directly. Melting requires available receiver capacity.
- **Power supply / meters:** heaters can connect directly to the supply or through either meter.
  Connect each meter upstream to the supply explicitly. Each meter counts only energy delivered
  by its own branches, including when heaters share a vessel in the same tick.
- **Balance:** weighs a foam cup or glass beaker and its contents, including a funnel
  mounted on a beaker and anything it retains. It does not add the mass of an inserted probe to the reading.
  Tare with the empty beaker and any mounted funnel in place for a direct
  material mass.
- **Wiring:** each device pair/branch has one paired red-and-black cable run. Red joins the
  red contacts and black joins the black contacts; heater contacts are separate lugs, and
  parallel branches share their chosen supply or meter output contacts rather than drawing extra superimposed
  heater contacts.

## Model assumptions (`js/thermal.js`)

The DOM-free model offers two teaching approximations:

- Realistic mode exchanges heat over finite time between water and ice and with the
  20 °C surroundings. A foam cup exchanges heat more slowly than a glass beaker.
  Water and ice can temporarily have different temperatures; the contents panel shows both.
- Ideal mode equilibrates water and ice immediately and has no ambient heat exchange.
- Neither mode includes the heat capacity of glassware or apparatus.
- pure water at standard pressure;
- water enters at 20 °C or 0 °C; ice enters at 0 °C or −18 °C;
- ice has a specific heat capacity of 2100 J kg⁻¹ K⁻¹ below 0 °C, so cold ice warms to
  0 °C before melting;
- a mixture of cold ice and liquid water conserves internal energy and may freeze some of
  that water;
- melting and boiling are phase plateaus at 0 °C and 100 °C;
- Ideal mode has no evaporation below 100 °C; Realistic mode includes gradual
  surface evaporation from open beakers and cups, increasing with temperature.
  Escaping vapor carries sensible and latent energy, cooling the liquid;
  this is separate from bulk boiling at 100 °C;
- energy and mass are accounted for through warming, melting, mixing, freezing, draining and
  boiling, including ambient energy exchange in realistic mode;
- above 100 °C, extra energy goes into latent heat and the mass lost is consistent with
  the energy supplied;
- the immersion element and thermometer bulb use the same fill geometry as the drawn
  water surface: at or above the line they are not immersed. Mounted thermometer
  bulbs clear the bottom and read the bulk liquid when the water is deep enough;
- retained funnel ice stores its own internal energy across weighing, moving and draining;
- each meter counts electrical energy only, not energy exchanged with the surroundings;
  it counts energy actually absorbed by its connected heaters before the element
  is exposed; hot plates are not metered; multiple heaters use the same thermal state
  and do not double-count evaporation energy.

The electrical/UI layer only decides whether each heater has a valid load. It does not
alter the thermal physics.

## Tests

The model and bench mechanics have a dependency-free Node test suite:

```
node heat-bench/tests/model-tests.js
```

It covers the empty bench and reset, stable multi-instance ids/labels, singleton limits,
spawn spacing, heating (`E = mcΔT`), mixing, 0 °C and −18 °C ice plateaus, cold-ice mixing
and freezing, boiling mass loss, meter totals and zeroing, supply/disconnect behaviour,
parallel heater branches and summed metering, dry/exposed-immersion interlocks, water-line
contact for the element and thermometer, actual-energy dry cutoff, hot-plate
compatibility, tare, multiple supports/vessels/funnels/probes/timers, each funnel's
independent collection, retained-cold-ice state, the cable plan's run counts and
coloured endpoint geometry, and the three suggested practicals.

## Files

- `index.html` — page layout, toolbar and compact materials controls
- `style.css` — responsive light-palette styling
- `js/thermal.js` — DOM-free thermal, bench, parallel-circuit and wiring model (also
  loaded by the tests)
- `js/app.js` — SVG apparatus, drag/snap interaction, instruments and panels
- `tests/model-tests.js` — reproducible model tests
