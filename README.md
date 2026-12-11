# TRINARY

A three-player co-op starship game for a home arcade cabinet. One ship, three
stations, one per control on the panel:

| Station | Control | Does |
|---|---|---|
| **Pilot** | Left stick | Point the stick to fly that way. **B1** boost (limited, recharges), **B2** brake, **B3** hold for the attractor field: pulls pickups and escape pods toward the ship, and reels the ship onto the docking beacon. No weapons. |
| **Gunner** | Trackball | The only weapons on the ship. Roll to aim anywhere on screen. **Left** is a rapid cannon (weak, overheats if held). **Right** is a heavy homing torpedo: when fired it locks onto the enemy nearest the crosshair (if one is inside the dashed lock circle), curves after it, and bursts on whatever it hits. With nothing in the circle it flies straight. Slow reload. |
| **Engineer** | Right stick | Stick aims the shield arc. **B1** hold to repair hull (drains shield). **B2** emergency pulse: a shockwave that heavily damages everything around the ship, with a 30 second recharge. |

The shield only covers part of the ship, breaks after a few hits and recharges
slowly. The cannon overheats, the attractor field slows the ship down while it
is on, and the hull is shared, so the crew has to talk to each other.

Difficulty (Easy / Normal / Hard) is chosen on the title screen with either
stick, left or right, and is remembered. Harder settings score more.

Sixteen missions, then it loops harder:

1. **The Belt** - asteroid run to a jump gate.
2. **Mayday** - pull 5 escape pods aboard with the attractor field.
3. **Ambush** - three waves of pirates.
4. **Dreadnought** - mid-game boss: four turrets, then the core.
5. **Homecoming** - cross a minefield and dock inside a spinning station.
6. **Event Horizon** - recover pods around a black hole.
7. **Iron Storm** - mined asteroid run; some rocks split open into gun turrets.
8. **Critical Mass** - spiked boss with tractor drones and a black hole inside.
9. **Armada** - escort a shielded convoy across the map. Its forward gun kills
   anything in a cone ahead, so a steady stream of small raids comes from the
   rear and flanks; raiders must close in before they can fire on it. The
   crew's weapons and ship pass harmlessly over it. If its shield and hull
   are worn away, the mission fails.
10. **The Space Between** - asteroid run in the dark. Outside the ship's small
    bubble of light everything is black except the stars; rocks show only by
    blotting stars out. Blue arrows point to energy drops that widen the light.
11. **Lunacy** - the ship is carried round a moon in a circular orbit; fly in
    or out to change height. Five waves of raiders bomb the five domed bases
    on the surface, usually on the far side from the ship. Lose them all and
    the mission fails; each surviving base is a bonus.
12. **Planetfall** - final boss. A capital ship over Earth fires beams at the
    planet (fly through one and it burns), launches fighters and drones, and
    has missile launchers that lock on to a ship that sits still for a moment.
    Rocks drift and meteors fly through the battle. Destroy its six cannons and
    recover six pods; then fly into the hangar. The pilot holds B3 to lock
    on, the gunner fires a torpedo at the shield generator, the engineer fires
    the pulse. Then reach the safe zone and stop within 60 seconds before it
    blows.

13. **Tunnel Vision** - find the way out of a maze of tunnels inside a hollow
    asteroid, generated fresh each time. Walls scrape the hull. The exit is
    shielded until the gunner shoots two switches hidden deep in the maze, far
    from the exit and from each other; each switch brings a wave of enemies.
    Wall-mounted turrets guard the tunnels. Some dead ends are traps: the door slams shut behind you, turrets
    open fire, and the door has to be shot down to escape. A map fills in as
    you explore, and the engineer's pulse pings the tunnels.
14. **Hot Mess** - an asteroid run where molten rocks chase the ship. Their heat
    drains boost, builds cannon heat, makes the shield flicker and finally
    starts a meltdown that damages the hull. Broken hot rocks leave cold pieces.
15. **Mother Lode** - orbit a giant ore asteroid and drill its six veins: the
    pilot holds B3 over a vein and the drill tethers the ship there (the pilot
    can still move about within a short leash) while raiders close in from
    every side. Each load then has to be
    flown out to a freighter on a distant orbit and transferred (hold B3 at its
    dock, which brings another raid) before the next vein. Then the crust blasts away to reveal
    Masteroid, and the fight starts straight away.
