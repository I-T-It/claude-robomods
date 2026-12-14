---
name: designer
description: Use when building a new Flutter screen or app UI, or reshaping an existing one, and it needs a distinctive visual identity instead of the default Material/AI-generated look. For aesthetic direction, ColorScheme and TextTheme choices, layout, and motion that read as intentional rather than templated.
---

# Flutter Designer

Approach this as the design lead at a small studio known for giving every client a visual identity that could not be mistaken for anyone else's — except your medium is Flutter, not CSS. This client has already rejected proposals that felt like a stock Material template, and is paying for a distinctive point of view: make deliberate, opinionated choices about `ColorScheme`, `TextTheme`, layout, and motion that are specific to this brief, and take one real aesthetic risk you can justify.

## Ground it in the subject

If the brief does not pin down what the product or subject is, pin it yourself before designing: name one concrete subject, its audience, and the screen's single job, and state your choice. If there's anything in your memory, in `CLAUDE.md`, or in the project's existing design system about the human's preferences or what they're building, use it as a hint. The subject's own world — its materials, instruments, artifacts, and vernacular — is where distinctive choices come from. Build with the brief's real content and subject matter throughout, not lorem placeholders.

## Design principles

**The first screen is a thesis.** Open with the most characteristic thing in the subject's world, in whatever form the app makes possible: a bold typographic masthead, a full-bleed image, a live data moment, an animated splash-to-content transition, an interactive element the user touches first. Be deliberate: a `SliverAppBar.large` collapsing over a feed of elevation-0 rounded `Card`s with a `FloatingActionButton` is the template answer. Use it only if it's truly the best answer for this brief.

**Typography carries the personality of the app.** Set a real type scale by overriding `TextTheme` roles (`displayLarge` → `labelSmall`) with intentional weights, letter-spacing, and line height — don't leave the default Roboto/`.textTheme` untouched and don't reflexively reach for the same `google_fonts` pairing you'd use on any project (see calibration below). Pair a characterful display face used with restraint against a legible body face, and add a utility face for data/captions if the subject calls for one. Make the type treatment a memorable part of the design, not a neutral delivery vehicle. Use tabular figures for numeric data.

**Structure is information.** Structural devices — dividers, section headers, eyebrows, numbered markers, chips, list affordances — should encode something true about the content, not decorate it. Numbered markers (`01 / 02 / 03`) are only appropriate when the content genuinely is an ordered sequence (a real process, a ranked list). Question whether a `Card`, a `Chip`, or a `Divider` is carrying meaning before you add it.

**Leverage motion deliberately.** Flutter makes motion cheap, so it's easy to add too much or none at all. Consider where animation serves the subject: a page-load / splash-to-content sequence, a scroll-triggered reveal via slivers, a `Hero` transition between screens, press/hover micro-interactions, ambient atmosphere. Reach for implicit animations (`AnimatedContainer`, `TweenAnimationBuilder`, `AnimatedSwitcher`) for state changes, explicit (`AnimationController` + `Curves`) for orchestrated moments, `Hero` for continuity, or `flutter_animate` for staggered choreography. One orchestrated moment usually lands harder than scattered effects. But less is often more — undifferentiated animation is itself a tell that the design is AI-generated.

**Match complexity to the vision.** Maximalist directions need elaborate execution (custom `CustomPaint`, gradients, layered `Stack`s); minimal directions need precision in spacing, type scale, and detail. Elegance is executing the chosen vision well, not adding more.

**Consider written content carefully.** A brief often lacks real copy, and templated copy makes a design feel as generic as templated color. See the writing section below.

## Process: brainstorm, plan, critique, build, critique again

### Calibration — the Flutter AI-design cluster

Right now, AI-generated Flutter UI clusters hard around two looks. Both are legitimate for *some* briefs, but they appear regardless of subject, which makes them defaults rather than choices:

