# Historical visual evidence

## Latest comparison

Chromium rendered 2,968 frames. The simulator passed 2,408 reference comparisons for 602 active cases across four profiles. The other 140 fixtures are pending on iOS, leaving 560 Web frames without a native counterpart. The cross-platform gate passed with the original thresholds. The number of rejected pairs fell from 162 to 41 to two and finally zero. The two remaining cases before the final correction were compact and regular dark variants of the wrapping filter bar.

There are still 54 cases above the absolute 0.2 drift threshold in at least one profile. They fall within prior documented exceptions. The passing gate checks for regressions and does not establish visual equivalence. After the run, 356 exceptions with scores at most 0.15 in two full comparisons were removed. All retained limits stayed unchanged.

## iOS references

The complete iOS 26.4 simulator run failed these 82 comparisons. An isolated build of Hazel 3cb678782 repeated the same cases. Each failure matched the fixture, profile, percentage of changed pixels and maximum channel difference. The table shows the percentage of changed pixels. A dash means no failure recorded for that profile. These are the initial results. Later corrections and semantic assertions are described in [the verification register](hazel-host-conformance-results.md).

| Fixture                        | Light compact | Dark compact | Light regular | Dark regular |
| ------------------------------ | ------------: | -----------: | ------------: | -----------: |
| `banner/bar`                   |        3.639% |       3.641% |        1.942% |       1.944% |
| `button/tag`                   |          size |         size |          size |         size |
| `grid/aside`                   |        1.137% |       1.148% |        1.212% |       1.211% |
| `grid/emoji-tiles`             |        0.266% |       0.264% |             — |            — |
| `item/parity.two-lines`        |        0.256% |       0.259% |        0.582% |       0.588% |
| `list/rows`                    |        0.383% |       0.386% |             — |            — |
| `list/rows.anchor-end`         |        0.383% |       0.386% |             — |            — |
| `list/rows.loadingEnd-true`    |        0.312% |       0.314% |             — |            — |
| `list/rows.loadingStart-true`  |        1.314% |       1.283% |             — |            — |
| `list/rows.reorderable-true`   |        0.383% |       0.386% |             — |            — |
| `list/rows.stickToBottom-true` |        0.383% |       0.386% |             — |            — |
| `menu/default`                 |       23.656% |      23.593% |        3.566% |       3.536% |
| `popover/compact-sheet`        |        1.920% |       1.865% |        0.258% |       0.258% |
| `popover/default`              |             — |            — |        3.275% |       3.172% |
| `popover/text-anchor`          |             — |            — |        2.074% |       2.053% |
| `screen/default.fill`          |        0.304% |       0.303% |             — |            — |
| `screen/detail`                |        1.968% |       1.971% |        1.011% |       1.006% |
| `screen/ios-plain`             |        0.372% |       0.369% |             — |            — |
| `screen/ios-plain.back-true`   |        0.372% |       0.369% |             — |            — |
| `section/channels`             |        0.757% |       0.762% |             — |            — |
| `section/plain`                |        0.892% |       0.893% |             — |            — |
| `section/tree`                 |        1.281% |       1.285% |        1.201% |       1.204% |
| `sheet/default`                |             — |            — |        0.548% |       0.534% |
| `sheet/default.chrome-none`    |             — |            — |        0.548% |       0.534% |
| `sheet/default.placement-top`  |             — |            — |        0.548% |       0.534% |
| `sheet/default.width-narrow`   |             — |            — |        0.548% |       0.534% |
| `sheet/default.width-wide`     |             — |            — |        0.548% |       0.534% |
| `sheet/detents`                |             — |            — |        0.260% |       0.256% |
| `sheet/detents.detent-large`   |             — |            — |        0.260% |       0.256% |
| `sheet/detents.persistent`     |             — |            — |        0.260% |       0.256% |
| `sheet/text`                   |             — |            — |        0.440% |       0.426% |
| `stack/tight`                  |        1.131% |       1.134% |        0.961% |       0.964% |

## Cross-platform comparison