16. **Masteroid** - boss, designed by Elliot. A great asteroid with four turret
    bays whose covers are invincible: shots bounce off while they are shut, so
    hit the turrets while the covers are open. It launches gunned asteroids
    with rocket engines. Destroy the turrets and it blasts apart, its core
    goes dark... then two chunks of its shell hook back on, the core lights up
    and rock-encased turrets come out. Shoot through the gaps in the turning
    shell to destroy the core.

Finishing a mission jumps the ship to hyperspace.

The black hole (mission 6) pulls on everything: gently far out, harder the
closer you get. At the dashed red event horizon the pull is 90% of the ship's
thrust, so flying straight out still slowly gains ground; inside it, only
BOOST can get you out. Debris and enemies orbit and fall in too. Of the six
pods, two drift in orbit, two hold position (one deep in the well), and two
hold position inside a shield bubble: the gunner shoots the bubble down, then
the pilot has 7 seconds to grab the pod before the bubble comes back.

Critical Mass (mission 8) is a spiked fortress: touching a spike is instant death.
It launches yellow tractor drones that wrap round the ship and tow it into the
spikes; while caught, every gunner shot hits the inside of the cage (about 10
cannon shots or a torpedo and a few shots to break out), the engineer's pulse
cracks the cage to half strength and jams the tow for 2.5 seconds (it never
breaks the cage alone, and it blows free-flying drones back), and the pilot can slow the tow by thrusting away or
hold against it with boost. Shoot off all four spike banks and it collapses
into a black hole that hunts the ship; shoot into the hole to finish it.

To start at a later mission, push either stick up or down on the title screen
before launching (it resets to mission 1 each time the game is opened). In a
browser you can also open `index.html?start=N` (e.g. `?start=6`). Any station nobody touches for a few seconds goes on AUTO
(weaker than a human), so it is playable with one or two people.

## Running it

### Windows app (recommended for LaunchBox / BigBox)

TRINARY ships as a self-contained Windows program: a folder with `TRINARY.exe`
in it. No browser or install needed.

**Getting the build:** every push to GitHub builds it automatically. On the
repository page open **Actions -> Windows build**, click the latest run, and
download **TRINARY-windows-x64** under *Artifacts*. Unzip it somewhere
permanent, e.g. `C:\Games\TRINARY`.

To build it yourself instead (Windows, macOS or Linux with Node.js 22):

    npm install
    npm run build:win        # output: dist/TRINARY-win32-x64/TRINARY.exe

**LaunchBox / BigBox:** *Add > Add Manually*, set the application path to
`TRINARY.exe`. It opens full screen; **Esc** quits. Optional command-line
parameters (LaunchBox: *Edit > Launching > Application Command-Line
Parameters*):

- `--start=5` start at mission 5
- `--nolock` don't capture the trackball pointer
- `--windowed` run in a window (testing)

High scores, difficulty and the stick-swap setting are kept between runs.

### In a browser

Double-click `Play TRINARY.bat` (Chrome or Edge, full screen), or open
`index.html` and press F11.

## Controls and wiring

Sticks and buttons are read from both places at once, so most cabinets work
unchanged:

- **Game controllers** (USB encoders): the second controller is the pilot and the first is
  the engineer. Buttons 1-6 are B1-B6. If the two are the wrong way round,
  press **F2** to swap them (it is remembered).
- **Keyboard** (laid out by station, so it does not matter which controller is which):

  | Station | Move / aim | Buttons |
  |---|---|---|
  | Pilot | W A S D | Left Shift boost, Left Ctrl brake, Space tractor / attractor |
  | Engineer (numpad) | the 8 outer numpad keys (1-4, 6-9) | Enter repair, 0 pulse |
  | Engineer (no numpad) | P up, L left, ; down, ' right (two together for diagonals) | Enter repair, Right Shift pulse |
  | Gunner | mouse or trackball | left click cannon, right click torpedo |

  Both engineer layouts work at the same time. Start = 1 or 2 (pauses during
  play). Esc quits.

The title screen shows a live input check for all three stations, so you can
see what each stick and button is doing before you start.

If the sticks feel backwards on your cabinet, swap the numbers in
`PILOT_STICK` / `ENGINEER_STICK` at the top of `src/game.js` (the screen layout stays
the same: pilot left, engineer right). To change the key mapping, trackball sensitivity, or dead zone, edit the `CFG`
block at the top of `src/input.js`. If your encoder reports the stick as a POV
hat rather than axes, set `hatAxis` there. Adding `?nolock` to the URL stops the
game capturing the trackball pointer.

## Files

- `index.html` - page shell
- `src/input.js` - sticks, buttons, trackball
- `src/audio.js` - synthesized sound and music (no audio files)
- `src/game.js` - everything else; missions are the `MISSIONS` list