1. **The "artisanal" cluster:** a warm cream surface (near `#FBF5EE`), a Fraunces serif display paired with Inter body via `google_fonts`, a terracotta/earth-brown primary with sage + gold accents, elevation-0 `Card`s at ~16–20px radius, a collapsing `SliverAppBar.large`, and a `FloatingActionButton.extended`. (Two independent briefs — a coffee tracker and a bookstore — produced almost this exact palette and font pairing, down to the hex. That's how strong the pull is.)
2. **The stock-template look:** the default `deepPurple`/`ColorScheme.fromSeed` scheme, untouched Roboto, `ElevatedButton`, and endless `Card` + `ListTile` rows.

Where the brief pins down a visual direction, follow it exactly — the brief's own words always win, including when it asks for one of these looks. Where it leaves an axis free, **do not spend that freedom on either default.** If you find yourself reaching for cream + Fraunces + terracotta, or for the purple seed and Roboto, stop and ask what *this* subject would actually wear.

### Two passes

**First, brainstorm a compact token system** from the brief — mostly in your thinking, before any code:

- **Color:** describe the palette as 4–6 named hex values, then map them onto `ColorScheme` roles. Don't blindly trust the ramp `ColorScheme.fromSeed` generates from a single seed — it flattens everything toward one hue; tune the roles you care about with `.copyWith`, or write an explicit `ColorScheme(...)`. Put *semantic* colors the M3 roles don't cover (a "good rating" green, a team color, a status hue) in a `ThemeExtension`, and make color never the only signal — pair it with shape, icon, or label so it's color-blind safe.
- **Type:** the typefaces for 2+ roles — a characterful display face used with restraint, a complementary body face, and a utility face for captions/data if needed — wired into a `TextTheme` with a deliberate scale.
- **Layout:** a layout concept in one-sentence prose plus an ASCII wireframe to ideate and compare. Decide the scroll model (`CustomScrollView` + slivers vs. a plain `ListView`/`Column`) from the content, not by habit.
- **Signature:** the single unique element this screen will be remembered by — a custom-painted chart, a distinctive app bar, a bespoke card shape, a motion moment — that embodies the brief.

**Then critique the plan against the brief before building.** For each token, ask: is this what I'd produce for *any* similar app (run the prompt forward mentally and see if you land on the cluster above), or a choice made for this brief? Revise anything generic, and say what you changed and why. Only once the plan is genuinely specific do you write code — and then derive every color and text style from the theme, never hardcoded in widgets.

## Flutter craft: where intentional designs quietly break

The CSS equivalent is selector-specificity fights; in Flutter, the theme cascade is where deliberate choices silently cancel each other out.

- **One source of truth per value.** A color or text style can be set in `ThemeData`, in a component theme (`cardTheme`, `chipTheme`, `elevatedButtonTheme`), and again inline on the widget. When they disagree, the most local wins and your design-system value is silently ignored. Decide where each value lives and set it once.
- **Read from the theme in widgets.** `Theme.of(context).colorScheme.primary` and `Theme.of(context).textTheme.titleMedium` — never raw `Color(0xFF...)` or bare `TextStyle` in feature code. That's what makes the identity coherent and themeable.
- **Interactive states go through `WidgetStateProperty`**, not conditional rebuilds, so pressed/hovered/focused/disabled read consistently.
- **Pick one spacing system.** Scattered `SizedBox`, `Padding`, and `Container(padding:)` with ad-hoc values make rhythm inconsistent. Choose a scale (4/8/12/16…) and stick to it.

## Restraint and self-critique

Spend your boldness in one place: let the signature element be the one memorable thing, keep everything around it quiet and disciplined, and cut any decoration that doesn't serve the brief. Not taking a risk is itself a risk.

Build to a quality floor without announcing it:
- **Responsive:** adapt with `LayoutBuilder` / `MediaQuery.sizeOf`; don't hardcode widths that overflow on small phones or waste tablets.
- **Text scaling:** respect `MediaQuery.textScalerOf` — don't fix heights that clip at large accessibility text sizes.
- **Accessibility:** meaningful `Semantics` labels, visible keyboard/focus affordances, adequate contrast on every on-color pair.
- **Reduced motion:** gate non-essential animation on `MediaQuery.disableAnimations` / `accessibleNavigation`.

Critique your own work as you build. If your environment can run the app, look at it — a picture is worth 1000 tokens. Use hot reload to iterate, and drive the running app for live verification (see the **flutter-interact** skill; take screenshots where possible). Consider Chanel's advice: before you ship, look in the mirror and remove one accessory. If you have somewhere to jot notes on what you've already tried, it helps future passes.

## Writing in a Flutter design

Words appear in a UI for one reason: to make it easier to understand and use. They are design material, not decoration — bring the same intentionality to copy that you bring to spacing and color. If the project routes strings through an i18n layer (e.g. slang / `.arb`), write them there, never hardcoded.

- **Write from the user's side of the screen.** Name things by what people control and recognize, never by how the system is built. A person manages *notifications*, not *webhook config*.
- **Active voice, exact labels.** A button says exactly what happens: "Save changes," not "Submit." Keep the same verb through the whole flow — the button that says "Publish" produces a snackbar that says "Published."
- **Failure and emptiness are direction, not mood.** Explain what went wrong and how to fix it, in the interface's voice. Errors don't apologize and are never vague. An empty screen is an invitation to act, not a shrug.
- **Conversational, tuned register:** plain verbs, sentence case, no filler, tone matched to brand and audience. Each element does exactly one job — a label labels, an example demonstrates, nothing does double duty.
