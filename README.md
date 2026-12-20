<p align="center"><img src="docs/readme/flag-gb.svg" height="13" alt=""> <b>English</b> &nbsp;·&nbsp; <a href="README.es.md"><img src="docs/readme/flag-py.svg" height="13" alt=""> Español</a></p>

<h1 align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/0-shelfworn-dark.svg"><img src="docs/readme/0-shelfworn-light.svg" width="100%" alt="Shelfworn. Five music files turn, one after another, into five CDs in their cases."></picture></h1>

<p align="center"><b>Your music files, back in their cases.</b><br>Shelfworn shows the music on your PC as CDs in 3D.</p>

<p align="center">Free, for Windows. <a href="https://github.com/icacerescai/shelfworn/releases/latest/download/Shelfworn-Setup.exe"><b>Download it.</b></a></p>

## 1. Take one out

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/1-take-en-dark.svg"><img src="docs/readme/1-take-en-light.svg" width="100%" alt="Cases go by in a pile. One is chosen: it comes close, alone, and is turned to see its spine."></picture>

Each album is a case: the cover is printed on the disc, and the spine says the artist and the title. Go along them, click on one and drag to turn it in your hand.

## 2. Open it and play it

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/2-open-en-dark.svg"><img src="docs/readme/2-open-en-light.svg" width="100%" alt="The case opens like a book: its six tracks on the left, the disc on the right. A click on the second track lights it and the disc turns. The pointer takes the bead on the ring round the disc and moves the song along."></picture>

Click on the case to open it, and on the lid to close it. Choose a track, or click on the disc. While it plays, move the mouse and a ring shows round the disc: drag its bead to go to another moment of the track.

## 3. Read along

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/3-lyrics-en-dark.svg"><img src="docs/readme/3-lyrics-en-light.svg" width="100%" alt="A closed case with the words of the song floating at its left, with nothing behind them. The line that is sung is lit. The case and the words turn together, as one thing."></picture>

Press `L` while a disc plays, and the words appear beside its closed case, with the line that is sung lit. Drag, and the case and the words turn as one. `L` hides them again. With the lid open, they wait until you close it.

The lyrics come only from your own files: written inside the song, or in an `.lrc` file of the same name beside it.

## Six ways to look at your shelf

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/4-views-en-dark.svg"><img src="docs/readme/4-views-en-light.svg" width="100%" alt="The same discs go from one view to another: Cascade, Wave, Shelf, Arc, Crate and Floor."></picture>

Keys `1` to `6`, or the buttons below. Put them in order by artist, album or year.

## Get it

You need Windows 10 or 11, 64 bits. Nothing else: no account, no administrator.

