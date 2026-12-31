# Accessibility

Accessibility is a property of the rendered HTML and CSS. This file records the posture that changes are checked against.

## Document structure

- `<html lang="en-US">` declares the document language for screen readers and translation services. Set in [`src/layouts/BaseLayout.astro`](../src/layouts/BaseLayout.astro).
- Every route renders a single `<main id="main">`. The skip link and analytics tools assume exactly one main landmark per page.
- Headings descend from one `<h1>` without skipping a level ([SEO, heading hierarchy](./SEO.md#heading-hierarchy)).

## Skip link

A skip link to `#main` is the first focusable element on every page (WCAG 2.4.1, Bypass Blocks). It sits off-screen until focused and takes no layout space.

## Landmarks and ARIA

- Primary navigation: `<nav aria-label="Primary">` in [`src/components/Header.astro`](../src/components/Header.astro).
- Mobile navigation: `<nav aria-label="Mobile">` is a `popover`, so the browser closes it on Escape or an outside click, reports the toggle's expanded state, and returns focus to the toggle. A popover does not trap focus; its backdrop covers the page behind it ([Architecture, header and menu](./Architecture.md#header-and-menu)).
- Active nav item: `aria-current="page"` on the matching link.
- Contact form: the submit-result region is an `<output>`, whose implicit `status` role is a polite live region, so screen readers announce success or failure without stealing focus.
- Decorative SVGs (social icons, defs sheet): `aria-hidden="true"`. Each social *link* declares its destination via `aria-label`, since the icon itself carries no accessible name.

## Image alt text

A cover's alt text is its writeup's `cover_alt`, with the title as the fallback ([SEO, cover alt text](./SEO.md#cover-alt-text)).

Body images use the alt text from the markdown source. The `|width` and `|nozoom` modifiers ([`src/lib/image-directives.ts`](../src/lib/image-directives.ts)) change layout only; the alt text before them is kept verbatim in the rendered `<img>`.

An image may use `alt=""` only when it is decorative or its figure caption says everything the image shows; the attribute is never omitted (`mise run built:html` fails on a missing one). No image on the site uses it.

## Focus management

Every interactive element keeps a visible focus indicator. Only two rules replace the browser's ring: the contact form's fields draw their own border and glow, and the lightbox `<dialog>` leaves it to its controls. A keyboard user sees the same emphasis a pointer gets on hover, and a click leaves none behind.

## User preferences

- **Reduced motion.** Under `prefers-reduced-motion: reduce` every animation and transition collapses, and no component can override it.
- **Forced colors.** Under `forced-colors: active` controls, cards and navigation keep visible borders, focus draws a system-colored outline, and backdrop blur is off. Playwright checks the contact form's focus and borders under Chromium's emulation.

## Keyboard navigation

Verified flows:

- Skip link → main content.
- Primary nav links → reachable in DOM order.
- Mobile nav toggle → opens the popover; Escape closes it; focus returns to the toggle.
- Contact form → submit triggers via Enter; status region announces result to screen readers.
- Tag pills on writeup footers → focusable, declare destination via link text.
- Mobile nav links → close the popover on activation so focus continues into the destination page.
- Theme control in the footer → each segment is a real `<button>`, reachable by tab and activated by Enter or Space.

Nothing on the site requires a pointer to operate.

## Color theme

The site renders in light or dark from one set of dual-valued tokens in [`src/styles/tokens.css`](../src/styles/tokens.css). Auto, which follows the operating system, is the default and needs no JavaScript.

The control in the footer ([`src/components/ThemeToggle.astro`](../src/components/ThemeToggle.astro)) offers Auto, Light, and Dark, so an explicit choice can be released back to the system:

- It is a `role="group"` of three buttons, each carrying `aria-label` and `aria-pressed`. Segments are 28x24 CSS px, above the WCAG 2.2 target-size minimum (2.5.8).
- An inline script in the head applies a stored choice before first paint, so an overridden theme never flashes the system's first. `<meta name="color-scheme">` stands beside it, since until the stylesheet loads the browser would otherwise paint a white canvas on a dark-mode system.
- With JavaScript off, the control does not render, because it could not do anything. Auto is unaffected.
- The browser toolbar takes the page background of the active theme through a light and a dark `theme-color`. The head script re-points them, since browsers sample `theme-color` while parsing the head. Safari on macOS samples it once per load, so its tint corrects on the next navigation after a change.
- The code-block and terminal palette stays dark in both themes, like a real terminal.

## Color contrast

Body text and primary surfaces target WCAG 2.1 AA (4.5:1 for normal text, 3:1 for large text) **in both themes**.

The [axe sweep](../tests/playwright/a11y.single.spec.ts) renders the key page archetypes once in the light scheme and once in the dark, and axe's `color-contrast` rule measures each text node against the background it renders on, so a token change, a new component, or an opacity that drops a pair under AA fails `mise run browser:e2e`. The code-block and terminal palette is measured the same way in both.

## What's intentionally not done

- **No accessibility statement page.** This is a personal portfolio; this file is the statement.
- **No separate high-contrast theme.** Light and dark both clear AA on every measured pair, so a third palette would add a surface to maintain without adding headroom. Forced colors serves users who need system-level contrast.
- **No per-theme imagery.** Writeup screenshots keep their original light or dark chrome in both themes. Swapping them would mean two of every image.
- **No font-size scaler.** Browsers handle zoom and reflow; the layout is responsive down to 320px without horizontal scroll.

## Validation

Two layers run on every change:

- `mise run built:html` holds every built page to its structure: one `h1` and no skipped level, unique ids, `alt` on every image, no unprocessed `::directive` text.
- `mise run browser:e2e` runs an axe-core WCAG A/AA sweep over the key page archetypes ([`a11y.single.spec.ts`](../tests/playwright/a11y.single.spec.ts)) and the functional and layout checks in Chromium, Firefox, and WebKit, on desktop and mobile projects.

By hand, before a large layout or interaction change ships:

- Tab through the home page, a portfolio article, the portfolio listing, and the contact form. Focus is visible at every stop and reaches the header links, the mobile menu, the project cards, the footer's social links, and the form.
- The VoiceOver rotor lists one page `h1`, then article or section headings in a coherent order.

## Related docs

- [`docs/SEO.md`](./SEO.md): heading hierarchy and image alt strategy
- [`docs/Architecture.md`](./Architecture.md): render model
- [`SECURITY.md`](../.github/SECURITY.md): contact form and form-field handling