The first complete pass paired 2,392 images from 598 active cases. It found 162 failures against the existing allowance file. The 200 images for 50 row-related cases were compared again after correcting font caching. This table combines those results with the unchanged cases from the first pass. The score is a fraction from 0 to 1. Only failures are shown.

The same comparator, logical viewport widths and case IDs were applied to independent images from Hazel 3cb678782 with unpatched Tessera 5d05a6b. Each of the 161 remaining failures also exceeded its limit there. The reference replay used the 73 flagged cases only. The original Web runner under these conditions also reported two page errors. The frame comparison is diagnostic evidence, separate from the page verdict.

| Fixture                                | Light compact | Dark compact | Light regular | Dark regular |
| -------------------------------------- | ------------: | -----------: | ------------: | -----------: |
| `avatarStack/default`                  |             — |        0.708 |             — |            — |
| `avatarStack/default.no-overflow`      |         0.286 |        0.800 |         0.333 |        0.708 |
| `channelIcon/default.emoji-🚀`         |         0.375 |        0.688 |         0.667 |        0.667 |
| `choiceGroup/label-hidden`             |         0.341 |        0.343 |         0.252 |        0.263 |
| `codeBlock/default.json`               |             — |        0.219 |             — |        0.219 |
| `dropZone/default.loading`             |             — |        0.680 |             — |        0.680 |
| `ext/fallback`                         |         0.228 |        0.228 |         0.226 |        0.226 |
| `heading/default.level-3`              |             — |        0.240 |             — |        0.240 |
| `heatmap/default.empty`                |         0.786 |        0.705 |         0.786 |        0.705 |
| `icon/added.name-folder-plus`          |             — |        0.313 |             — |        0.333 |
| `icon/added.name-support`              |         0.563 |        0.500 |         0.500 |        0.417 |
| `icon/names`                           |         0.583 |            — |             — |            — |
| `icon/names.name-close`                |         0.556 |        0.556 |         0.556 |            — |
| `icon/names.name-discord`              |             — |            — |             — |        0.444 |
| `icon/names.name-download`             |             — |            — |             — |        0.333 |
| `icon/names.name-lightbulb`            |             — |            — |         0.375 |        0.375 |
| `icon/names.name-office`               |         0.250 |            — |             — |            — |
| `icon/names.name-pin`                  |             — |            — |         0.222 |        0.222 |
| `icon/names.name-plus`                 |         0.563 |        0.313 |             — |            — |
| `icon/names.name-reply`                |             — |            — |         0.417 |            — |
| `icon/names.name-search`               |             — |            — |         0.222 |            — |
| `icon/names.name-share`                |         0.583 |            — |             — |            — |
| `icon/names.name-slack`                |             — |            — |         0.313 |        0.313 |
| `icon/names.name-star`                 |         0.500 |            — |             — |            — |
| `icon/names.name-trash`                |         0.333 |            — |             — |            — |
| `icon/names.name-volume-mute`          |             — |        0.313 |             — |            — |
| `icon/view-look`                       |             — |        0.206 |             — |            — |
| `item/current`                         |         0.396 |        0.451 |         0.417 |        0.458 |
| `item/parity`                          |             — |            — |         0.217 |        0.217 |
| `item/parity.unread-dot`               |             — |            — |         0.217 |        0.217 |
| `item/parity.unread-pip`               |             — |            — |         0.217 |        0.217 |
| `item/selected`                        |             — |        0.694 |             — |        0.739 |
| `lightbox/default.single`              |             — |            — |         0.974 |            — |
| `link/button`                          |             — |            — |         0.448 |        0.531 |
| `link/states`                          |             — |            — |         0.571 |        0.508 |
| `link/states.href-none`                |             — |            — |         0.571 |        0.508 |
| `link/states.long`                     |             — |            — |         0.424 |        0.448 |
| `message/rich.slack`                   |         0.207 |            — |         0.207 |            — |
| `navigation/default`                   |         0.878 |        0.878 |             — |        0.882 |
| `navigation/ios-stack`                 |         0.878 |        0.878 |             — |        0.882 |
| `navigation/pushed-tab-bar`            |         0.854 |        0.854 |         0.858 |        0.858 |
| `navigation/pushed-tab-bar-hidden`     |             — |        0.812 |             — |        0.817 |
| `popover/compact-sheet`                |         0.576 |        0.782 |             — |            — |
| `screen/ios-invitation`                |             — |            — |         0.235 |        0.233 |
| `screen/p5-adaptive.large-title`       |         0.441 |        0.436 |             — |            — |
| `searchField/states.style-bare`        |         0.409 |        0.409 |             — |            — |
| `sheet/default.chrome-none`            |             — |        0.624 |             — |            — |
| `sheet/default.placement-top`          |             — |            — |         0.842 |        0.722 |
| `splitView/default`                    |         0.716 |        0.716 |         0.844 |            — |
| `splitView/dock`                       |         0.716 |        0.716 |             — |            — |
| `splitView/dock.sidebarCollapsed-true` |         0.881 |        0.881 |             — |            — |
| `splitView/ios-plain`                  |         0.668 |        0.668 |         0.801 |            — |
| `splitView/phase4`                     |         0.973 |        0.973 |             — |            — |
| `statTile/empty`                       |             — |            — |         0.250 |        0.252 |
| `stepper/default`                      |         0.404 |        0.375 |         0.404 |        0.375 |
| `stepper/default.last`                 |         0.456 |        0.450 |         0.456 |        0.450 |
| `table/g2-frame.frame-band`            |             — |        0.264 |             — |            — |
| `toast/default`                        |             — |            — |         0.282 |            — |
| `toast/default.description-none`       |             — |            — |         0.459 |        0.379 |
| `toast/default.tone-accent`            |             — |            — |         0.280 |            — |
| `toast/default.tone-danger`            |             — |            — |         0.282 |            — |
| `toast/default.tone-info`              |             — |            — |         0.282 |            — |
| `toast/default.tone-success`           |             — |            — |         0.282 |            — |
| `toast/default.tone-warning`           |             — |            — |         0.282 |            — |
| `toast/plain`                          |         0.221 |            — |         0.372 |        0.293 |
| `toast/plain.description-none`         |         0.220 |            — |         0.655 |        0.599 |
| `toast/plain.tone-accent`              |         0.220 |            — |         0.372 |        0.293 |
| `toast/plain.tone-danger`              |         0.221 |            — |         0.372 |        0.293 |
| `toast/plain.tone-info`                |         0.221 |            — |         0.372 |        0.293 |
| `toast/plain.tone-success`             |         0.221 |            — |         0.372 |        0.291 |
| `toast/plain.tone-warning`             |         0.221 |            — |         0.372 |        0.293 |
| `tooltip/default`                      |         0.981 |        0.977 |         0.981 |        0.977 |
| `tooltip/menu`                         |         0.841 |        0.842 |         0.848 |        0.847 |

