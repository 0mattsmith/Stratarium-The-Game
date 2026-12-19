# Stratarium - The Game

A 3D turn-based artillery and logistics game set on a muddy First World War style front. Hide your mines, power station, ammo factories, rail yard and gun batteries on a 10×10 grid, then shell the enemy's grid by coordinates. Destroy every enemy ammo factory, coal mine and iron mine to win.

- 1 player against a CPU commander (Recruit, Veteran or Marshal)
- 2 players hot seat on one screen

## Running it

It is a static web page: plain HTML and JavaScript using [Three.js](https://threejs.org/) 0.180 from the jsDelivr CDN. No build step.

- Play online through GitHub Pages, or
- run locally with any static server, e.g. `python3 -m http.server` and open http://localhost:8000 (opening the file directly won't load ES modules).

## Files

- `index.html`: page layout, HUD and styles
- `game.js`: rules, economy, CPU commander, 3D scene, effects and UI

All art is generated in code (no image or sound files).

## Publishing updates (Windows)

Needs only [GitHub CLI](https://cli.github.com) (`gh`). No Git install required: the script uploads through the GitHub API.

```powershell
.\push.ps1 "what changed"            # upload as one commit
.\push.ps1 "what changed" --bump     # also bump the version (1.0.0 -> 1.0.1) and tag it
.\push.ps1 "what changed" --minor    # or --major
```

The first run creates the public `Stratarium-The-Game` repo on your account and switches on GitHub Pages. If Windows blocks scripts, run `powershell -ExecutionPolicy Bypass -File .\push.ps1 "what changed" --bump`.
