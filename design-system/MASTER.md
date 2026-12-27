# Taskitser design system

Source of truth for the look of the store and the studio. Read this before changing any UI.

## Idea

A Claude skill is literally a folder: `SKILL.md`, `scripts/`, `assets/`. The store is built around that object.
Every skill is shown as a **file folder** in a real archival color, with its category on the tab and a SKILL.md sheet tucked inside. The home page opens
on a filing drawer of folders. A skill page shows what's actually inside the folder (its file tree), because that's
the most useful thing a buyer can see before paying.

The first visit opens on the entry: one manila folder holding the access request (subscribe, screenshot, name and email).
It covers the shop until the visitor is approved or chooses to look around. Legal pages, purchases and coming-soon pages stay open.

Boldness lives in one place: the folders. Everything around them is quiet, light and precise.

## Color

| Token | Hex | Use |
|---|---|---|
| `desk` | `#ECEEF1` | Page background (cool grey, like a steel cabinet) |
| `paper` | `#FFFFFF` | Surfaces, forms, tables |
| `ink` | `#1B1F3B` | Text, primary buttons (carbon-paper blue-black) |
| `graphite` | `#565C70` | Secondary text (≥ 5.5:1 on desk) |
| `rule` | `#D3D7DE` | Borders, dividers |
| `link` | `#2A4D8F` | Links, focus ring |

Folder stock (per-skill `accent`): pressboard red `#B3402F`, archive blue `#2F5597`, manila `#E7C97E`,
sky `#9CC1E3`, ledger green `#3F7A57`, rose `#D9899C`, slate `#6E7584`. Each defines its own text color so the
tab and folder face always pass 4.5:1.

## Type

- **Funnel Display** (600–800): headlines and folder titles. Tight tracking (-0.02em to -0.035em).
- **Funnel Sans** (400–600): everything else. Body 17px / 1.6, max ~70ch.
- Scale: 13 · 15 · 17 · 20 · 24 · 32 · 44 · 60 · 84.
- Sentence case everywhere. No all-caps labels, no monospace data labels, no accent word in a headline.

## Shape & depth

- Radius by role: folders 4–6px (tabs 8px top corners), buttons and inputs 10px, page panels 14px.
- One shadow: folders get a short, hard paper shadow. Panels are flat with a 1px `rule` border.
- No gradients, glass, glows or grain.

## Motion

- One orchestrated moment: the drawer folders settle into place on page load (640ms, staggered).
- Everything else answers the user:
  - Opening a folder: it grows into the skill page header (view transition named `skill-folder`; contents keep their real size and cross-fade, never stretch).
  - Other page changes cross-fade in 220ms. Catalog filters cross-fade too.
  - Hover or focus on a folder: it lifts 6px and the SKILL.md sheet inside slides up 24px.
  - Buttons rise 1px on hover and press 1px on click. Accordions open with a height transition.
  - A 3px ink bar shows at the top while a page loads (only after 150ms, so fast loads don't flicker).
  - Images fade in once loaded during client navigation.
- Easing: `--ease-settle` (cubic-bezier(.2,.9,.25,1)) for anything that moves.
- `prefers-reduced-motion` disables all of it, including view transitions and smooth scrolling.

## Accessibility floor

Contrast ≥ 4.5:1 for text, visible focus ring (2px `link`, 2px offset), touch targets ≥ 44px,
labels above every field, errors next to the field, SVG icons only (no emoji as icons).