## Controls on font changes

The font test checks the actual registered face following a measurement before registration. A second test checks all four weights, the drawn author font and frame, addressable author and call targets, and distinct copy actions for two files at both sizes in both themes. All 200 row-related images from the patched renderer with pre-registration measurement matched the original renderer with fonts registered first, byte for byte. Of those, 12 already failed the original full run and were left alone. Only previously passing references for the following 31 cases changed to the app font. Each has four profiles.

`attachmentGrid/default`, `attachmentGrid/default.files`, `attachmentGrid/default.removable-true`, `embed/default`, `list/chat`, `list/chat.loadingEnd-true`, `list/chat.loadingStart-true`, `list/chat.reorderable-true`, `listDivider/default.kind-unread`, `listDivider/default.unread-new`, `message/avatars`, `message/avatars.emoji-only`, `message/default`, `message/default.entering-true`, `message/default.failed-true`, `message/default.grouped-true`, `message/default.highlighted-true`, `message/default.pending-true`, `message/default.pinned-true`, `message/files`, `message/files.failed`, `message/files.one-image`, `message/files.sending`, `message/grouped`, `message/grouped.reply`, `message/kit`, `message/parity`, `message/rich`, `message/rich.slack`, `reactionBar/default`, `reactionBar/default.addable-true`.
