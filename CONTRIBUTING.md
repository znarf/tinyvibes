# Contributing

## Commits

A pull request is squashed as it merges: its title becomes the subject of the one commit that lands on `main`, so the
title is what matters most. Titles, and commit messages, follow
[Conventional Commits 1.0](https://www.conventionalcommits.org/en/v1.0.0/):

```
type(scope): summary
```

- **The summary** is in the imperative ("add", not "adds" or "added"), lower case after the colon, with no full stop at
  its end, and fits in 72 characters.
- **The type**: `feat` (something people can do or see that they couldn't), `fix` (something wrong made right), `docs`,
  `style` (formatting only), `refactor` (the code changes, nothing people see), `perf`, `test`, `build`, `ci`, `chore`
  (the rest: dependencies, housekeeping), `revert`.
- **The scope** is a module, by its file's name (`feed`, `todolist`, `bookmarks`), or an area: `page` (`public/`),
  `server`, `deps`, `ci`. No scope when none fits.
- **A breaking change** (a saved page or a module file that stops working) has a `!` before the colon and a
  `BREAKING CHANGE:` footer saying what breaks.

```
feat(todolist): drag a task to reorder
fix(server): refuse a redirect to a private address
chore(deps): update the SWA and RWA runtimes
```
