# Stratarium - The Game

A 3D turn-based artillery and logistics game set on a muddy First World War style front. Hide your works, find the enemy's, and shell them by coordinates.

Two modes:

- **Campaign**: the full game, versus a CPU commander or versus a friend (hot seat on one screen). Online multiplayer is coming later.
- **Quick Match**: the fast-paced version on a 10×10 grid, versus the CPU (Recruit, Veteran or Marshal) or versus a friend (hot seat).

The campaign (`campaign.html`) is played on 20×20 to 40×40 maps with rivers, buildings you size, upgrade and fit out, roads and rails you draw yourself (with bridges), trucks and trains that carry everything through your HQ, recon planes that only give rough areas, and a fortified HQ. To take an enemy HQ you cut the roads feeding its repairs, photograph it so your shells land true, then break its concrete with siege howitzers.

## Running it

It is a static web page: plain HTML and JavaScript using [Three.js](https://threejs.org/) 0.180 from the jsDelivr CDN. No build step.

- Play online through GitHub Pages, or
- run locally with any static server, e.g. `python3 -m http.server` and open http://localhost:8000 (opening the file directly won't load ES modules).

## Files

- `index.html`: page layout, HUD and styles
- `game.js`: rules, economy, CPU commander, 3D scene, effects and UI
- `campaign.html`, `campaign/main.js`: campaign page, 3D board and controls
- `campaign/rules.js`: campaign rules, supply network, economy and CPU commander (pure logic)

All art is generated in code (no image or sound files).

## Publishing updates (Windows)

Needs only [GitHub CLI](https://cli.github.com) (`gh`). No Git install required: the script uploads through the GitHub API.

```powershell
.\push.ps1 "what changed"            # upload as one commit
.\push.ps1 "what changed" --bump     # also bump the version (1.0.0 -> 1.0.1) and tag it
.\push.ps1 "what changed" --minor    # or --major
```

The first run creates the public `Stratarium-The-Game` repo on your account and switches on GitHub Pages. If Windows blocks scripts, run `powershell -ExecutionPolicy Bypass -File .\push.ps1 "what changed" --bump`.
