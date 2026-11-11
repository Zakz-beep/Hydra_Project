# Supercharts UI verification

Scope: Supercharts landing, layout dialogs/actions, GP navigation, and the added per-layout storage integration. Existing Chart Studio tools and research engines were not redesigned. Date: 3 October 2026. Mode: antislop During, selected by the user for this session.

Direction: the user's Supercharts screenshot. Design Read and one-line reasons for palette, typography, spacing, cards, illustrations, icons and motion are recorded in [implementation.md](../implementation.md). ENERGY 1 / RHYTHM 2 / MOTION 1.

## Execution evidence

- `node --test tests/terminal-commands.test.cjs tests/supercharts.test.cjs`: 13 passing tests, including old GP aliases, new Supercharts aliases, ticker semantics, legacy storage preservation and canonical provider symbols.
- `node node_modules/typescript/bin/tsc --noEmit`: passed.
- `node node_modules/next/dist/bin/next build`: passed; `/supercharts` and `/supercharts/workspace` generated successfully. The initial build reported the existing stale Browserslist database warning.
- `node tests/terminal-controller.browser.cjs`: passed in installed Chrome, checking GP landing, deferred chart requests, branching browser history, reload, pins, keyboard, directory, refresh and 320/390/768/1440px layouts.
- `node tests/supercharts.browser.cjs`: click-through in installed Chrome; screenshots in ignored `.ua/supercharts/`. Market bars/search use deterministic test fixtures. Screenshot layouts are created only in the isolated test browser, not installed as user content.
- Text contrast computed with the WCAG relative-luminance formula: minimum tested text ratio 5.17:1; delete-button text 5.51:1; control edges 3.25:1 or above; focus indicator 7.69:1. Decorative tile artwork is excluded from text contrast because it is `aria-hidden` and carries no data.
- Screenshots inspected: desktop 1366px, mobile 390px, mobile dialog. Overflow checks cover 320, 390, 600, 768, 1024 and 1440px, plus 200% CSS zoom emulation.

Browser checks use mocked data and intentional HTTP 503 responses for research modules. They verify UI behavior and source-preserving routing, not provider availability or real market prices. Mobile viewport and zoom checks are automated emulation; a physical phone/on-screen keyboard was not tested.

## Recorded click-through

| Control | Result |
| --- | --- |
| GP / Supercharts menu and aliases | Opens landing for commanded ticker; no candle requests until a layout opens. |
| Create new layout | Opens native dialog; Enter activates; whitespace-only names show validation; creation opens its own chart snapshot. |
| Dialog Cancel, Close, Escape | Close dialog and restore focus; canceling delete preserves layout. |
| Layout card and workspace Back link | Opens correct instrument/name; returns to list; browser Back and reload restore pages. |
| Chart symbol picker | Changed SPY/NVDA in the selected snapshot; previous global workspace remained untouched. |
| Import workspace | Imported into selected snapshot; backup uses selected layout's key; old global snapshot remained untouched. |
| Hyperliquid search/reopen | Alias resolves to `xyz:TSLA`; reopening retains canonical venue symbol and source. |
| Favorite | Toggles `aria-pressed`; persists across reload. |
| Search / Clear | Filters names/tickers; unmatched query announces zero results; Clear restores list. |
| Sort menu / Name / Favorites only / Escape | Changes sorting and visible cards; Escape closes menu and focuses summary. |
| Rename | Updates displayed name and saved chart name. |
| Duplicate | Creates separate ID and snapshot; copy can be deleted without affecting original. |
| Delete | Confirmation deletes selected layout; cancel preserves it. |
| Screeners / Heatmaps | Clearly labeled UI previews; open explanation; Close / Got it dismiss it. |
| Calendars / News Flow | Navigate to Macro Research. |
| Portfolio & Risk | Navigates to Risk. |
| Options Research | Navigates to The Greeks. |
| Volatility | Navigates to Vol Engine. |
| Market Correlation | Navigates to DCC. |
| Standalone Dashboard link | Returns to GP in the main controller. |
| Missing layout / corrupt index | Show explanatory error; saved chart bodies are preserved. |

## Antislop delivery gate

Each PASS below applies to the scope stated at the top, with evidence from the implementation, click-through and screenshots above.

