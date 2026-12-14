# Ignore blank references in STDEVA

## Context

With A1:C1 and A2:C2 merged and formatted, change A1 to 2 while A2 contains 4.
STDEVA(A1:C2) should use two observations. The SDK counted four more zeroes
when the covered cells were stored as blank cells in the XLSX.

## Thinking and evaluation

| Option                                         | Decision | Compatibility                                              |
| ---------------------------------------------- | -------- | ---------------------------------------------------------- |
| Filter empty references at the STDEVA boundary | Chosen   | Preserves real zeroes and delegates arithmetic to the SDK. |
| Change the global numeric conversion of blanks | Rejected | Other formulas rely on that conversion.                    |
| Edit the bundled SDK                           | Rejected | A vendor refresh would overwrite the change.               |

## Approach

Guard 19 in `lib/onlyoffice/guards/stdeva.ts` wraps the registered STDEVA
calculation once per spreadsheet frame. It resolves cell and range references,
including cross-sheet references, before the SDK coerces their values.
`lib/onlyoffice/iframe-guards.ts` installs the guard during editor startup.

## Problems and fixes

Omitted cells can disappear during import. The fixture in
`test/e2e/embed-regression.spec.ts` explicitly writes formatted blank cells.
A single observation after filtering must produce `#DIV/0!`. An array can
supply multiple observations in one argument, so the SDK still handles it.

## Verification

The focused Playwright test on a local preview in Chrome failed before the fix
with 1.6733200530681511 instead of sqrt(2). It passed after the fix. The test
edits a cell with the keyboard, saves the XLSX and checks the resulting values
for a range, individual references, numeric zero, a single observation and two
cross-sheet formulas.

## Leftovers

Existing cached results require recalculation. The guard does not force a
workbook recalculation on open. Other statistical functions and other browsers
were outside this check.
