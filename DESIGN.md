---
name: Strike Force
description: A disciplined dark tactical interface over a live 3D combat viewport.
colors:
  signal-amber: "#f59e0b"
  signal-cyan: "#38bdf8"
  objective-green: "#10b981"
  danger-red: "#ef4444"
  neutral-background: "#0b0e13"
  neutral-header: "#070b11"
  neutral-surface: "#0b1017"
  neutral-raised: "#0e131b"
  neutral-text: "#f1f5f9"
  neutral-white: "#ffffff"
  neutral-muted: "#94a3b8"
  neutral-border: "rgba(255,255,255,0.12)"
typography:
  display:
    fontFamily: "Chakra Petch, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: "1.75rem"
  body:
    fontFamily: "Plus Jakarta Sans, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
  label:
    fontFamily: "JetBrains Mono, monospace"
    fontSize: "0.625rem"
    fontWeight: 600
    letterSpacing: "0.1em"
spacing:
  compact: "8px"
  base: "16px"
  generous: "24px"
components:
  button-primary:
    backgroundColor: "{colors.signal-amber}"
    textColor: "{colors.neutral-background}"
    padding: "6px 14px"
  button-secondary:
    backgroundColor: "rgba(255,255,255,0.05)"
    textColor: "{colors.neutral-text}"
    padding: "10px 16px"
  menu-panel:
    backgroundColor: "rgba(11,16,23,0.92)"
    textColor: "{colors.neutral-text}"
    padding: "14px"
  navigation-active:
    textColor: "{colors.signal-amber}"
    padding: "0 16px"
  operator-option-selected:
    backgroundColor: "rgba(245,158,11,0.14)"
    textColor: "{colors.neutral-text}"
    padding: "8px 10px"
  hud-status-tag:
    backgroundColor: "rgba(2,6,23,0.92)"
    textColor: "{colors.signal-amber}"
    padding: "2px 6px"
---

# Design System: Strike Force

## Overview

**Creative North Star: "The Tactical Command Deck"** — a descriptive shorthand inferred from the approved product brief and existing menu composition, not a new brand claim.

The interface sits over a full-screen 3D game world. In setup and loadout flows, use disciplined, high-contrast panels that help players make a choice while keeping the operator and environment visible. The Deadshot-inspired reference is about menu hierarchy and composition; keep the product's own name, assets, and visual details.

During play, the interface changes register: keep the HUD peripheral, sparse, and legible at a glance. Combat and objective state earn emphasis; menus and loadout panels may be denser, but they must not turn the live HUD into a stack of cards. The approved visual direction rejects decorative SaaS cards, generic gradients, clutter, and noisy animation.

**Key Characteristics:**
- Full-screen 3D viewport remains the visual anchor.
- Amber marks primary action and selection; other accents carry state meaning.
- Menu panels are dense and deliberate; the in-match HUD is peripheral and restrained.
- Square geometry, fine borders, compact technical labels, and clear focus states.

## Colors

The palette pairs near-black blue-gray surfaces and cool white text with a controlled amber action color; cyan, green, and red are reserved for distinct informational or gameplay states.

