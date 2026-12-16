# Artwork and sound

Where Hive's bundled images come from. Add a line here when you add one.

| Files | Origin |
| --- | --- |
| [Floe Fox](../apps/web/src/rush/floe/cover.webp) cover, [Vault Tanks](../apps/web/src/rush/vault/) cover and maple grain | Made with OpenAI's image generator from text prompts, with no source images |
| [Midway Magic](../apps/web/src/rush/midway/) cover, scenes and sprite sheets | Made with an AI image generator |
| [Rush League](../apps/web/src/rush/league/) court and field, audience texture and gallery tile | Rush League Prime Time source package. The court, field and tile are captures of its Three.js renderer. The stadium uses the original crowd texture. Images converted to WebP with Sharp. |
| [Tokenwild](../apps/web/src/rush/tokenwild/) building previews and gallery tile | Tokenwild v0.5.0 source package. Building models rendered to a sprite sheet with Three.js and the tile cropped from the game's hub cover. Encoded with Sharp. |
| [Arcade gallery](../apps/web/src/rush/tiles/) | Screenshots of the games themselves |
| [Claude and ChatGPT marks](../apps/web/src/marks/) | Trademarks of Anthropic and OpenAI, used only to show which service an account belongs to. [Sources](../apps/web/src/marks/README.md) |
| Hive logo, bees, [app icon](../apps/mobile/icon.png) and the rest of the game art | Drawn for Hive, mostly in code |

Rush League and Tokenwild synthesize sound with their own Web Audio modules. Other Arcade sounds are synthesized in [sound.ts](../apps/web/src/rush/sound.ts). There are no audio files.