| Item | Status | Evidence |
| --- | --- | --- |
| R-02, em dashes in new copy | PASS | New product copy and metadata use periods, colons or pipes. Existing documentation is preserved. |
| R-03, mobile and tap targets | PASS | Responsive screenshot and overflow checks; new icon targets and menu/form actions are at least 44px. |
| R-17, sourced numbers | PASS | Layout counts/tickers/dates come from local storage; no invented market statistics. |
| R-18, testimonials | PASS | No testimonial content. |
| R-23, authorized assets/navigation | PASS | Layout comes from supplied reference; text-only product identity; no invented avatar/logo. |
| R-24, destinations | PASS | Every research link reaches an existing renderer; unbuilt tools display UI preview and an explanation. |
| R-25, contrast | PASS | Computed text ratios exceed 4.5:1; control/focus pairs exceed 3:1. |
| R-26, functional controls | PASS | Every new button, link, menu, checkbox and form has recorded behavior above. |
| R-27, states | PASS | Visible loading, first-layout empty message, zero search results, corrupt/missing storage errors. |
| R-28, FAQ | PASS | No template FAQ. |
| R-32, keyboard/focus | PASS | Native controls, focus-visible CSS, Enter/Escape checks, dialog focus restoration. |
| R-33, source editing | PASS | Changes written directly in source with patches; no source-rewriting scripts. |
| R-34, themes | PASS | New landing has the requested fixed dark theme; no new theme toggle. Existing chart theme behavior preserved. |
| R-35, runtime/build/click-through | PASS | TypeScript, production build and two Chrome browser scripts passed; no page runtime errors in tested flow. |
| R-36, factual claims | PASS | No customer, compliance, security, speed or trading-profit claims. |
| R-37, direction | PASS | Supplied screenshot is the explicit direction; dials declared before continued implementation. |
| R-38, honest content | PASS | Saved layouts are real local records; unbuilt screener/heatmap are visibly labeled previews; decorative artwork contains no quotes. |
| R-01, gradient purpose | PASS | Reference's narrow section separator differentiates saved layouts from research shortcuts; written reason in implementation. |
| R-04, icon relevance | PASS | Calendar/news/portfolio/chart/globe map to destinations; star marks favorite, not an AI feature. |
| R-06, typography | PASS | Sans for landing readability; mono limited to ticker metadata; written rationale. |
| R-07, background patterns | PASS | No page-wide blueprint/grid; tile-only decorations explain each category and are hidden from assistive technology. |
| R-08, arrows | PASS | Arrows indicate navigation; form/layout-management actions do not use decorative arrows. |
| R-09, badges | PASS | No marketing badge; UI preview is plain factual text. |
| R-10, glass | PASS | Blur limited to dialog backdrop. Main surfaces remain solid. |
| R-12, shadows | PASS | Popover/dialog separation and the supplied tile icon treatment; layout cards remain flat. |
| R-13, glow | PASS | Glow limited to the single section separator. |
| R-14, card hierarchy | PASS | Compact saved layouts and larger research tiles have different roles; equal shortcut sizes represent equal navigation hierarchy. |
| R-19, motion | PASS | Only hover feedback; reduced-motion disables translation; no endless animations. |
| R-22, illustrations | PASS | Tile art depicts symbols, heatmap blocks, calendar cells, headlines, portfolio rings, curves and global research. |
| R-05, structure | PASS | User-requested layout browser above shortcut collection; no generic marketing hero/footer/testimonial template. |
| R-11, radius | PASS | Search capsule, 12px layout cards, 16px tiles, compact menu/form controls. |
| R-15, action copy | PASS | Create layout, Save name, Rename, Duplicate and Delete name actual actions. |
| R-16, buzzwords | PASS | No AI marketing claims. |
| R-20, identity | PASS | Reference-specific monochrome layout browser with separate research art and terminal instrument integration. |
| R-21, dark theme | PASS | Explicit screenshot and existing chart/research workspace provide the reason. |
| R-29, palette | PASS | Neutral surfaces/text; limited separator accent and functional state colors. |
| R-30, reference use | PASS | Similarity to Supercharts is expressly requested by the user; VRP content/navigation remains its own. |
| R-31, reasons | PASS | Major decisions each have a written one-line purpose in implementation.md. |
| Dials explicit | PASS | ENERGY 1 / RHYTHM 2 / MOTION 1 stated in commentary and implementation. |
| Dials consistent | PASS | Quiet colors/motion; compact layout section contrasts with larger research tiles. |
| Focal point | PASS | Create/open chart layouts leads the page; tools are secondary. |
| Structural whitespace | PASS | Gap/separator distinguishes two tasks; mobile padding reduces without collapsing hierarchy. |
| Deliberate accent | PASS | One separator treatment; functional favorite/focus colors only. |
| Identity motif | PASS | Monochrome chart-layout browser plus category artwork from explicit reference. |
| Design Read | PASS | Declared before the antislop During implementation resumed. |
| C-1, intention | PASS | Visual reasons written for every major choice. |
| C-2, completeness | PASS | All new controls exercised; unbuilt tool state explicit. |
| C-3, content | PASS | Each section supports finding a layout or opening a real research workspace. |
| C-4, resilience | PASS | Empty/error/mobile/keyboard/reload/zoom and isolated snapshot checks passed. |
| C-5, evidence | PASS | No fabricated claims; test-only fixtures explicitly identified above. |

The first stage is UI and local layout management. Screener/heatmap data, account/cloud sync and multi-chart layouts remain outside this stage.