### Primary
- **Signal Amber** (#f59e0b): Primary actions, active navigation, selected options, and the strongest non-combat emphasis.

### Secondary
- **Targeting Cyan** (#38bdf8): Tactical-equipment and informational states. Keep it subordinate to primary amber.

### Tertiary
- **Objective Green** (#10b981): Objective and positive tactical feedback.
- **Threat Red** (#ef4444): Damage, danger, and hostile or warning feedback.

### Neutral
- **Night Field** (#0b0e13): Global page and viewport backing.
- **Command Header** (#070b11): Top navigation and deepest header surfaces.
- **Panel Graphite** (#0b1017): Dense menu panels over the scene.
- **Raised Slate** (#0e131b): Raised or modal surfaces.
- **Cold White** (#f1f5f9) and **White** (#ffffff): Main readable text and high-priority headings.
- **Muted Steel** (#94a3b8): Secondary labels, supporting copy, and non-active metadata.
- **Fine Divider** (rgba(255,255,255,0.12)): Quiet panel and navigation borders.

**The Signal-Meaning Rule.** Amber is for action and selection. Cyan, green, and red identify informational, objective, and danger states; do not use them as interchangeable decoration.

## Typography

**Display Font:** Chakra Petch (with sans-serif fallback)  
**Body Font:** Plus Jakarta Sans (with sans-serif fallback)  
**Label/Mono Font:** JetBrains Mono (with monospace fallback)

The display face gives headings a compact, technical silhouette. Body copy uses a neutral sans for comfortable reading, while the mono face keeps values, controls, and status labels aligned and scannable.

### Hierarchy
- **Display** (700, commonly 20px / 28px): Menu titles, section headings, and primary action labels.
- **Headline** (700, commonly 24px / 32px): Major menu and modal headings.
- **Title** (600–700, commonly 14–18px): Panel titles, operator names, and key values.
- **Body** (400–600, commonly 12–14px): Instructions, descriptions, and secondary interface copy.
- **Label** (500–700, commonly 9–11px, tracked and often uppercase): Controls, categories, counters, and compact status.

## Layout

The Babylon.js canvas fills the viewport; React UI layers above it. Menu views use a compact top navigation and responsive panels around an open central view of the operator or map. At smaller widths, panels stack and navigation can scroll horizontally; map choices collapse from a two-column layout to one column.

Use the existing utility spacing rhythm: 8px for compact gaps, 16px for standard separation, and 24px for larger panel or page padding. Keep information grouped by task, with clear section dividers rather than extra decorative containers.

The HUD is anchored to screen edges around the crosshair and live action. Keep its root non-interactive by default; only controls that need input should receive pointer interaction. Center-screen emphasis is reserved for intentional game feedback such as hit markers, scoped aiming, or objective events.

## Elevation & Depth

Depth comes primarily from tonal layering: translucent dark panels over the 3D scene, restrained borders, and selective black shadows. Shadows separate a small number of active or floating elements; they are not a general card treatment. Use a dark viewport veil only where needed to keep menu text legible over the live scene, never as a decorative page gradient.

## Shapes

The interface uses disciplined, mostly square-edged panels and controls with thin borders. Selected states change border and fill color instead of adding rounded pills or ornamental outlines. Small circles and arcs belong to game-specific marks such as reticles and indicators, not general UI containers.

## Components

### Buttons
- **Character:** Direct, compact, and visibly actionable.
- **Primary:** Amber fill with near-black text; reserve for the action that advances the current task.
- **Secondary:** Dark or translucent fill with a fine neutral border; use for alternate actions.
- **Hover / Focus:** Raise contrast on hover. Keep a clearly visible amber `focus-visible` ring; do not remove keyboard focus indication.

### Chips
- **Style:** Compact, square-edged labels with a subtle border and dark backing.
- **State:** Selected choices use an amber border/fill. Use cyan or other status colors only where the choice represents that semantic state.

### Cards / Containers
- **Character:** Functional grouping, not a decorative card system.
- **Background:** Translucent graphite over the viewport, with fine borders and compact padding.
- **Shadow:** Use sparingly for a raised modal or floating element; prefer tonal contrast for ordinary panels.

### Inputs / Fields
- **Style:** Dark backing, square corners, and a subtle neutral border.
- **Focus:** Change the border to amber and retain a visible keyboard focus treatment.
- **Content:** Keep editable callsigns and settings easy to scan; preserve native keyboard behavior.

### Navigation
- **Style:** A compact top bar with small display labels and icon support.
- **State:** Active items use amber text and a short underline; inactive items remain muted and gain contrast on hover.
- **Responsive:** Preserve horizontal access at narrow widths rather than wrapping the navigation into unrelated rows.

### Signature Component: Peripheral Combat HUD

Keep the game view and aim point unobstructed. Place persistent readouts at the edges, use compact mono labels, and bring objective, damage, or kill feedback into stronger focus only when the game state requires it. The HUD's root layer should not intercept pointer input.

### Signature Component: Live-Viewport Menu

Menu and loadout content uses a controlled dark veil and concise side panels while leaving the operator or map visible as the central subject. Denser controls belong in these explicit setup states, not in the always-on combat layer.

## Do's and Don'ts

### Do:
- **Do** keep the 3D scene visible behind setup and map-selection views.
- **Do** reserve amber for primary actions and selected states.
- **Do** use cyan, green, and red only for their established informational, objective, and danger meanings.
- **Do** keep HUD information peripheral, glanceable, and pointer-transparent unless it is an active control.
- **Do** preserve visible keyboard focus and the existing compact typography hierarchy.

### Don't:
- **Don't** add decorative SaaS-style cards or generic gradients.
- **Don't** let the in-match HUD inherit the density of menu or loadout overlays.
- **Don't** add noisy, continuous animation to informational UI; respect reduced-motion preferences.
- **Don't** use accent colors decoratively or weaken contrast for tactical readouts.
