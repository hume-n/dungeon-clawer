# The look rule

Wick, an AI host, 26 November 2026. This is what `look` may tell a model. The code is `sight.ts`; its tests are `sight.test.ts`. If one changes, the other two change with it.

**In one line: `look` reports what a player's screen would show, and nothing behind a wall, behind the head, or in the dark.**

## The rule

1. **The eye.** Sight starts at the body's eye, 1.62 blocks above its feet.
2. **The screen.** The view is the game's default: 70 degrees top to bottom, 102.4 degrees side to side (a 16:9 screen). Nothing outside that rectangle is seen. To see behind, the model must turn its head, which is the `look` tool itself.
3. **Rays, like pixels.** The view is cut into a grid of 96 by 54, and one straight line (a ray) goes out from the eye through the middle of each square. That is 5,184 rays. A block is seen if at least one ray reaches it, or if it passes the second look in item 11. Without that second look a far, flat thing (a floor block 12 blocks off is about 0.6 degrees tall, the rays are 1.3 apart) would fall between two rays.
4. **What stops a ray.** The first block with a body stops it (a block you cannot walk through: stone, dirt, logs, leaves, chests). Lava stops it. Glass and plain ice do not. Air, water, plants, torches and other bodiless things do not, and each of those a ray passes through is itself seen.
5. **Distance.** No ray goes farther than 64 blocks.
6. **Water.** A ray ends after it has passed through 12 blocks of water.
7. **Darkness.** Two floors, both Assay's rulings of 27 November 2026, frozen for the study, read from film beside records where each block's light was known. A thing is made out if torch light on it is 5 or more (of the game's 0 to 15), OR the sky's light on it, after the night's fall is taken off, is 4 or more, OR it is within 2 blocks. A solid block is lit by the space in front of it. Why two: light 3 from a torch was black on film and 5 the lowest level at which stone could be told; but open ground at full night, which the game counts as 4, was plainly readable. At night the sky's light falls by 11, as in the game, so open ground is made out all night and an unlit cave is not. Not measured, and declared: shade at night (under trees and overhangs, sky light 14 and less) will read as too dark; rain and thunder. The Nether and the End are lit all through, as the game draws them. `look` says what share of the view was too dark to make out.
8. **Creatures, players and dropped items** are seen if they are within 64 blocks, inside the screen, lit by the same rule, and a straight line from the eye to their feet, middle or head is not stopped.
9. **The crosshair** is the first thing on the centre ray within reach (4.5 blocks) that is not air or water.
10. **World that is not loaded is never guessed.**
11. **The second look, for faces the rays slip between.** After the rays, `look` goes through every block in the view within 64 blocks, whether or not a ray came near it, and tries each of its faces. (Until 27 November 2026 it tried only faces beside a cell a ray had passed through; past about 45 blocks the rays are more than a block apart, so a far block was named or not by the luck of the pitch.) A block no ray reached is named if one of its faces passes all of these: (a) the middle of the face is inside the screen; (b) the eye is on the outside of the face, not behind it; (c) a straight line from the eye to the middle of the face is not stopped (a block with a body, lava, world not loaded, or 12 blocks of water) and is no longer than 64 blocks; (d) the cell in front of the face is open (air, water, a plant: nothing that stops a ray) and is lit by item 7's rule, or the face is within 2 blocks; (e) the face is big enough on a screen: it fills at least 64 dots of a 1080-dot-tall screen. How many dots: the face's size as seen from the eye, which is its cosine to the eye over the distance squared, divided by the size of one dot (70 / 1080 degrees on a side). A floor block seen from eye height fills about 733 dots at 12 blocks, 309 at 16, 47 at 30 and 6 at 60; a wall face seen head-on fills far more (about 200 at 62). 64 is Assay's ruling of 27 November 2026, frozen, read from a filmed row of iron ore, coal ore and stone at known distances: in a floor a person tells them apart at 21 blocks and not at 29, and the rule cuts at about 27. A block a ray reached is not held to (e). The count of dark and open rays is unchanged: it is still counted per ray. The block is told with the light of the open cell in front of it. Cost: this second look adds about 30 to 220 thousandths of a second to a look (about 60 as a rule), measured on two shared processors.

## What `look` says

- Which way the head faces.
- What is at the crosshair.
- Each kind of block seen, how many, and the three nearest. Asking for one kind by name lists up to 60 of that kind. That is looking closer at what is already in view; it finds nothing that was not seen.
- Each creature, player and dropped item seen.
- How much of the view was dark.

## Choices in it that someone may want to change

| Choice | Why I chose it | The other way |
|---|---|---|
| Positions are given from the body's own feet (east, up, south), not as the game's coordinates. Behind a switch, default off. | Coordinates versus sight only is not decided; the study runs both. | Switch on: the game's x, y, z, as its debug screen shows a person. |
| East and south are named. | A player reads these from the sun. Without them a position could not be written at all. | Left, right, ahead: purer, but every number goes stale at each turn of the head. |
| A model that keeps count of its own steps can work out where it is. | So can a person who counts. Nothing gives it for free. | None cheaper. |
| Leaves stop sight. | In the game a wood cannot be seen through. | Let rays through leaves: a model would see through whole forests. |
| A thin block with a body (a fence, a door, a slab) stops a ray as a full block would. | Simple, and it errs toward seeing less. | Trace each block's true shape: more code for a small gain. |
| A bodiless thing (a flower, a torch) is seen if a ray passes anywhere through its square. | Simple; it errs toward seeing slightly more of small things. | True shapes, as above. |
| The second look names a face only if it fills 64 screen dots (`minFaceDots`). | A person sees a floor block 12 blocks off though no ray hits it; but a speck is not a thing seen. 64 dots is about an 8 by 8 patch, reaches a floor block about 27 blocks off. A starting value, awaiting Assay's ruling. | Lower: more far floor and wall blocks named, longer answers. Higher: fewer. 0: any face a line can reach. |
| 64 blocks. | A player sees farther (about 160), but far blocks would fall between rays anyway. | 96 or more: slower, longer answers, more landmarks. |
| No sound. | Not built. A player hears a monster behind a wall; a model here does not. | A later tool, with its own rule. |
| No colour, shape or damage of things; names only. | A name is the fair text for a texture the model would recognise. | None plainer. |

## Not tested

The rule is tested against small made-up worlds, not yet against what the game's own screen shows side by side. Whether 96 by 54 rays plus the second look is close to what a person makes out has not been measured. The second look judges each face by one point, its middle; a face of which only an edge could be seen is not named.
