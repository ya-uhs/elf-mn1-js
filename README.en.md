# elf-mn1-js

[日本語](README.md) | English

[![build](https://github.com/ya-uhs/elf-mn1-js/actions/workflows/build.yml/badge.svg)](https://github.com/ya-uhs/elf-mn1-js/actions/workflows/build.yml)

An unofficial JavaScript driver for using Sony's ELF-MN1 spatial reality display directly from the browser. It comes with a player for watching videos and photos in 3D.

## Overview

elf-mn1-js talks to the ELF-MN1's sensor over Web Serial and uses WebGL2 to render stereo images that follow the viewer's eyes. It doesn't need Unity or the official runtime.

- **Driver** (`elf-mn1.js`): connection, eye tracking, stereo interleaving, fullscreen output and a settings panel. Works with three.js or plain WebGL2.
- **Player** (`mn1-player.html`): plays 2D, SBS, top/bottom, RGBD and VR180 / 360 videos and photos. It's a single HTML file.

Optics and sensor processing come from [r1cebank/elf-mn1-sdk](https://github.com/r1cebank/elf-mn1-sdk), a Rust SDK compiled to WebAssembly.

## Requirements

- An ELF-MN1 connected over USB-C
- Chrome or Edge (Web Serial and WebGL2 are required)

Only Chrome on macOS has been tested. Windows and Linux are untested.

## Getting started

### Display settings

In your OS display settings, set up the ELF-MN1 as follows.

- Extended display (not mirrored)
- 3840×2160 at 100% scaling

Close any other app that uses the sensor.

### Using the player

1. [Download mn1-player.html](https://github.com/ya-uhs/elf-mn1-js/releases/latest/download/mn1-player.html) and open it in Chrome.
2. Click **Connect ELF-MN1**. The port picker appears twice. Select one ELF-MN1 port each time.
3. Click **Display on MN1**. The first time, allow the browser to manage windows.
4. Drop a video or photo onto the window.

If the window is already on the ELF-MN1, click **Use this screen** when it appears after step 3.

| Format | Example file names detected automatically |
| --- | --- |
| Side by side (SBS) | `movie_sbs.mp4` `movie_LR.mp4` |
| Half SBS | `movie_hsbs.mp4` |
| Top/bottom | `movie_tb.mp4` `movie_ou.mp4` |
| Half top/bottom | `movie_htb.mp4` `movie_hou.mp4` |
| Color + depth | `photo_rgbd.png` |
| VR180 / VR360 | `movie_vr180.mp4` `movie_360.mp4` |

For `_sbs`, `_LR`, `_tb` and `_ou`, the aspect ratio decides between full and half. If detection is wrong, choose the format under "Media settings" in the panel.

| Key | Action |
| --- | --- |
| `P` | Open or close the settings panel |
| `M` | Test patterns (L/R, border) |
| `←` `→` | Adjust the phase |
| `S` | Swap eyes |
| `Space` | Play or pause |
| `J` `L` | Back or forward 5 seconds |
| `N` `B` | Next or previous file |
| `R` | Reset the position |

### Using the driver in your app

Download [elf-mn1.js](https://github.com/ya-uhs/elf-mn1-js/releases/latest/download/elf-mn1.js) and put it in the same folder as your HTML. This example shows a cube with three.js.

```html
<!DOCTYPE html>
<meta charset="utf-8">
<style>
  body { margin: 0; background: #000; overflow: hidden }
  canvas { position: fixed; inset: 0; width: 100%; height: 100% }
</style>
<script type="importmap">
  { "imports": { "three": "https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js" } }
</script>
<script type="module">
  import * as THREE from "three";
  import { APERTURE, ThreeWeave, createDriver, mountUI, placeCamera } from "./elf-mn1.js";

  const driver = await createDriver();
  const ui = mountUI({ driver, title: "My App" });
  addEventListener("keydown", (e) => ui.key(e));

  const renderer = new THREE.WebGLRenderer();
  const canvas = document.body.appendChild(renderer.domElement);
  const weave = new ThreeWeave(THREE, renderer);
  const cameras = [new THREE.Camera(), new THREE.Camera()];
  const targets = cameras.map(() => new THREE.WebGLRenderTarget(APERTURE.w, APERTURE.h, { samples: 4 }));

  const scene = new THREE.Scene();
  const cube = new THREE.Mesh(new THREE.BoxGeometry(25, 25, 25), new THREE.MeshNormalMaterial());
  scene.add(cube);

  renderer.setAnimationLoop((time) => {
    const frame = driver.frame();
    const { w, h } = frame.raster;
    if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false);

    cube.rotation.set(time / 2000, time / 1500, 0);
    cameras.forEach((camera, i) => {
      placeCamera(camera, frame.view, i);
      renderer.setRenderTarget(targets[i]);
      renderer.render(scene, camera);
    });
    weave.draw({ left: targets[0].texture, right: targets[1].texture, frame });
  });
</script>
```

Modules don't load over `file://`, so open the page through a local server.

```sh
python3 -m http.server 8000   # http://localhost:8000
```

## Directory structure

```
elf-mn1-js/
├── src/                 The driver
│   ├── index.js         Public API
│   ├── driver.js        Connection, viewpoint, fullscreen
│   ├── serial.js        Web Serial communication
│   ├── core.js          Calls into the WASM
│   ├── mn1_core.wasm    Built from core-rs/
│   ├── view.js          Eye positions and projections
│   ├── shader.js        Stereo interleaving shader
│   ├── weave.js         Rendering for WebGL2
│   ├── three.js         Rendering for three.js
│   ├── params.js        Setting definitions
│   ├── ui.js            Settings panel
│   ├── panel.js         Panel dimensions
│   └── lang.js          Japanese / English switching
├── core-rs/             WASM wrapper for elf-mn1-sdk (Rust)
├── player/              The player
├── test/                Tests
├── tools/               Build scripts
└── .github/workflows/   CI and releases
```

## API

Coordinates are in mm. The origin is the center of the panel, with +X right, +Y up and +Z toward the viewer. The panel measures 68.04 × 136.08 mm.

### `createDriver(options?)`

Creates a driver. Returns `Promise<MN1Driver>`.

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `storageKey` | `string` | `"mn1-driver"` | localStorage key for saved settings |

### `MN1Driver`

| Member | Description |
| --- | --- |
| `connect(progress?)` | Connects to the sensor. Call it from a user action such as a click. `progress(n)` is called before each port picker with the number of ports already selected (0, then 1) |
| `disconnect()` | Stops the sensor and disconnects |
| `connected` | `true` while connected |
| `show(element?, { current }?)` | Goes fullscreen on the ELF-MN1. Call it from a user action. If the display can't be identified, it throws an error with `manual: true`. Pass `current: true` to use the current display |
| `frame(near = 10, far = 3000)` | Returns the current viewpoint and render size. Call it every frame |
| `status()` | Returns display strings as `{ sensor, diagnostics, output }` |
| `visibleArea()` | Returns the part of the window visible on the ELF-MN1 as `{ x, width }` in CSS pixels, or `null` if none is |
| `params` | The settings, as a `ParamSet` |
| `"change"` event | Fires when the connection or output state changes |

`frame()` returns:

| Property | Description |
| --- | --- |
| `view.eyes` | Left and right eye positions, `[{ x, y, z }, { x, y, z }]` |
| `view.projections` | Left and right projection matrices (column-major, 16 elements) |
| `view.head` | Midpoint between the eyes, `{ x, y, z }` |
| `view.tracked` | `true` while the eyes are being tracked |
| `raster` | Size to give the canvas, `{ w, h }` |
| `viewport` | Part of the canvas that appears on the panel, `{ x, y, width, height }` |
| `onPanel` | `true` when fullscreen on the ELF-MN1 at 3840×2160. While `false`, only the left eye's image is shown |
| `mode` | Display mode, `"stereo" \| "labels" \| "border" \| "left"` |

### Rendering

Render each eye to a 1080×2160 texture, then call `draw()` to interleave them onto the canvas.

| API | Description |
| --- | --- |
| `new ThreeWeave(THREE, renderer)` | For three.js |
| `new WeavePass(gl)` | For WebGL2 |
| `.draw({ left, right, frame, linear })` | Interleaves and displays the images. `linear` says whether the textures are in linear color space. The default is `true` for three.js and `false` for WebGL2 |
| `placeCamera(camera, view, i)` | Sets a three.js camera to the left (`0`) or right (`1`) eye |
| `compileProgram(gl, vertex, fragment)` | Compiles a GLSL ES 3.00 program. The `#version` line is added for you |
| `fullscreenVertex` | Vertex shader for a triangle covering the whole screen |

### `mountUI({ driver, title, sections, keysHelp })`

Adds a panel to the page for connecting, going fullscreen and changing settings. Pass `{ title, params }` or `{ title, element }` in `sections` to add your own items.

| Returned method | Description |
| --- | --- |
| `key(event)` | Handles the shared keyboard shortcuts. Returns `true` if it handled the key |
| `toggle(open?)` | Opens or closes the panel |
| `message(text)` | Shows a message in the panel |
| `toast(text)` | Shows a message briefly |

### `ParamSet`

A container for settings. Values are saved to localStorage, and a `"change"` event fires when one changes. You can use it for your app's settings too.

```js
const params = new ParamSet([
  { key: "speed", label: "Speed", min: 0, max: 2, step: 0.1, def: 1 },
  { key: "grid", label: "Grid", type: "check", def: true },
], "my-app");

mountUI({ driver, sections: [{ title: "View", params }] });
params.get("speed");   // 1
```

| Method | Description |
| --- | --- |
| `get(key)` / `set(key, value)` | Reads or writes a value |
| `all()` | Returns all values as an object |
| `nudge(key, n)` | Moves a value by `n` steps |
| `reset(keys?)` | Resets the given settings to their defaults, or every saved setting if omitted |

Settings in `driver.params` (`DRIVER_PARAMS`):

| Key | Default | Range | Description |
| --- | --- | --- | --- |
| `strength` | `1` | 0 to 1 | 3D strength. 0 is flat |
| `ipd` | `null` | 50 to 80 mm | Eye spacing. `null` is automatic |
| `distance` | `380` | 250 to 800 mm | Viewing distance when tracking is unavailable |
| `phase` | `0` | −0.5 to 0.5 | Horizontal phase |
| `swap` | `false` | | Swap eyes |
| `guard` | `0` | 0 to 0.1 | Ghosting reduction |
| `gain` | `null` | 0 to 0.1 | Crosstalk compensation. `null` uses the default |
| `stabilize` | `true` | | Reduce shaking |
| `lead` | `0` | 0 to 60 ms | Motion prediction |
| `mode` | `"stereo"` | `stereo` `labels` `border` | Test pattern |
| `force` | `false` | | Interleave at sizes other than 3840×2160 |

### Constants

| Name | Value | Description |
| --- | --- | --- |
| `PANEL_MM` | `{ w: 68.04, h: 136.08 }` | Panel size (mm) |
| `APERTURE` | `{ w: 1080, h: 2160 }` | Image size per eye (px) |
| `DEFAULT_DISTANCE_MM` | `380` | Default viewing distance |
| `EYE_SEPARATION_MM` | `63` | Default eye spacing |
| `panelViewport(w, h)` | | Function returning the part of the video signal that appears on the panel |

## Development

You need Node.js. The WASM is already built, so you don't need Rust unless you change `core-rs/`.

```sh
git clone https://github.com/ya-uhs/elf-mn1-js.git
cd elf-mn1-js
npm install
npm run build
```

| Command | Description |
| --- | --- |
| `npm run build` | Builds `mn1-player.html` and `elf-mn1.js` into `dist/` |
| `npm run serve` | Development server (http://localhost:8766/player/ ) |
| `npm test` | Unit tests |
| `npm run test:browser` | Rendering tests in a browser |
| `npm run test:device` | Tests on a real device (starts the camera) |
| `npm run build:core` | Builds the WASM (Rust 1.88 or later and `wasm32-unknown-unknown`) |
| `npm run test:core` | Rust tests |

When you push a version tag, GitHub Actions tests and builds it, then publishes it to Releases.

```sh
npm version patch && git push --follow-tags
```

## Notes

- This is unofficial software, not affiliated with Sony.
- It only reads information from the device and starts or stops the camera. It never changes device settings.
- Calibration data read from the device is never saved or sent anywhere.
- Eye tracking works for one person at a time.

## Acknowledgments

- [r1cebank/elf-mn1-sdk](https://github.com/r1cebank/elf-mn1-sdk) (Rust, MIT): the foundation of this driver. Its optics and sensor processing run here as WebAssembly, and its shader and communication sequence are ported.
- [aRySt0cat/elf-mn1-mac-sdk](https://github.com/aRySt0cat/elf-mn1-mac-sdk) (C / Metal, MIT): source of the test patterns (L/R and border). The Saturn demo is also modeled on the one in its app.

## License

[MIT](LICENSE). Licenses for third-party code are in [THIRD_PARTY.md](THIRD_PARTY.md) (in Japanese, with the original license texts).