1. [Download the installer](https://github.com/icacerescai/shelfworn/releases/latest/download/Shelfworn-Setup.exe) and open it.
2. **The installer is not signed**, because that costs money every year. So Windows says *“Windows protected your PC”*. Choose **More info**, and then **Run anyway**.
3. It installs by itself, leaves an icon on the desktop and in the Start menu, and opens.
4. It shows the folders where it found music. Tick yours, or choose another one. An external disk or a network folder works too.

**The code is written with AI.** All of it is here, if you prefer to read it first.

To take it away: Windows Settings, Apps, Shelfworn, Uninstall. It asks whether to delete what it knows of your discs as well. Your music stays as it is either way.

## Your files stay yours

- It never changes, moves or renames your music.
- It reports nothing to anybody.
- What it knows of your discs is kept in `%LOCALAPPDATA%\Shelfworn`. The next time it opens at once, and reads only what changed.

**What it looks for on the internet.** If a disc has no track names, year or front cover, it asks [MusicBrainz](https://musicbrainz.org) and the [Cover Art Archive](https://coverartarchive.org). It asks about one disc at a time, and only says the artist, the title and how many tracks there are. It uses the answer only when it is sure which disc it is. It never replaces what you have, and does not write it in your files. You can switch it off in *Music folders*.

## What it plays

| Your files | On the shelf | Sound |
| --- | :-: | --- |
| FLAC (up to 24 bits and 192 kHz), WAV, AIFF | ✓ | ✓ no gap between tracks |
| MP3, M4A/AAC, Ogg Vorbis, Opus | ✓ | ✓ no gap, if the file says how much its encoder added |
| Apple Lossless (ALAC, in .m4a) | ✓ | ✓ without loss |
| A whole disc in one file, with its CUE | ✓ with its tracks | ✓ if the format is played |
| DSD (DSF, DFF), APE, WavPack, TAK, TTA, WMA, Musepack | ✓ | not yet |
| A damaged, empty or protected file | ✓ by its name | no |

A track that cannot play is crossed out, and the open case says why.

<details>
<summary><b>How it knows which disc is which</b></summary>

<br>

The tags of each file say it. Where they are missing, the folders do: `Artist/Album`, `Artist/1999 - Album`, `Artist - Album`, and `CD1` and `CD2` as one disc.

The cover is the picture called `cover`, `folder`, `front` or `album`; or else the one inside the music; or else another picture in the folder.

</details>

## Controls

The buttons come when you move the mouse, click on the background or press a key, and leave by themselves. The button with three lines, at the top right, opens the menu. Everything can be done with the mouse or with the keyboard.

| To | Mouse | Keyboard |
| --- | --- | --- |
| Browse the discs | drag, or the wheel | `←` `→` |
| Take one out, then open it | click | `Enter` |
| Turn the case | drag | `Shift` and the arrows |
| Play or pause | click on the disc, with the lid open | `Space` |
| Show or hide the lyrics, beside the closed case | menu | `L` |
| Back | button | `Esc` |
| See all the keys | menu | `?` |

<details>
<summary><b>All the others</b></summary>

<br>

**Music**

| To | Mouse | Keyboard |
| --- | --- | --- |
| Choose a track | click on its name, inside the lid | `Tab` and `Enter`, with the lid open |
| Next or previous track | menu | `.` and `,` or the media keys |
| Move inside the track | drag the bead on the ring round the disc, or the menu’s bar | `←` `→`, with the lid open: 5 s at a time |
| Volume | menu, or the wheel with the lid open | `↑` `↓` |
| Mute | menu | `M` |
| Move through lyrics without times | wheel | `PgUp` `PgDn` |

**Discs and views**

| To | Mouse | Keyboard |
| --- | --- | --- |
| Change the view | buttons below | `1` to `6` |
| Order by artist, album or year | menu, or click on the view you are in | `S` |
| First or last disc | menu | `Home` `End` |
| Another letter, or other years | click on the letter or the year | `PgUp` `PgDn` |
| Show or hide letters and years | menu | `H` |
| Go to the disc that is playing | menu, or double click on the background | `N` |

**Window**

| To | Mouse | Keyboard |
| --- | --- | --- |
| Zoom | menu, `Ctrl` and the wheel, or pinch | `+` `-` |
| Normal size | menu | `0` or `Esc` |
| Move the picture, zoomed in | `Ctrl` and drag, the middle button or two fingers; in the views, drag too | `Ctrl` and the arrows |
| Full screen | menu | `F` |
| Language: English or Spanish | menu | `?` |

</details>

## If something goes wrong

- **A disk is not connected.** Its discs stay on the shelf and say why they do not play.
- **The music is only in the cloud.** Those files are never opened, because that would download them.
- **The laptop has no graphics card of its own.** It gets a simpler plastic, so that it moves well.
- **Anything else:** choose *Report a problem* in the menu. Your browser opens a page on GitHub with the version, your Windows, your graphics card and how many discs you have already written, for you to read and change. If a track failed, it also says its format and the reason. Nothing is sent until you send it.

## Where it is going

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/5-going-en-dark.svg"><img src="docs/readme/5-going-en-light.svg" width="100%" alt="Today, CDs. Next: looks in the style of PS1 and PS2, cassettes and vinyl. Later: video, books, comics and manga, video games and Android."></picture>

Today it is only music, only as CDs and only on Windows. If you like where it is going, [your support](https://github.com/sponsors/icacerescai) helps it keep moving.

## Look inside

- [Run it and build it](docs/building.md), and how it is made
- [Listen from a telephone](docs/telephone.md), for who runs it from the code
- [Licences](docs/licences.md) of the libraries, the sounds and the rest

<sub>Shelfworn is free software under the [GPL, version 3 or later](LICENSE). The discs, the names and the verses in the drawings are invented. The idea and the composition follow a video by [yi.xiang](https://x.com/yixiang6688/status/2127591909258584370). PS1 and PS2 belong to their owner, who has nothing to do with Shelfworn.</sub>

## Put it back when you finish

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/6-back-en-dark.svg"><img src="docs/readme/6-back-en-light.svg" width="100%" alt="A shelf of spines. The case that plays stands a little out of the row, and goes back to its place when the music stops."></picture>

<p align="center"><b>Or leave it out. It is your shelf.</b></p>
