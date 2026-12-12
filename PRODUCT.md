# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Competitive and casual browser FPS players who want to play tactical matches online with other players or offline against bots. They need to get into a match quickly, configure an operator and loadout, and understand combat and objective state while playing.

## Product Purpose

Strike Force is a 3D browser-based tactical first-person shooter. Success means players can launch a solo bot match or create or join an online match, choose how they want to play, and move through setup, combat, and respawn without losing control of the game.

## Positioning

The confirmed product distinction is that one browser FPS supports both offline bot matches and authoritative Colyseus multiplayer, with configurable private matches and shared combat, map, and loadout systems. No exclusive market or performance claim has been established.

## Operating Context

- Players use a browser-based game with keyboard and mouse controls.
- The main menu supports mode and map selection, operator and loadout setup, settings and controls, offline launch, and online custom-match setup.
- Online play includes private room creation or joining, a lobby, and in-match communication. Offline play supports bot matches.
- During a match, players use the HUD for combat and objective feedback, can open chat in supported custom matches, and can queue weapon changes while dead before respawning.

## Capabilities and Constraints

- The implemented game modes are Team Deathmatch, Free-for-All, and Secure Bomb.
- Players can select maps, game rules, settings, and one of four operator archetypes. The product brief names them Assault, SMG Specialist, Shotgun Breacher, and Sniper; the current UI also uses the role names Vanguard, Breacher, and Marksman for the latter three.
- Loadout choices include a primary weapon, knife and charm, and tactical equipment. Weapon choices can be changed before deployment and queued for respawn.
- Online matches use Colyseus rooms with authoritative match state; offline matches use bots.
- Keyboard and mouse responsiveness are core to play. UI flows must not trap focus or prevent rapid return to gameplay.
- The in-match display must prioritize immediate combat and objective information over nonessential UI.

## Brand Commitments

- Preserve the product name Strike Force.
- The user-provided main-menu reference is a Deadshot-inspired layout. Treat this as a layout reference, not permission to copy protected assets or branding.

## Evidence on Hand

- The repository contains the running game UI, gameplay systems, maps, server implementation, and tests.
- `README.md` documents the current modes, operators, controls, maps, and multiplayer features.
- No customer testimonials, usage metrics, pricing, licensing claims, or external endorsements are established. Do not invent them.

## Product Principles

- Support both solo practice against bots and online play in the same game.
- Make match setup and return to combat direct and responsive.
- Keep combat and objective feedback useful without interrupting play.
- Preserve player choice across modes, maps, operators, and loadouts.

## Accessibility & Inclusion

Keyboard-driven interaction is fundamental. Preserve responsive keyboard and mouse controls, visible focus treatment, and avoid focus traps when menus, settings, or chat are open.
