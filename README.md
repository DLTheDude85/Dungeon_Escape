# Dungeon Escape

> A turn-based dungeon crawler: find the key on each of five floors, then reach the exit.

![Dungeon Escape screenshot](screenshot.webp)

**Play it live:** <https://devinleetech.com/games/dungeon-escape/index.html>  
Part of my [browser games collection](https://devinleetech.com/games.html) · Category: Strategy and simulation · Build level: Advanced

## How to play

- Move with the arrow keys or **WASD**, by swiping, or with the on-screen arrows.
- On each floor find the key, then reach the door.
- Dodge or fight monsters, avoid spikes, collect coins and hearts, and grab a sword to defeat up to 3 monsters.
- Nothing moves until you do: each step you take, every monster takes one too.

## Features

- Five floors, each randomly generated
- Bats, skeletons and spiders with different behaviour (skeletons hunt you within 8 steps but only move every other turn)
- Fog of war, hearts (up to 5), coins, spikes and a breakable sword
- Smooth sliding movement, best score and stats

## What I built and what it shows

- Wrote a **dungeon generator** that carves rooms and joins every room with corridors, so the key and exit can always be reached, and used **breadth-first search (BFS)** distances to place things fairly and to let skeletons hunt you.
- Designed turn-based rules where each action moves the hero and then every monster once, which keeps the game simple to reason about.
- Added fog of war and smooth movement animation on a plain canvas.

## Tech

Everything is drawn in code on an HTML5 `<canvas>` with a fixed grid that is scaled to the screen, so the same game logic works on a phone and on a big monitor. There are no image or sound files: the art is drawn with canvas commands and the sounds are generated with the Web Audio API. It is a static site: no server, no build step and no external libraries, so it runs from any static host (I use GitHub and Cloudflare Pages).

## Files

```text
index.html  Page layout
style.css   All styling (dungeon theme)
script.js   Generator, path-finding, turns, monsters, drawing, input, scoreboard
```

## Run it on your own computer

Open `index.html` in a browser. Nothing else is needed. (Optional: run `python3 -m http.server 8000` in this folder and open <http://localhost:8000/index.html>.)

## Customising

`COLS`, `ROWS`, `FLOORS`, `MAX_HEARTS`, `SWORD_CHARGES` and the monster `POOL` near the top of `script.js`. Each file starts with comments explaining how it is organised.

## Saved data

Preferences and the scoreboard, in `localStorage`. If the browser blocks storage (for example in private mode) the game still works, it just won't remember anything.

## Notes

- The **Back to Games** link in `index.html` points to `../../games.html`, the Games page of my website. If you run this folder on its own, change or remove that link.
- Works with mouse, touch and keyboard where the game allows it, on both phones and desktops.
