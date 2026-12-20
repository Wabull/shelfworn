# Shelfworn

*A physical media launcher.*

Shelfworn shows the music on your PC as CDs in 3D. Browse them, pick one, turn the case, open it and play the disc. It never changes your files. Only music for now, and only Windows.

## Install it

You need Windows 10 or 11, 64 bits. Nothing else: no account, no administrator.

1. Download [`Shelfworn-Setup.exe`](https://github.com/icacerescai/shelfworn/releases/latest/download/Shelfworn-Setup.exe).
2. Open it. Shelfworn is not signed, which costs money every year, so Windows says **“Windows protected your PC”**. Choose **More info**, and then **Run anyway**.
3. It installs by itself, leaves an icon on the desktop and in the Start menu, and opens.
4. It shows the folders where it found music. Tick yours, or choose another one. An external disk or a network folder works too.

To take it away: Windows Settings, Apps, Shelfworn, Uninstall. It asks whether to delete what it knows of your discs as well. Your music stays as it is either way.

## Use it

The controls come when you move the mouse, click on the background or press a key, and leave by themselves. The button with three lines, at the top right, opens the menu. Everything can be done with the mouse or with the keyboard.

| To | Mouse | Keyboard |
| --- | --- | --- |
| Change the view | buttons below | `1` to `6` |
| Browse the discs | drag, or the wheel | `←` `→` |
| First or last disc | menu | `Home` `End` |
| Take a disc out | click | `Enter` |
| Turn the case | drag | `Shift` and the arrows |
| Open and close the lid | click on the case or the lid | `Enter` |
| Choose a track | click on its name, inside the lid | `Tab` and `Enter`, with the lid open |
| Play or pause | click on the disc, with the lid open | `Space` |
| Move inside the track | drag the ring round the disc, with the lid open, or the menu’s bar | 5 s at a time: `←` `→`, with the lid open |
| Next or previous track | menu | `,` and `.`, or the media keys |
| Volume, mute | menu, or the wheel with the lid open | `↑` `↓`, `M` |
| Zoom in, normal size | menu, `Ctrl` and the wheel, or pinch | `+` `-`, `0` or `Esc` |
| Move the picture, zoomed in | `Ctrl` and drag, the middle button or two fingers; in the views, drag too | `Ctrl` and the arrows |
| Change the order: artist, album or year | menu, or click on the view you are in | `S` |
| Show or hide letters and years | menu | `H` |
| Go to another letter or other years | click on the letter or the year | `PgUp` `PgDn` |
| Go to the disc that is playing | menu, or double click on the background | `N` |
| Lyrics of what is playing, when its file has them | menu; those without times move with the wheel | `L`; `PgUp` `PgDn` |
| Back | button | `Esc` |
| Full screen | menu | `F` |
| See the keys, choose the language (English or Spanish) | menu | `?` |

Lyrics come only from your own files: written inside the song, or in an `.lrc` file of the same name beside it. Nothing is looked for on the internet.

A laptop without a graphics card of its own gets a simpler plastic, so that it moves well.

## Your music

| Format | Shown | Played |
| --- | --- | --- |
| FLAC (up to 24 bits and 192 kHz), WAV, AIFF | yes | yes, with no gap between tracks |
| MP3, M4A/AAC, Ogg Vorbis, Opus | yes | yes, with no gap if the file says how much its encoder added |
| A whole disc in one file with its CUE | yes, with its tracks | yes, if the format is played |
| Apple Lossless (ALAC, in .m4a) | yes | yes, without loss |
| DSD (DSF and DFF), APE, WavPack, TAK, TTA, WMA, Musepack | yes | not yet: the track is crossed out, and the open case says why |
| A damaged, empty or protected file | yes, by its name | no: the same |

**Which disc is which.** The tags of each file say it. Where they are missing, the folders do: `Artist/Album`, `Artist/1999 - Album`, `Artist - Album`, and `CD1` and `CD2` as one disc. The cover is the picture called `cover`, `folder`, `front` or `album`; or else the one inside the music; or else another picture in the folder.

**What is still missing** is looked for on the internet: the names of the tracks, the year and the front cover, on [MusicBrainz](https://musicbrainz.org) and the [Cover Art Archive](https://coverartarchive.org). It asks about one disc at a time, and only says the artist, the title and how many tracks there are. It is used only when it is sure which disc it is, it never replaces what you have, and it is not written in your files. You can switch it off in *Music folders*.

**A disk that is not connected** loses nothing: its discs stay there and say why they do not play. Files that are only in the cloud are never opened, because that would download them.

What Shelfworn knows is kept in `%LOCALAPPDATA%\Shelfworn`, so the next time it opens at once and reads only what changed. It reports nothing to anybody.

## If something goes wrong

Choose *Report a problem* in the menu. Your browser opens a page on GitHub with the version, your Windows, your graphics card and how many discs you have already written, for you to read and change. Nothing is sent until you send it.

---

# For whoever wants to look inside

## Run it from here

It needs Node 24, and Chrome or Edge.

```
npm install
npm start          # the server and a window of the browser
npm run app        # the program, as it is installed
npm run installer  # dist/Shelfworn-Setup.exe
```

`npm run shortcut` makes a shortcut in this folder that does what `npm start` does. With `?n=20` in the address, twenty discs by different artists. The sound can come out of AIMP, through [B-Side](https://github.com/icacerescai/b-side), with `{ "output": "aimp" }` in a `config.json` in this folder.

## From a telephone

Only for who runs it from here; the installed program does not do it. The PC can let a telephone see the collection and listen to it from outside. It comes switched off. It is switched on in `config.json`, with the exact name it will come by, in small letters:

```
{ "outside": "the-pc.example.ts.net" }
```

The server stays on 127.0.0.1. Something has to bring the telephone here over HTTPS and keep that name, such as `tailscale serve --bg 47801`. **Port 47801 is the one to share**: it only lets look and listen. Port 47800 is this PC’s own, and whoever reaches it can change the folders; do not share it. It refuses whoever a proxy such as `tailscale serve` brings, but it cannot tell when something passes the connection on without saying so. `npm run serve` leaves it running with no window.

## How it is made

- `blender/case.py` models the case and the disc and writes `public/models/case.glb` (`npm run model`, with Blender).
- `src/views/` has a view in each file, and `index.js` puts them in order. `src/layouts.js` takes the cases from one to another.
- `src/shaders.js` has the materials. `src/stage.js` draws the cases from the farthest to the nearest, so that each is seen through the next.
- `src/glass.js` is the glass of the controls. It is smoked glass that darkens only what is inside its shape, and the letters have a thin shadow, so they can be read over any cover. The discs never change. `src/hud.js` says when they come and go.
- `src/art.js` paints the disc and the worn spine out of the cover.
- `src/words.js` has all the texts, in English and in Spanish.
- `src/players/` has the two ways for the sound to come out. `src/sounds/` can open each format.
- `server/library/` reads the folders, works out the discs and keeps the index. `online.mjs` is the only file that goes out to the internet.
- `server/` serves the page and the music on 127.0.0.1.
- `desktop/` is the program: a window with no access to the PC but through the server.

- `src/layers.js` is the copy of what is behind, shared by the cases that do not touch. `src/waking.js` makes the first pictures of a movement lighter, while the card wakes up.
- `src/quality.js` chooses how sharp it is. The 3D picture is drawn with the pixels of 1920x1080 at most; on a larger screen `STRETCH`, in `src/shaders.js`, stretches it along its edges.

`npm run check` runs types, style and tests. The files in `tools/` use the app as a person would, in a hidden browser and without sound, and each says at its top what it looks at. `tools/install.ps1` does the same with the installer, on a Windows where it never was; GitHub runs it for each version. What they leave in `shots/` and `stages/` is ignored by git, because it can show covers.

`npm audit --omit=dev` has to find nothing: that is what the program is made of. Among the tools that make it, what is left is moderate and has no repair that electron-builder 26 accepts: `glob` and `minimatch` can be slow, or miss, with a pattern made to harm them, and here the only patterns are those of `electron-builder.yml`. Their repair is in the trial versions of electron-builder 27. `overrides` in `package.json` brings `tar` and `semver` up to date before electron-builder does; they can go then too.

## Licence

Shelfworn is free software, under the [GPL, version 3 or later](LICENSE) (`GPL-3.0-or-later`).

## Libraries and resources

| What | Licence | What for |
| --- | --- | --- |
| [three.js](https://github.com/mrdoob/three.js) | MIT | WebGL, the only library of the page |
| [FidelityFX Super Resolution 1](https://github.com/GPUOpen-Effects/FidelityFX-FSR), its idea to stretch | [MIT](licenses/fsr1.txt) | the picture on screens larger than 1080p |
| [Schibsted Grotesk](https://github.com/schibsted/schibsted-grotesk), with fewer characters | [SIL Open Font License 1.1](public/font/OFL.txt) | the letters of the controls |
| The recordings in the signature, in `public/brand/` | CC0 1.0, from [Freesound](https://freesound.org): [388453](https://freesound.org/s/388453/), [403569](https://freesound.org/s/403569/), [551727](https://freesound.org/s/551727/), [551663](https://freesound.org/s/551663/), [504148](https://freesound.org/s/504148/), [535552](https://freesound.org/s/535552/), [504512](https://freesound.org/s/504512/), [456281](https://freesound.org/s/456281/) | the sound when it opens, and what each gesture is heard as |
| [B-Side](https://github.com/icacerescai/b-side), its tag reader and its rules to work out the discs | [MIT](server/library/LICENSE) | reading the collection |
| [Apple Lossless](https://github.com/macosforge/alac), what Apple published of the format | [Apache-2.0](licenses/alac.txt) | playing it, written again in JavaScript |
| [sharp](https://github.com/lovell/sharp), with [libvips](https://github.com/libvips/libvips) | Apache-2.0, LGPL-3.0-or-later | smaller covers for the telephone; not in the installer |
| [Electron](https://github.com/electron/electron), with Chromium and Node inside | MIT, and the ones in its `LICENSES.chromium.html` | the program’s window |
| [electron-builder](https://github.com/electron-userland/electron-builder), with [NSIS](https://nsis.sourceforge.io) | MIT, zlib | making the installer |
| [puppeteer-core](https://github.com/puppeteer/puppeteer) | Apache-2.0 | the tools; not in the installer |
| [TypeScript](https://github.com/microsoft/TypeScript) | Apache-2.0 | types |
| [ESLint](https://github.com/eslint/eslint), globals, @types | MIT | style |
| [Blender](https://www.blender.org) | GPL (the program, not what it makes) | making the model |

The model, the materials, the lights and the worn textures are its own, made by code. The letters on the spines are fonts Windows already has, and are not distributed. The idea and the composition follow a video by [yi.xiang](https://x.com/yixiang6688/status/2127591909258584370); no picture nor file of theirs was used. The names that are looked for come from MusicBrainz (CC0). The covers belong to their owners: they are brought to each person’s PC, and none is in here nor in the installer.
