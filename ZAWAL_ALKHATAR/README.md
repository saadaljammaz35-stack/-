# ZAWAL ALKHATAR · زوال الخطر

First-person story game for Roblox, set in a 1:1 street map of Al-Hazm, Riyadh. Arabic guide for players and Studio users: [README_AR.md](README_AR.md).

## Run

Open `builds/ZawalAlKhatar.rbxl` in Roblox Studio and press Play.

People and cars are `EditableMesh` models built on the client. They work in Studio as is. In a published experience, turn on **Experience Settings > Security > Allow Mesh / Image APIs**; without it the game falls back to part-built shapes.

## Build from source

Install the tool versions listed in `rokit.toml` (Rojo, Lune, Selene, StyLua, luau-lsp), then:

```sh
lune run tools/bake                              # world, vehicles, characters -> assets/Models
rojo build -o builds/ZawalAlKhatar.rbxl          # or .rbxlx
rojo serve                                       # live sync with the Rojo Studio plugin
tests/run.sh                                     # every check that works without Studio, about three minutes
```

`tools/package.sh` builds both place files and the three zips in `builds/`. To rebuild from `ZawalAlKhatar-Source.zip` alone, run the bake first; the full test run also needs `ZawalAlKhatar-Assets.zip` extracted over it, because it checks the audio files.

`tests/run.sh` also draws the UI if Node with Playwright is available; otherwise it reports that check as `skip`.

## Layout

| Path | Contents |
|---|---|
| `src/shared` | Config, types, constants, network layer, dialogue text, pure logic |
| `src/server` | `Bootstrap.server.luau`, `Services/`, `Systems/`, `Story/` (runner, step handlers, eight chapters) |
| `src/client` | `Bootstrap.client.luau`, `Controllers/`, `Visuals/` (cars and people), `UI/` (kit, phone apps, defence view) |
| `src/world` | Generators: `AlHazm` (assembly), `Roads`, `Buildings`, `Interiors`, `Props`, `Environment`, `FictionalBase`, `Vehicles`, `Characters` |
| `src/worlddata` | Ground plates and sidewalks computed from the map |
| `assets` | Baked models, original audio, map source, icon and cover |
| `tools` | `bake.luau`, `map/build_map.py`, `audio/make_audio.py`, `mesh/` (car and people meshes) |
| `tests` | Simulated Roblox runtime and the suites that run on it |

Services and controllers declare `Name` and `Dependencies`. `ServiceLoader` orders them, runs `Init` then `Start`, and isolates failures so one broken module does not stop the rest.

The server owns money, rank, inventory, story state and interactions. Clients send requests through `Shared.Network.Net`, and every handler goes through `Systems/Guard.luau` (rate limit and argument checks).

## Regenerating the map

`python3 tools/map/build_map.py` reads `assets/MapSource/AlHazm-XZ.json` and rewrites `src/shared/Config/Map` and `src/worlddata`. Street geometry is never invented; the only added roads are two fictional ones that lead to the base, outside the district boundary.

## Empty folders in the original brief

`assets/Materials` and `assets/Animations` are absent on purpose. The game uses built-in Roblox materials, and animations are either official Roblox R15 clips or computed in `AnimationController`.

## Licence of map data

© OpenStreetMap contributors, [ODbL 1.0](https://www.openstreetmap.org/copyright). The notice is shown in the main menu, the Maps app and Settings, and must stay there. Building footprints: Overture Maps Foundation, same licence. Car and body model sources: [docs/LICENSES.md](docs/LICENSES.md).
