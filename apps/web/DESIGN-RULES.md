# Design rules

The web app's pages are `hazel` components (`apps/shared-screens`, `docs/hazel-ui.md`): a view says
what a thing is and its state, never how it looks. The look is the vocabulary's: each tag's recipe
(`packages/ui/src/style/recipes`) on the generated tokens, drawn on the web by
`packages/ui/src/web/primitives`. These rules keep it that way.

## Build from the vocabulary

- A page composes `hazel` tags (`h.button`, `h.textField`, `h.heading`, `h.emptyState`, ...) and
  picks their options from the closed sets. It never draws raw elements, class strings or inline
  styles (`hazel/no-raw-escape` on `apps/shared-screens`).
- If the vocabulary lacks what you need, add it to the contract: a closed option on an existing tag,
  or a new tag with its recipe, web renderer, Swift stub and fixtures (`packages/ui/CONTRACTS.md`,
  `bun run --cwd packages/ui ui:generate`). The next page gets it for free, and a design change lands
  in one place.
- A platform-only part is a platform extension (`packages/ui/src/extensions`).

## Values come from tokens

The app's own markup (the frame in `src/root/frame.ts` and `chrome.ts`) still uses Tailwind classes.
Each value there comes from a token; these are lint rules in `scripts/oxlint-plugins/hazel-ui.mjs`
over the class strings in `src/**/*.ts`, so a class that bypasses a token fails `bun run lint`. The
CSS files (`src/core/styles/`) are not linted:

| Rule                     | Instead of                                       | Use                                                                                |
| ------------------------ | ------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `no-raw-color`           | `bg-[#6938ef]`, `text-[rgb(…)]`, `[color:#fff]`  | a semantic token (`primary`, `fg`, `muted-fg`, `danger`, …)                        |
| `no-palette-color`       | `text-gray-500`, `bg-blue-600`                   | a semantic token, which follows the theme, dark mode and the gray palette          |
| `no-unknown-color`       | `bg-brand`, a colour the theme does not define   | an existing token (`@theme` in `core/styles/styles.css`), or add the token         |
| `no-arbitrary-text-size` | `text-[13px]`                                    | the type scale (`text-3xs` … `text-xl`)                                            |
| `no-arbitrary-radius`    | `rounded-[10px]`                                 | the radius tokens (`rounded-xs` … `rounded-4xl`, `rounded-full`)                   |
| `no-raw-shadow`          | `shadow-[0_1px_…]`, `shadow-2xl`, `shadow-inner` | the shadow tokens (`shadow-xs` … `shadow-xl`, `shadow-control`)                    |
| `no-transition-all`      | `transition-all`                                 | the properties that change (`transition-colors`, `transition-[opacity,translate]`) |

Existing violations are ratcheted per file by `scripts/oxlint-plugins/ui-kit-baseline.json`: a listed
file may keep its count, never more, and a file that drops below it is reported until
`bun run lint:ui-baseline` lowers the baseline. Tests are exempt.
