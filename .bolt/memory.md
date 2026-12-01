# Project memory

## Product intent & audience

- Visual bot-builder studio: flow-canvas editor, node inspector/forms, Telegram chat simulator, deploy pipeline, connections manager, quotas/JSON views.
- Deploy target: Cloudflare (primary deploy button labeled in Persian: “استقرار روی کلودفلر”).
- Audience includes Persian/Farsi speakers (UI contains Persian labels); likely bot developers building Telegram bots visually.

## Brand personality & voice

- Premium, cohesive “dark studio” feel — single product, not a collection of mismatched screens.
- Professional and tool-like; emphasis on clarity of flows, nodes, and chat simulation.

## Visual design & UX direction

- **Theme:** unified dark system across every screen; deep near-black background `#0B0D12`.
- **Borders:** soft white hairlines; subtle separation, not heavy lines.
- **Accent:** single sky-blue accent used for focus glow, active tab underline, primary buttons, user chat bubbles, node connectors.
- **Top bar:** glowing logo mark; tabs with sky underline; brighter primary deploy button.
- **Canvas/Studio:** dark flow canvas with dimmed dot grid; dark node cards with glowing blue connectors and hover-lift; darkened toolbars, template/version popovers, node palette, validation drawer.
- **Forms/Inspector:** unified dark inputs, dropdowns, sliders with sky focus glow; validation/error states use softer red/amber tints.
- **Simulator:** dark Telegram chat bubbles (sky-blue = user); dark metric cards; dark trace/state tables.
- **Deploy/Connections/Quotas:** dark cards, tables, repo lists, buttons; connection status pill and success/error banners follow same color language.
- **Patterns to prefer:** one cohesive theme, glowing accents for interactivity, hairline borders, soft tinted validation colors.
- **Patterns to avoid:** mismatched per-screen themes (old login looked like a different app); harsh pure-red/green validation colors.

## Decisions, constraints & rationale

- Full redesign executed to unify all screens under one premium dark studio theme.
- Login screen previously visually inconsistent — corrected to match app.
- Simulator had a structurally broken section (missing tag + duplicated labels) from earlier edits — repaired during redesign.
- Framework: Vite + React.
- Design must be verified screen-by-screen; not all views were render-tested.

## Open questions & assumptions

- No explicit `.bolt/prompt` global instructions exist yet; design direction is inferred from this redesign pass.
- Persian labels suggest RTL may be needed for some text — unconfirmed whether full RTL layout is required.
- Exact brand color tokens beyond `#0B0D12` and “sky-blue” not yet codified into a formal palette.
- User may report specific screens that still look off after redesign.